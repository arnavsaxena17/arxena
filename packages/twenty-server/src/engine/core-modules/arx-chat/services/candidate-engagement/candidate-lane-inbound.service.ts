import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import { ClientLaneInboundService } from 'src/engine/core-modules/arx-chat/services/client-engagement/client-lane-inbound.service';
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
const CLIENT_CHOICE = 'client_message';
const RECRUITER_CHOICE = 'recruiter_command';

export type InboundLane = 'candidate' | 'client' | 'recruiter';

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

    if (digits.length < PHONE_MATCH_DIGITS) {
      return false;
    }

    const needle = digits.slice(-PHONE_MATCH_DIGITS);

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
          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT c."id", c."candidateFlags", c."candConversationStatus"
             FROM ${dataSourceSchema}."_candidate" c
             JOIN ${dataSourceSchema}."_project" p ON p."id" = c."projectId"
             JOIN ${dataSourceSchema}.person person ON person."id" = c."peopleId"
             WHERE c."deletedAt" IS NULL
               AND p."deletedAt" IS NULL
               AND p."isActive" IS TRUE
               AND ($2::uuid IS NULL OR p."id" = $2)
               AND (
                 person."phonesPrimaryPhoneNumber" ILIKE $1
                 OR person."phonesAdditionalPhones"::text ILIKE $1
               )
             LIMIT 50`,
              [`%${needle}%`, projectId ?? null],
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

  // The same phone can be a bound Ask-AI recruiter, an engaged candidate, and
  // a client contact. Precedence when the text cannot decide: candidate >
  // client > recruiter. A candidate reply must never get a signup link, and a
  // client message must never reach recruiter tools.
  async resolveLaneForInbound({
    phoneNumber,
    phoneNumberId,
    text,
    projectId,
    workspaceId,
    scanAllWorkspaces,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    text?: string | null;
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
    const isClient = await this.clientLaneInboundService.isClientPhone({
      phoneNumber,
      phoneNumberId,
      projectId,
      workspaceId,
      scanAllWorkspaces,
    });

    if (!isEngagedCandidate && !isClient) {
      return 'recruiter';
    }

    const isBoundRecruiter = await this.isBoundRecruiterPhone(phoneNumber, workspaceId);

    if (!isBoundRecruiter) {
      return isEngagedCandidate ? 'candidate' : 'client';
    }

    const decided = await this.classifyDualRoleMessage(text, {
      isEngagedCandidate,
      isClient,
    });

    if (decided) {
      return decided;
    }

    return isEngagedCandidate ? 'candidate' : 'client';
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
    workspaceId?: string | null,
  ): Promise<boolean> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits.length === 0) {
      return false;
    }

    const phoneE164 = `+${digits}`;

    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164, ...(workspaceId ? { workspaceId } : {}) },
      select: { id: true },
    });

    return Boolean(userWorkspace);
  }

  private async classifyDualRoleMessage(
    text?: string | null,
    roles: { isEngagedCandidate: boolean; isClient: boolean } = {
      isEngagedCandidate: true,
      isClient: false,
    },
  ): Promise<InboundLane | null> {
    const message = (text ?? '').trim();

    if (message.length === 0 || !this.decisionsService.isConfigured()) {
      return null;
    }

    const criteria: Record<string, string> = {
      [RECRUITER_CHOICE]:
        'A recruiter asking the assistant to search, filter, update or report on candidates, projects or the desk, or issuing a command like /reset.',
    };

    if (roles.isEngagedCandidate) {
      criteria[CANDIDATE_CHOICE] =
        'A candidate replying about their own job application: availability, salary, notice period, interview times, screening answers, or a short acknowledgement like "yes", "sure", "that works".';
    }

    if (roles.isClient) {
      criteria[CLIENT_CHOICE] =
        'A client sharing or updating a requirement, asking about pipeline progress or shortlisted candidates, giving candidate feedback, or asking for more candidates.';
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
                'This WhatsApp number has more than one role. Is the message a recruiter using the Ask-AI assistant, a candidate replying in their recruiting conversation, or a client talking about their project?',
              criteria,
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

      if (answer.choice === RECRUITER_CHOICE) {
        return 'recruiter';
      }

      if (answer.choice === CANDIDATE_CHOICE && roles.isEngagedCandidate) {
        return 'candidate';
      }

      if (answer.choice === CLIENT_CHOICE && roles.isClient) {
        return 'client';
      }

      return null;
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
