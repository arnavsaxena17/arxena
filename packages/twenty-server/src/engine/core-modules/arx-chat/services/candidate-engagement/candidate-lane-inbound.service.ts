import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import { scrubCredentialsFromText } from 'src/engine/core-modules/credential-vault/utils/scrub-credentials.util';
import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { ClosedCandidateInboundService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/closed-candidate-inbound.service';
import { ClientLaneInboundService } from 'src/engine/core-modules/arx-chat/services/client-engagement/client-lane-inbound.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { EXCLUDE_AGENT_CHAT_MESSAGES_SQL } from 'src/engine/core-modules/whatsapp-agent/constants/agent-chat-message-types.constant';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

// Phone numbers are stored with and without country codes, so match on the
// last 10 digits the same way the candidate lookup does.
// The webhook ack waits on this lookup, so keep the decision call short.
const DECISION_TIMEOUT_MS = 3_000;
const DECISION_CONFIDENCE_THRESHOLD = 0.6;

const CANDIDATE_CHOICE = 'candidate_reply';
const RECRUITER_CHOICE = 'recruiter_command';

export type InboundLane =
  | 'candidate'
  | 'client'
  | 'recruiter'
  // Known to us, but the chat is over: a fixed status answer, no agent
  | 'closed_candidate';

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
    private readonly clientLaneInboundService: ClientLaneInboundService,
    private readonly closedCandidateInboundService: ClosedCandidateInboundService,
  ) {}

  // True when the sender phone has an open candidate conversation in any
  // workspace. The webhook uses this to keep candidate replies on the
  // candidate lane instead of handing them to the Ask-AI recruiter lane.
  async isEngagedCandidatePhone({
    phoneNumber,
    phoneNumberId,
    projectId,
    workspaceId,
    scanAllWorkspaces,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    projectId?: string | null;
    workspaceId?: string | null;
    scanAllWorkspaces?: boolean;
  }): Promise<boolean> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits === '') {
      return false;
    }

    const workspaceIds = workspaceId
      ? [workspaceId]
      : scanAllWorkspaces
        ? await this.workspaceQueryService.getWorkspaces()
        : await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers({
          phoneNumberId,
          phoneNumber,
        });

    if (workspaceIds.length === 0) {
      return false;
    }

    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (workspaceId, dataSourceSchema) => {
          const personIds = await findPersonIdsByPhone({
            runQuery: (sql, parameters) =>
              this.workspaceQueryService.executeWorkspaceRawQuery(
                sql,
                parameters,
                workspaceId,
              ),
            schema: dataSourceSchema,
            phone: digits,
          });

          if (personIds.length === 0) {
            return null;
          }

          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT c."id", c."candidateFlags", c."candConversationStatus"
             FROM ${dataSourceSchema}."_candidate" c
             JOIN ${dataSourceSchema}."_project" p ON p."id" = c."projectId"
             WHERE c."deletedAt" IS NULL
               AND p."deletedAt" IS NULL
               AND p."isActive" IS TRUE
               AND ($2::uuid IS NULL OR p."id" = $2)
               AND c."peopleId" = ANY($1::uuid[])
             LIMIT 50`,
              [personIds, projectId ?? null],
              workspaceId,
            )) as CandidateRow[];

          return rows.some(isEngagedCandidateRow) ? workspaceId : null;
        },
        { requiredTable: '_candidate', workspaceIds },
      );

    const matched = results.some((result) => result !== null);

    if (matched) {
      this.logger.log(
        `Inbound phone ${digits} belongs to an engaged candidate; keeping it on the candidate lane`,
      );
    }

    return matched;
  }

  // The same phone can be a bound Ask-AI recruiter, an engaged candidate, and
  // a client contact. Precedence: candidate > client > recruiter. A client's
  // number never reaches the recruiter agent, whatever the text says. Only a
  // recruiter who is also an engaged candidate is split by message text.
  async resolveLaneForInbound({
    phoneNumber,
    phoneNumberId,
    text,
    replyToMessageId,
    projectId,
    workspaceId,
    scanAllWorkspaces,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    text?: string | null;
    replyToMessageId?: string;
    projectId?: string | null;
    workspaceId?: string | null;
    scanAllWorkspaces?: boolean;
  }): Promise<InboundLane> {
    const isEngagedCandidate = await this.isEngagedCandidatePhone({
      phoneNumber,
      phoneNumberId,
      projectId,
      workspaceId,
      scanAllWorkspaces,
    });
    // Not scoped to projectId: a client asking about a project they are not
    // linked to is still a client
    const isClient = await this.clientLaneInboundService.isClientPhone({
      phoneNumber,
      phoneNumberId,
      workspaceId,
      scanAllWorkspaces,
    });

    if (!isEngagedCandidate) {
      if (isClient) {
        return 'client';
      }

      if (await this.findBoundRecruiter(phoneNumber, workspaceId)) {
        return 'recruiter';
      }

      // Checked last: everyone else unknown goes to lead intake
      return (await this.closedCandidateInboundService.isClosedCandidatePhone({
        phoneNumber,
        phoneNumberId,
        workspaceId,
        scanAllWorkspaces,
      }))
        ? 'closed_candidate'
        : 'recruiter';
    }

    const recruiter = isClient ? null : await this.findBoundRecruiter(phoneNumber, workspaceId);

    if (!recruiter) {
      return 'candidate';
    }

    return (await this.classifyRecruiterOrCandidate(recruiter, text, replyToMessageId)) ?? 'candidate';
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

  private async findBoundRecruiter(
    phoneNumber?: string | null,
    workspaceId?: string | null,
  ) {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits.length === 0) {
      return null;
    }

    const phoneE164 = `+${digits}`;

    return this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164, ...(workspaceId ? { workspaceId } : {}) },
      select: { id: true, workspaceId: true, whatsappPhoneE164: true },
    });

  }

  private async classifyRecruiterOrCandidate(
    recruiter: UserWorkspaceEntity,
    text?: string | null,
    replyToMessageId?: string,
  ): Promise<'recruiter' | 'candidate' | null> {
    const message = (text ?? '').trim();

    if (message.length === 0 || !this.decisionsService.isConfigured()) {
      return null;
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    try {
      const schema = this.workspaceQueryService.getDataSourceSchema(recruiter.workspaceId);
      const recent = await this.workspaceQueryService.executeWorkspaceRawQuery<
        { message: string | null; active: boolean; quoted: boolean; direction: string }[]
      >(
        `SELECT chat.message, chat."typeOfMessage" AS direction,
                thread."activeStreamId" IS NOT NULL AS active,
                chat."externalMessageId" = $3 AS quoted
           FROM "${schema}"."_chatMessage" chat
           JOIN core."agentChatThread" thread ON thread.id::text = chat."messageObj"->>'threadId'
          WHERE thread."userWorkspaceId" = $1 AND thread."workspaceId" = $4
            AND thread."deletedAt" IS NULL AND chat."deletedAt" IS NULL
            AND ((chat."typeOfMessage" = 'agent_in' AND chat."phoneFrom" = $2)
              OR (chat."typeOfMessage" = 'agent_out' AND chat."phoneTo" = $2))
          ORDER BY quoted DESC NULLS LAST, chat."createdAt" DESC LIMIT 5`,
        [recruiter.id, recruiter.whatsappPhoneE164, replyToMessageId ?? null, recruiter.workspaceId],
        recruiter.workspaceId,
      );
      const result = await Promise.race([
        this.decisionsService.evaluate({
          state: {
            message: scrubCredentialsFromText(message).text,
            recentRecruiterChat: recent.reverse().map(row => ({
              ...row,
              message: scrubCredentialsFromText(row.message ?? '').text.slice(0, 500),
            })),
          },
          questions: {
            lane: {
              type: 'choice',
              instructions:
                'This WhatsApp number is both a recruiter account and an engaged candidate. Use the quoted message and recent dialogue to resolve short continuations, corrections, changes to access and requests to wait. An active task alone does not prove the lane. Is the message a recruiter using the Ask-AI assistant, or a candidate replying in their recruiting conversation?',
              criteria: {
                [RECRUITER_CHOICE]:
                  'A recruiter asking the assistant to search, filter, update or report on candidates, projects or the desk, or issuing a command like /reset.',
                [CANDIDATE_CHOICE]:
                  'A candidate replying about their own job application: availability, salary, notice period, interview times, screening answers, or acknowledgement of a candidate conversation.',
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
        return null;
      }

      const confidence =
        answer.probabilities[answer.choice] ??
        (answer.choice === RECRUITER_CHOICE ? 1 : 0);

      if (confidence < DECISION_CONFIDENCE_THRESHOLD) {
        return null;
      }

      return answer.choice === RECRUITER_CHOICE ? 'recruiter' : 'candidate';
    } catch (error) {
      this.logger.warn(
        `Lane decision failed, keeping the message on the candidate lane: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}
