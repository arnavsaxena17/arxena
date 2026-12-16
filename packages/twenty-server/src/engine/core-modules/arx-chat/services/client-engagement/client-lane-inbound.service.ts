import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

// Phone numbers are stored with and without country codes, so match on the
// last 10 digits the same way the candidate lookup does.
const PHONE_MATCH_DIGITS = 10;
// The webhook ack waits on this lookup, so keep the decision call short.
const DECISION_TIMEOUT_MS = 3_000;
const DECISION_CONFIDENCE_THRESHOLD = 0.6;

const CLIENT_CHOICE = 'client_message';
const RECRUITER_CHOICE = 'recruiter_command';

type ClientContactRow = {
  id: string;
  workspaceMemberId: string | null;
};

// A client contact is reachable on WhatsApp when they have a workspace member
// (CLIENT_TYPE) or a bound userWorkspace phone. The contact row itself is the
// role record; the phone binding lives on core userWorkspace.
@Injectable()
export class ClientLaneInboundService {
  private readonly logger = new Logger(ClientLaneInboundService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly decisionsService: DecisionsService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
  ) {}

  // True when the sender phone belongs to a client contact in any workspace.
  async isClientPhone({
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
              `SELECT cc."id", cc."workspaceMemberId"
             FROM ${dataSourceSchema}."_clientContact" cc
             JOIN ${dataSourceSchema}.person person ON person."id" = cc."personId"
             WHERE cc."deletedAt" IS NULL
               AND ($2::uuid IS NULL OR cc."projectId" = $2 OR EXISTS (
                 SELECT 1 FROM ${dataSourceSchema}."_project" p
                 WHERE p."id" = $2 AND p."primaryClientContactId" = cc."id"
               ))
               AND (
                 person."phonesPrimaryPhoneNumber" ILIKE $1
                 OR person."phonesAdditionalPhones"::text ILIKE $1
               )
             LIMIT 50`,
              [`%${needle}%`, projectId ?? null],
              workspaceId,
            )) as ClientContactRow[];

          return rows.length > 0 ? workspaceId : null;
        },
        { requiredTable: '_clientContact', workspaceIds },
      );

    const matched = results.some((result) => result !== null);

    if (matched) {
      this.logger.log(
        `Inbound phone ${needle} belongs to a client contact; keeping it on the client lane`,
      );
    }

    return matched;
  }

  // The same phone can be a bound Ask-AI recruiter and a client contact. When
  // both are true the message text decides: a recruiter command stays on the
  // recruiter lane, anything else is a client message. The client lane wins
  // when the decision model is unavailable or unsure, because a client message
  // must never reach recruiter tools.
  async resolveLaneForInbound({
    phoneNumber,
    phoneNumberId,
    text,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    text?: string | null;
  }): Promise<'client' | 'recruiter'> {
    const isClient = await this.isClientPhone({ phoneNumber, phoneNumberId });

    if (!isClient) {
      return 'recruiter';
    }

    const isBoundRecruiter = await this.isBoundRecruiterPhone(phoneNumber);

    if (!isBoundRecruiter) {
      return 'client';
    }

    const looksLikeRecruiterCommand = await this.classifyDualRoleMessage(text);

    return looksLikeRecruiterCommand ? 'recruiter' : 'client';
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
                'This WhatsApp number is both a recruiter account and a client contact. Is the message a recruiter using the Ask-AI assistant, or a client talking about their project?',
              criteria: {
                [RECRUITER_CHOICE]:
                  'A recruiter asking the assistant to search, filter, update or report on candidates, projects or the desk, or issuing a command like /reset.',
                [CLIENT_CHOICE]:
                  'A client sharing or updating a requirement, asking about pipeline progress or shortlisted candidates, giving candidate feedback, or asking for more candidates.',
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
        `Lane decision failed, keeping the message on the client lane: ${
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
