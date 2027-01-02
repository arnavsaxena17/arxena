import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import { isDoNotRespondReply } from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import {
  type ReplyAttempt,
  type ReplyCheckInput,
  type ReplyCheckResult,
} from 'src/engine/core-modules/reply-check/types/reply-check.type';
import { parseReplyCheckPrompt } from 'src/engine/core-modules/reply-check/utils/parse-reply-check-prompt.util';
import {
  getReplyCheck,
  registerReplyCheck,
} from 'src/engine/core-modules/reply-check/utils/reply-check-registry.util';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

// Starting values, to be set from the labelled set. The second draft was
// already corrected once, so it takes a surer answer to reject it.
const DRAFT_FLAG_THRESHOLD = 0.5;
const REVISION_FLAG_THRESHOLD = 0.8;
const CHECK_TIMEOUT_MS = 5_000;
const MAX_CONVERSATION_TURNS = 12;
const PROBLEMS_PLACEHOLDER = '{{problems}}';

const REPLY_CHECK_PROMPT = parseReplyCheckPrompt(
  CHAT_SYSTEM_PROMPTS.REPLY_CHECK,
);

// The last look at a reply before a candidate or client reads it. A decision
// model says whether it reads like a malfunction, and the lane's own model gets
// two more tries. A reply always goes out: the check never silences a lane.
@Injectable()
export class ReplyCheckService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReplyCheckService.name);

  constructor(
    private readonly decisionsService: DecisionsService,
    private readonly meteredLlmService: MeteredLlmService,
    private readonly twentyConfigService: TwentyConfigService,
  ) {}

  onModuleInit(): void {
    registerReplyCheck(this);
  }

  onModuleDestroy(): void {
    if (getReplyCheck() === this) {
      registerReplyCheck(null);
    }
  }

  // Returns the text to send
  async improve(input: ReplyCheckInput): Promise<string> {
    const { draft } = input;
    const mode = this.twentyConfigService.get('REPLY_CHECK_MODE');

    if (mode === 'off' || draft.trim() === '' || isDoNotRespondReply(draft)) {
      return draft;
    }

    if (mode !== 'rewrite') {
      // Nothing changes in this mode, so the person does not wait for it
      void this.check(input, 1, draft, DRAFT_FLAG_THRESHOLD);

      return draft;
    }

    const first = await this.check(input, 1, draft, DRAFT_FLAG_THRESHOLD);

    if (first.status !== 'flagged') {
      return draft;
    }

    const revision = await this.tryWrite(input, {
      kind: 'revise',
      draft,
      note: this.buildNote('revise', first.problems),
    });
    const second = revision
      ? await this.check(input, 2, revision, REVISION_FLAG_THRESHOLD)
      : null;

    if (revision && second?.status !== 'flagged') {
      return revision;
    }

    const restart = await this.tryWrite(input, {
      kind: 'restart',
      note: this.buildNote('restart', [
        ...first.problems,
        ...(second?.status === 'flagged' ? second.problems : []),
      ]),
    });

    if (!restart) {
      return revision ?? draft;
    }

    // Sent whatever the answer is; this only records how often it is still bad
    void this.check(input, 3, restart, REVISION_FLAG_THRESHOLD);

    return restart;
  }

  private async check(
    { workspaceId, lane, getConversation }: ReplyCheckInput,
    attempt: number,
    draft: string,
    threshold: number,
  ): Promise<ReplyCheckResult> {
    const startedAt = Date.now();
    const result = await this.evaluate(
      workspaceId,
      lane,
      getConversation,
      draft,
      threshold,
    ).catch(
      (error): ReplyCheckResult => ({
        status: 'unchecked',
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    const summary = `Reply check: ${lane} attempt ${attempt} ${result.status} in ${Date.now() - startedAt}ms (workspace ${workspaceId})`;

    if (result.status === 'flagged') {
      this.logger.warn(
        `${summary}: ${result.problems.join(', ')} at ${result.probability.toFixed(2)}: ${JSON.stringify(draft)}`,
      );
    } else if (result.status === 'unchecked') {
      this.logger.warn(`${summary}: ${result.reason}`);
    } else {
      this.logger.log(summary);
    }

    return result;
  }

  private async evaluate(
    workspaceId: string,
    lane: ReplyCheckInput['lane'],
    getConversation: ReplyCheckInput['getConversation'],
    draft: string,
    threshold: number,
  ): Promise<ReplyCheckResult> {
    if (!this.decisionsService.isConfigured()) {
      return { status: 'unchecked', reason: 'Decisions are not configured' };
    }

    const { answers } = await this.withTimeout(async () => {
      const conversation = await getConversation();

      return this.meteredLlmService.evaluateDecision(
        { workspaceId, feature: 'AI_BACKGROUND' },
        this.decisionsService,
        {
          state: {
            conversation: conversation.slice(-MAX_CONVERSATION_TURNS),
            draft,
          },
          questions: Object.fromEntries(
            Object.entries(REPLY_CHECK_PROMPT.questions).filter(
              ([key]) => (REPLY_CHECK_PROMPT.lanes[key] ?? lane) === lane,
            ),
          ),
        },
      );
    });

    const flagged = Object.entries(answers).flatMap(([problem, answer]) =>
      answer.type === 'boolean' && answer.probability >= threshold
        ? [{ problem, probability: answer.probability }]
        : [],
    );

    return flagged.length > 0
      ? {
          status: 'flagged',
          problems: flagged.map(({ problem }) => problem),
          probability: Math.max(
            ...flagged.map(({ probability }) => probability),
          ),
        }
      : { status: 'ok' };
  }

  private async withTimeout<TResult>(
    run: () => Promise<TResult>,
  ): Promise<TResult> {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    try {
      return await Promise.race([
        run(),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error('Timed out')),
            CHECK_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  // The person is owed an answer by now, so choosing silence counts as no reply
  private async tryWrite(
    { lane, write }: ReplyCheckInput,
    attempt: ReplyAttempt,
  ): Promise<string | null> {
    try {
      const text = (await write(attempt)).trim();

      return text === '' || isDoNotRespondReply(text) ? null : text;
    } catch (error) {
      this.logger.warn(
        `Reply check: ${lane} ${attempt.kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private buildNote(kind: ReplyAttempt['kind'], problems: string[]): string {
    return REPLY_CHECK_PROMPT[kind].replace(PROBLEMS_PLACEHOLDER, () =>
      [...new Set(problems)]
        .map((problem) => REPLY_CHECK_PROMPT.avoid[problem])
        .join('; '),
    );
  }
}
