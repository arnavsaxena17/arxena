import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { CLIENT_LANE_EVENT } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/client-lane/client-lane-event';
import { EventLogEmitterService } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// A client who says "stop" must not be messaged again until a recruiter
// explicitly clears it. The flag lives on clientContact.otherFields so it
// survives restarts and is visible in the CRM.
const OPT_OUT_KEY = 'clientLaneOptOut';

// Outbound client messages are capped per contact so a runaway loop cannot
// flood a client's WhatsApp.
const OUTBOUND_WINDOW_MS = 60 * 60 * 1000;
const MAX_OUTBOUND_PER_HOUR = 20;

const rateKey = (workspaceId: string, clientContactId: string) =>
  `client-lane-outbound:${workspaceId}:${clientContactId}`;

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
  ) {}

  async isOptedOut({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string;
  }): Promise<boolean> {
    const rows: Array<{ otherFields: unknown }> = await this.dataSource.query(
      `SELECT "otherFields" FROM "${getWorkspaceSchemaName(workspaceId)}"."_clientContact"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );

    const otherFields = rows[0]?.otherFields as
      | Record<string, unknown>
      | null
      | undefined;

    return otherFields?.[OPT_OUT_KEY] === true;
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
    await this.dataSource.query(
      `UPDATE "${getWorkspaceSchemaName(workspaceId)}"."_clientContact"
       SET "otherFields" = jsonb_set(
             COALESCE("otherFields", '{}'::jsonb),
             '{${OPT_OUT_KEY}}',
             'true'::jsonb,
             true
           ),
           "updatedAt" = NOW()
       WHERE id = $1`,
      [clientContactId],
    );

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
    await this.dataSource.query(
      `UPDATE "${getWorkspaceSchemaName(workspaceId)}"."_clientContact"
       SET "otherFields" = "otherFields" - '${OPT_OUT_KEY}',
           "updatedAt" = NOW()
       WHERE id = $1`,
      [clientContactId],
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
    const key = rateKey(workspaceId, clientContactId);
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
