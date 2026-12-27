import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';
import { type QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { withWorkspaceRepository } from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { CLIENT_LANE_EVENT } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/client-lane/client-lane-event';
import { EventLogEmitterService } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// A client who says "stop" must not be messaged again until a recruiter
// explicitly clears it. The flag lives on clientContact.otherFields so it
// survives restarts and is visible in the CRM.
const OPT_OUT_KEY = 'clientLaneOptOut';

// Outbound client messages are capped per contact so a runaway loop cannot
// flood a client's WhatsApp.
const OUTBOUND_WINDOW_MS = 60 * 60 * 1000;
const MAX_OUTBOUND_PER_HOUR = 20;

type ClientContactRecord = {
  id: string;
  otherFields: Record<string, unknown> | null;
};

const rateKey = (workspaceId: string, personId: string) =>
  `client-lane-outbound:${workspaceId}:${personId}`;

export type ClientLaneAuditAction =
  | 'INBOUND'
  | 'OUTBOUND'
  | 'STAGE_STARTED'
  | 'SHORTLIST_SHARED'
  | 'OPTED_OUT'
  | 'RATE_LIMITED'
  | 'TOOL_CALLED';

@Injectable()
export class ClientLaneGuardService {
  private readonly logger = new Logger(ClientLaneGuardService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineClientLane)
    private readonly cache: CacheStorageService,
    private readonly eventLogEmitterService: EventLogEmitterService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  async isOptedOut({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string;
  }): Promise<boolean> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ otherFields: Record<string, unknown> | null }> =
      await this.dataSource.query(
        `SELECT "otherFields" FROM "${schema}"."_clientContact"
         WHERE id IN ${samePersonClientContactIdsSql(schema, '$1')}`,
        [clientContactId],
      );

    return rows.some(({ otherFields }) => otherFields?.[OPT_OUT_KEY] === true);
  }

  async optOut({
    workspaceId,
    clientContactId,
    projectId,
  }: {
    workspaceId: string;
    clientContactId: string;
    projectId?: string | null;
  }): Promise<void> {
    await this.updateSamePersonContacts(workspaceId, clientContactId, {
      otherFields: () =>
        `jsonb_set(COALESCE("otherFields", '{}'::jsonb), '{${OPT_OUT_KEY}}', 'true'::jsonb, true)`,
    });

    this.audit({
      workspaceId,
      action: 'OPTED_OUT',
      clientContactId,
      projectId: projectId ?? undefined,
    });
  }

  async clearOptOut({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string;
  }): Promise<void> {
    await this.updateSamePersonContacts(workspaceId, clientContactId, {
      otherFields: () => `"otherFields" - '${OPT_OUT_KEY}'`,
    });
  }

  // The flag is changed in SQL, not read and written back, so a permission
  // switch the recruiter edits at the same moment is not lost
  private async updateSamePersonContacts(
    workspaceId: string,
    clientContactId: string,
    patch: QueryDeepPartialEntity<ClientContactRecord>,
  ): Promise<void> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const contacts: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${schema}"."_clientContact"
       WHERE id IN ${samePersonClientContactIdsSql(schema, '$1')}`,
      [clientContactId],
    );

    if (contacts.length === 0) {
      return;
    }

    await withWorkspaceRepository<ClientContactRecord, unknown>(
      {
        globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
        workspaceId,
        objectName: 'clientContact',
      },
      (repository) =>
        repository.update(
          contacts.map(({ id }) => id),
          patch,
        ),
    );
  }

  // Returns false when the contact has hit the hourly outbound cap.
  async consumeOutboundSlot({
    workspaceId,
    clientContactId,
    projectId,
  }: {
    workspaceId: string;
    clientContactId: string;
    projectId?: string | null;
  }): Promise<boolean> {
    // Reads deleted rows too, so removing a contact never resets the cap
    const contacts: Array<{ personId: string | null }> =
      await this.dataSource.query(
        `SELECT "personId" FROM "${getWorkspaceSchemaName(workspaceId)}"."_clientContact"
         WHERE id = $1 LIMIT 1`,
        [clientContactId],
      );
    // One person can have a contact row per project but has one phone
    const key = rateKey(workspaceId, contacts[0]?.personId ?? clientContactId);
    const count = await this.cache.incrBy(key, 1);

    if (count === 1) {
      await this.cache.set(key, count, OUTBOUND_WINDOW_MS);
    }

    if (count > MAX_OUTBOUND_PER_HOUR) {
      this.logger.warn(
        `Client contact ${clientContactId} hit the outbound cap (${MAX_OUTBOUND_PER_HOUR}/h)`,
      );
      this.audit({
        workspaceId,
        action: 'RATE_LIMITED',
        clientContactId,
        projectId: projectId ?? undefined,
      });

      return false;
    }

    return true;
  }

  audit({
    workspaceId,
    action,
    clientContactId,
    projectId,
    stage,
    toolName,
    candidateCount,
  }: {
    workspaceId: string;
    action: ClientLaneAuditAction;
    clientContactId: string;
    projectId?: string;
    stage?: string;
    toolName?: string;
    candidateCount?: number;
  }): void {
    if (!this.eventLogEmitterService?.isEnabled()) {
      return;
    }

    void this.eventLogEmitterService
      .createContext({ workspaceId })
      .insertWorkspaceEvent(CLIENT_LANE_EVENT, {
        action,
        clientContactId,
        ...(projectId ? { projectId } : {}),
        ...(stage ? { stage } : {}),
        ...(toolName ? { toolName } : {}),
        ...(candidateCount !== undefined ? { candidateCount } : {}),
      });
  }
}
