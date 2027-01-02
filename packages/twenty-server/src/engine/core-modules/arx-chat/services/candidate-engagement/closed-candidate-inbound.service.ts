import { Injectable, Logger } from '@nestjs/common';

import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';
import { type ObjectLiteral } from 'typeorm';

import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

const OPTED_OUT_STATUS = 'CANDIDATE_OPTED_OUT';
const WRONG_CONTACT_STATUS = 'WRONG_CONTACT';
// Long enough that two auto-responders cannot keep answering each other
const REPLY_WINDOW_MS = 10 * 60 * 1000;
const SEEN_MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
const FALLBACK_REPLY = "Thanks for your message. I'll come back to you.";

type PhoneLookup = {
  phoneNumber?: string | null;
  phoneNumberId?: string | null;
  workspaceId?: string | null;
  scanAllWorkspaces?: boolean;
};

export type ClosedCandidateRow = {
  id: string;
  personId: string;
  projectId: string;
  candidateFlags: unknown;
  candConversationStatus: string | null;
  isProjectActive: boolean | null;
};

type ClosedCandidate = ClosedCandidateRow & { workspaceId: string };

// Someone we talked to whose chat is over. A wrong number is left out: that
// person never was the candidate.
export const isClosedCandidateRow = (row: ClosedCandidateRow): boolean => {
  if (row.candConversationStatus === WRONG_CONTACT_STATUS) {
    return false;
  }

  const flags = parseCandidateFlags(row.candidateFlags) ?? {};
  const definition = getCandidateConversationStatusDefinition(
    row.candConversationStatus,
  );
  const hadConversation =
    flags.startChat === true ||
    flags.startOutreach === true ||
    (definition !== null && definition.group !== 'not_started');

  return (
    hadConversation &&
    (flags.stopChat === true ||
      definition?.isTerminal === true ||
      row.isProjectActive !== true)
  );
};

// A closed candidate who writes in used to be treated as an unknown lead. They
// now get a fixed answer about their own application, with no model involved,
// and the recruiter is told they wrote.
@Injectable()
export class ClosedCandidateInboundService {
  private readonly logger = new Logger(ClosedCandidateInboundService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly cache: CacheStorageService,
  ) {}

  async isClosedCandidatePhone(lookup: PhoneLookup): Promise<boolean> {
    return (await this.findClosedCandidates(lookup)).length > 0;
  }

  async handleInbound({
    message,
    ...lookup
  }: PhoneLookup & {
    message: { id?: string; type?: string; text?: { body?: string } };
  }): Promise<void> {
    const candidates = await this.findClosedCandidates(lookup);
    const candidate = candidates[0];
    const digits = (lookup.phoneNumber ?? '').replace(/\D/g, '');

    if (!candidate) {
      return;
    }

    // Meta redelivers a webhook it thinks was missed
    if (
      message.id &&
      !(await this.cache.setIfAbsent(
        `closed-candidate-seen:${message.id}`,
        true,
        SEEN_MESSAGE_TTL_MS,
      ))
    ) {
      return;
    }

    const text =
      message.text?.body?.trim() ||
      `[${message.type ?? 'unsupported'} message]`;

    await this.logMessage({
      candidate,
      direction: 'in',
      phone: `+${digits}`,
      text,
      externalMessageId: message.id ?? null,
    });

    // An emoji on our last message is not a question to answer
    if (message.type === 'reaction') {
      return;
    }

    // Opting out of one job means no messages at all
    if (
      candidates.some(
        (entry) => entry.candConversationStatus === OPTED_OUT_STATUS,
      )
    ) {
      return;
    }

    // Also tells the recruiter, on every message
    const status = await getCandidateLane()?.getJobStatus({
      workspaceId: candidate.workspaceId,
      candidateId: candidate.id,
      inboundText: text,
    });

    if (
      !(await this.cache.setIfAbsent(
        `closed-candidate-reply:${candidate.workspaceId}:${digits}`,
        true,
        REPLY_WINDOW_MS,
      ))
    ) {
      return;
    }

    const reply = status
      ? `Thanks for your message about the ${status.role} role. I'll come back to you.`
      : FALLBACK_REPLY;
    const sent = await this.whatsappCloudSenderService.sendText(digits, reply);

    if (sent.length > 0 && message.id) {
      void this.whatsappCloudSenderService.markAsRead(message.id);
    }

    for (const part of sent) {
      await this.logMessage({
        candidate,
        direction: 'out',
        phone: `+${digits}`,
        text: part.text,
        externalMessageId: part.messageId,
      });
    }
  }

  // Newest first, so the answer is about the latest application
  private async findClosedCandidates({
    phoneNumber,
    phoneNumberId,
    workspaceId,
    scanAllWorkspaces,
  }: PhoneLookup): Promise<ClosedCandidate[]> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits === '') {
      return [];
    }

    const workspaceIds = workspaceId
      ? [workspaceId]
      : scanAllWorkspaces
        ? await this.workspaceQueryService.getWorkspaces()
        : await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers(
            { phoneNumberId, phoneNumber },
          );

    if (workspaceIds.length === 0) {
      return [];
    }

    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (currentWorkspaceId, schema) => {
          const personIds = await findPersonIdsByPhone({
            runQuery: (sql, parameters) =>
              this.workspaceQueryService.executeWorkspaceRawQuery(
                sql,
                parameters,
                currentWorkspaceId,
              ),
            schema: schema,
            phone: digits,
          });

          if (personIds.length === 0) {
            return null;
          }

          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT c.id, c."peopleId" AS "personId", c."projectId",
                      c."candidateFlags", c."candConversationStatus",
                      p."isActive" AS "isProjectActive"
               FROM ${schema}."_candidate" c
               JOIN ${schema}."_project" p ON p.id = c."projectId"
               WHERE c."deletedAt" IS NULL AND p."deletedAt" IS NULL
                 AND c."peopleId" = ANY($1::uuid[])
               ORDER BY c."updatedAt" DESC LIMIT 50`,
              [personIds],
              currentWorkspaceId,
            )) as ClosedCandidateRow[];
          const closed = rows.filter(isClosedCandidateRow);

          return closed.length > 0
            ? closed.map((row) => ({ ...row, workspaceId: currentWorkspaceId }))
            : null;
        },
        { requiredTable: '_candidate', workspaceIds },
      );

    return (results as Array<ClosedCandidate[] | null>).flatMap(
      (rows) => rows ?? [],
    );
  }

  private async logMessage({
    candidate,
    direction,
    phone,
    text,
    externalMessageId,
  }: {
    candidate: ClosedCandidate;
    direction: 'in' | 'out';
    phone: string;
    text: string;
    externalMessageId: string | null;
  }): Promise<void> {
    const agentPhone = this.whatsappCloudSenderService.getAgentPhoneNumberId();
    const systemActor = buildCreatedByFromSystem();
    const isInbound = direction === 'in';

    try {
      await this.globalWorkspaceOrmManager.executeInWorkspaceContext(
        async () => {
          const repository =
            await this.globalWorkspaceOrmManager.getRepository<ObjectLiteral>(
              candidate.workspaceId,
              'chatMessage',
              { shouldBypassPermissionChecks: true },
            );

          await repository.save({
            name: isInbound ? 'candidateMessage' : 'botMessage',
            createdBy: systemActor,
            updatedBy: systemActor,
            message: text,
            phoneFrom: isInbound ? phone : agentPhone,
            phoneTo: isInbound ? agentPhone : phone,
            typeOfMessage: 'whatsapp-official',
            externalMessageId,
            whatsappDeliveryStatus: isInbound
              ? 'receivedFromCandidate'
              : 'sent',
            candidateId: candidate.id,
            personId: candidate.personId,
            projectId: candidate.projectId,
          });
        },
        buildSystemAuthContext(candidate.workspaceId),
      );
    } catch (error) {
      // A missing log row must not stop the reply
      this.logger.error(
        `Failed to log a closed candidate's message: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
