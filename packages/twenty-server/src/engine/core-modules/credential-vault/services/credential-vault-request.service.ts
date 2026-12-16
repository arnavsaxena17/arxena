import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';

import { IsNull, Repository } from 'typeorm';

import {
  CredentialVaultRequestEntity,
  CredentialVaultRequestStatus,
} from 'src/engine/core-modules/credential-vault/entities/credential-vault-request.entity';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { EventLogEmitterService } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.service';
import { CREDENTIAL_VAULT_EVENT } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/credential-vault/credential-vault-event';
import {
  CREDENTIAL_VAULT_FIELD_NAMES,
  type CredentialVaultFieldName,
  type CredentialVaultPayload,
  deriveCredentialKind,
} from 'src/engine/core-modules/credential-vault/types/credential-vault.types';
import { PUBLIC_TOKEN_LINK_DEFAULT_TTL_MS } from 'src/engine/core-modules/public-token-link/constants/public-token-link.constants';
import { PublicTokenLinkService } from 'src/engine/core-modules/public-token-link/services/public-token-link.service';
import {
  generatePublicToken,
  hashPublicToken,
  isValidPublicTokenFormat,
} from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';
import { WHATSAPP_AGENT_CREDENTIAL_SAVED_EVENT } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.constants';
import { type WhatsappAgentAutomationEvent } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.types';

export type CreateCredentialVaultRequestInput = {
  workspaceId: string;
  workspaceMemberId: string | null;
  service: string;
  label: string;
  fields: string[];
  reason?: string | null;
  threadId?: string | null;
  turnId?: string | null;
  ttlMs?: number;
};

export type CredentialVaultRequestLink = {
  requestId: string;
  url: string;
  expiresAt: Date;
};

export type CredentialVaultRequestView = {
  requestId: string;
  service: string;
  label: string;
  fields: CredentialVaultFieldName[];
  reason: string | null;
  expiresAt: Date;
};

@Injectable()
export class CredentialVaultRequestService {
  private readonly logger = new Logger(CredentialVaultRequestService.name);

  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly publicTokenLinkService: PublicTokenLinkService,
    private readonly twentyConfigService: TwentyConfigService,
    @InjectWorkspaceScopedRepository(CredentialVaultRequestEntity)
    private readonly requestRepository: WorkspaceScopedRepository<CredentialVaultRequestEntity>,
    // The public link is opened without a session, so the token lookup cannot
    // be workspace-scoped: the workspace is read from the matched row.
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(CredentialVaultRequestEntity)
    private readonly requestTokenRepository: Repository<CredentialVaultRequestEntity>,
    @Optional()
    private readonly eventLogEmitterService?: EventLogEmitterService,
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
  ) {}

  async createRequest(
    input: CreateCredentialVaultRequestInput,
  ): Promise<CredentialVaultRequestLink> {
    const fields = this.normalizeFields(input.fields);
    const ttlMs = input.ttlMs ?? PUBLIC_TOKEN_LINK_DEFAULT_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs);
    const token = generatePublicToken();

    // A newer request for the same service supersedes older pending links so
    // only one live link exists at a time.
    await this.cancelPendingRequests({
      workspaceId: input.workspaceId,
      workspaceMemberId: input.workspaceMemberId,
      service: input.service,
    });

    const request = await this.requestRepository.save(input.workspaceId, {
      workspaceMemberId: input.workspaceMemberId,
      tokenHash: hashPublicToken(token),
      service: input.service,
      label: input.label,
      fields,
      reason: input.reason ?? null,
      status: CredentialVaultRequestStatus.PENDING,
      expiresAt,
      threadId: input.threadId ?? null,
      turnId: input.turnId ?? null,
    });

    this.emitVaultEvent({
      workspaceId: input.workspaceId,
      action: 'REQUESTED',
      service: input.service,
      requestId: request.id,
    });

    return {
      requestId: request.id,
      url: this.buildRequestUrl(token),
      expiresAt,
    };
  }

  // Returns null for unknown, expired, already-submitted or cancelled tokens.
  async findPendingByToken(
    token: string,
  ): Promise<CredentialVaultRequestEntity | null> {
    if (!isValidPublicTokenFormat(token)) {
      return null;
    }

    const request = await this.findByTokenHash(hashPublicToken(token));

    if (!request) {
      return null;
    }

    if (request.status !== CredentialVaultRequestStatus.PENDING) {
      return null;
    }

    if (request.expiresAt.getTime() <= Date.now()) {
      await this.markExpired(request);

      return null;
    }

    return request;
  }

  async getRequestView(
    token: string,
  ): Promise<CredentialVaultRequestView | null> {
    const request = await this.findPendingByToken(token);

    if (!request) {
      return null;
    }

    return {
      requestId: request.id,
      service: request.service,
      label: request.label,
      fields: request.fields as CredentialVaultFieldName[],
      reason: request.reason,
      expiresAt: request.expiresAt,
    };
  }

  // Writes the encrypted entry and burns the link. Returns null when the token
  // is no longer usable (expired, already submitted, or claimed concurrently).
  async submitRequest({
    token,
    payload,
  }: {
    token: string;
    payload: CredentialVaultPayload;
  }): Promise<{ credentialId: string } | null> {
    const request = await this.findPendingByToken(token);

    if (!request) {
      return null;
    }

    const tokenHash = request.tokenHash;
    const claimed = await this.publicTokenLinkService.claimSingleUse({
      scope: 'credential-vault',
      tokenHash,
      ttlMs: Math.max(request.expiresAt.getTime() - Date.now(), 1000),
    });

    if (!claimed) {
      return null;
    }

    try {
      const fields = request.fields as CredentialVaultFieldName[];
      const entry = await this.credentialVaultService.upsertEntry({
        workspaceId: request.workspaceId,
        workspaceMemberId: request.workspaceMemberId,
        service: request.service,
        label: request.label,
        kind: deriveCredentialKind(fields),
        payload,
      });

      await this.requestRepository.update(
        request.workspaceId,
        { id: request.id },
        {
          status: CredentialVaultRequestStatus.SUBMITTED,
          submittedAt: new Date(),
          credentialId: entry.id,
        },
      );

      this.logger.log(
        `Credential vault request submitted workspaceId=${request.workspaceId} requestId=${request.id} service=${request.service}`,
      );

      if (request.threadId) {
        this.eventEmitter?.emit(WHATSAPP_AGENT_CREDENTIAL_SAVED_EVENT, {
          workspaceId: request.workspaceId,
          workspaceMemberId: request.workspaceMemberId,
          threadId: request.threadId,
          eventId: `credential-saved-${request.id}`,
          service: request.service,
          credentialId: entry.id,
          reason: 'credential_saved',
        } satisfies WhatsappAgentAutomationEvent);
      }

      return { credentialId: entry.id };
    } catch (error) {
      await this.publicTokenLinkService.releaseClaim({
        scope: 'credential-vault',
        tokenHash,
      });

      throw error;
    }
  }

  async cancelPendingRequests({
    workspaceId,
    workspaceMemberId,
    service,
  }: {
    workspaceId: string;
    workspaceMemberId: string | null;
    service: string;
  }): Promise<void> {
    await this.requestRepository.update(
      workspaceId,
      {
        workspaceMemberId: workspaceMemberId ?? IsNull(),
        service,
        status: CredentialVaultRequestStatus.PENDING,
      },
      { status: CredentialVaultRequestStatus.CANCELLED },
    );
  }

  private async findByTokenHash(
    tokenHash: string,
  ): Promise<CredentialVaultRequestEntity | null> {
    return this.requestTokenRepository.findOne({ where: { tokenHash } });
  }

  private async markExpired(
    request: CredentialVaultRequestEntity,
  ): Promise<void> {
    await this.requestRepository.update(
      request.workspaceId,
      { id: request.id },
      { status: CredentialVaultRequestStatus.EXPIRED },
    );
  }

  private emitVaultEvent({
    workspaceId,
    action,
    service,
    credentialId,
    requestId,
  }: {
    workspaceId: string;
    action: 'CREATED' | 'USED' | 'DELETED' | 'REQUESTED' | 'FAILED';
    service: string;
    credentialId?: string;
    requestId?: string;
  }): void {
    if (!this.eventLogEmitterService?.isEnabled()) {
      return;
    }

    void this.eventLogEmitterService
      .createContext({ workspaceId })
      .insertWorkspaceEvent(CREDENTIAL_VAULT_EVENT, {
        action,
        service,
        ...(credentialId ? { credentialId } : {}),
        ...(requestId ? { requestId } : {}),
      });
  }

  private normalizeFields(fields: string[]): CredentialVaultFieldName[] {
    const normalized = fields.filter(
      (field): field is CredentialVaultFieldName =>
        (CREDENTIAL_VAULT_FIELD_NAMES as readonly string[]).includes(field),
    );

    return normalized.length > 0 ? normalized : ['username', 'password'];
  }

  private buildRequestUrl(token: string): string {
    // SERVER_BASE_URL is what the existing public links (workflow approval)
    // use; SERVER_URL is the config-variable fallback.
    const serverUrl = (
      process.env.SERVER_BASE_URL?.trim() ||
      this.twentyConfigService.get('SERVER_URL') ||
      'http://localhost:3000'
    ).replace(/\/$/, '');

    return `${serverUrl}/credential-vault/request/${encodeURIComponent(token)}`;
  }
}
