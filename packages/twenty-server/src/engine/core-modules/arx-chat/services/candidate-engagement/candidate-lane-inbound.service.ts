import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { EXCLUDE_AGENT_CHAT_MESSAGES_SQL } from 'src/engine/core-modules/whatsapp-agent/constants/agent-chat-message-types.constant';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

// Phone numbers are stored with and without country codes, so match on the
// last 10 digits the same way the candidate lookup does.
const PHONE_MATCH_DIGITS = 10;
// The webhook ack waits on this lookup, so keep the decision call short.
const DECISION_TIMEOUT_MS = 3_000;
const DECISION_CONFIDENCE_THRESHOLD = 0.6;

const CANDIDATE_CHOICE = 'candidate_reply';
const RECRUITER_CHOICE = 'recruiter_command';

type CandidateRow = {
  id: string;
  candidateFlags: unknown;
  candConversationStatus: string | null;
};

// A candidate is engaged while their chat is open: the lane started a chat or
// an outreach sequence, the chat was not stopped, and the conversation has not
// reached a terminal status. A number that matches one of these belongs to the
// candidate lane even when the same person is also a bound Ask-AI recruiter.
export const isEngagedCandidateRow = (row: CandidateRow): boolean => {
  const flags = parseCandidateFlags(row.candidateFlags) ?? {};

  if (flags.stopChat === true) {
    return false;
  }

  const definition = getCandidateConversationStatusDefinition(
    row.candConversationStatus,
  );

  if (definition?.isTerminal === true) {
    return false;
  }

  const openChat = flags.startChat === true;
  const openOutreach =
    flags.startOutreach === true && flags.stopOutreach !== true;
  const conversationStarted =
    definition !== null && definition.group !== 'not_started';

  return openChat || openOutreach || conversationStarted;
};

@Injectable()
export class CandidateLaneInboundService {
  private readonly logger = new Logger(CandidateLaneInboundService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly decisionsService: DecisionsService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
  ) {}

  // True when the sender phone has an open candidate conversation in any
  // workspace. The webhook uses this to keep candidate replies on the
  // candidate lane instead of handing them to the Ask-AI recruiter lane.
  async isEngagedCandidatePhone({
    phoneNumber,
    phoneNumberId,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
  }): Promise<boolean> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits.length < PHONE_MATCH_DIGITS) {
      return false;
    }

    const needle = digits.slice(-PHONE_MATCH_DIGITS);

    const workspaceIds =
      await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers({
        phoneNumberId,
        phoneNumber,
      });

    if (workspaceIds.length === 0) {
      return false;
    }

    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (workspaceId, dataSourceSchema) => {
          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT c."id", c."candidateFlags", c."candConversationStatus"
             FROM ${dataSourceSchema}."_candidate" c
             JOIN ${dataSourceSchema}."_project" p ON p."id" = c."projectId"
             JOIN ${dataSourceSchema}.person person ON person."id" = c."peopleId"
             WHERE c."deletedAt" IS NULL
               AND p."deletedAt" IS NULL
               AND p."isActive" IS TRUE
               AND (
                 person."phonesPrimaryPhoneNumber" ILIKE $1
                 OR person."phonesAdditionalPhones"::text ILIKE $1
               )
             LIMIT 50`,
              [`%${needle}%`],
              workspaceId,
            )) as CandidateRow[];

          return rows.some(isEngagedCandidateRow) ? workspaceId : null;
        },
        { requiredTable: '_candidate', workspaceIds },
      );

    const matched = results.some((result) => result !== null);

    if (matched) {
      this.logger.log(
        `Inbound phone ${needle} belongs to an engaged candidate; keeping it on the candidate lane`,
      );
    }

    return matched;
  }

  // The same phone can be a bound Ask-AI recruiter and an engaged candidate.
  // When both are true the message text decides: a recruiter command stays on
  // the recruiter lane, anything else is a candidate reply. The candidate lane
  // wins when the decision model is unavailable or unsure, because a candidate
  // reply must never be answered with a signup link.
  async resolveLaneForInbound({
    phoneNumber,
    phoneNumberId,
    text,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    text?: string | null;
  }): Promise<'candidate' | 'recruiter'> {
    const isEngagedCandidate = await this.isEngagedCandidatePhone({
      phoneNumber,
      phoneNumberId,
    });

    if (!isEngagedCandidate) {
      return 'recruiter';
    }

    const isBoundRecruiter = await this.isBoundRecruiterPhone(phoneNumber);

    if (!isBoundRecruiter) {
      return 'candidate';
    }

    const looksLikeRecruiterCommand = await this.classifyDualRoleMessage(text);

    return looksLikeRecruiterCommand ? 'recruiter' : 'candidate';
  }

  // Delivery statuses carry the wamid of the message that was sent, not the
  // sender's phone. Candidate-lane sends share the agent number, so the row
  // that owns the wamid decides which lane handles the status.
  async isCandidateLaneMessageId({
    externalMessageId,
    phoneNumberId,
  }: {
    externalMessageId?: string | null;
    phoneNumberId?: string | null;
  }): Promise<boolean> {
    if (!externalMessageId) {
      return false;
    }

    const workspaceIds =
      await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers({
        phoneNumberId,
      });

    if (workspaceIds.length === 0) {
      return false;
    }

    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (workspaceId, dataSourceSchema) => {
          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT "id" FROM ${dataSourceSchema}."_chatMessage"
             WHERE "externalMessageId" = $1
               AND ${EXCLUDE_AGENT_CHAT_MESSAGES_SQL}
             LIMIT 1`,
              [externalMessageId],
              workspaceId,
            )) as Array<{ id: string }>;

          return rows.length > 0 ? workspaceId : null;
        },
        { requiredTable: '_chatMessage', workspaceIds },
      );

    return results.some((result) => result !== null);
  }

  private async isBoundRecruiterPhone(
    phoneNumber?: string | null,
  ): Promise<boolean> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits.length === 0) {
      return false;
    }

    const phoneE164 = `+${digits}`;

    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164 },
      select: { id: true },
    });

    return Boolean(userWorkspace);
  }

  private async classifyDualRoleMessage(
    text?: string | null,
  ): Promise<boolean> {
    const message = (text ?? '').trim();

    if (message.length === 0 || !this.decisionsService.isConfigured()) {
      return false;
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    try {
      const result = await Promise.race([
        this.decisionsService.evaluate({
          state: { message },
          questions: {
            lane: {
              type: 'choice',
              instructions:
                'This WhatsApp number is both a recruiter account and an engaged candidate. Is the message a recruiter using the Ask-AI assistant, or a candidate replying in their recruiting conversation?',
              criteria: {
                [RECRUITER_CHOICE]:
                  'A recruiter asking the assistant to search, filter, update or report on candidates, projects or the desk, or issuing a command like /reset.',
                [CANDIDATE_CHOICE]:
                  'A candidate replying about their own job application: availability, salary, notice period, interview times, screening answers, or a short acknowledgement like "yes", "sure", "that works".',
              },
            },
          },
        }),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error('Lane decision timed out')),
            DECISION_TIMEOUT_MS,
          );
        }),
      ]);

      const answer = result.answers.lane;

      if (!answer || answer.type !== 'choice') {
        return false;
      }

      const confidence =
        answer.probabilities[answer.choice] ??
        (answer.choice === RECRUITER_CHOICE ? 1 : 0);

      if (confidence < DECISION_CONFIDENCE_THRESHOLD) {
        return false;
      }

      return answer.choice === RECRUITER_CHOICE;
    } catch (error) {
      this.logger.warn(
        `Lane decision failed, keeping the message on the candidate lane: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return false;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}
