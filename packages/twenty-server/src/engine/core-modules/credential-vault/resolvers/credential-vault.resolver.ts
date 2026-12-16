import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query } from '@nestjs/graphql';

import { PermissionFlagType } from 'twenty-shared/constants';

import { MetadataResolver } from 'src/engine/api/graphql/graphql-config/decorators/metadata-resolver.decorator';
import { CreateCredentialVaultRequestInput } from 'src/engine/core-modules/credential-vault/dtos/create-credential-vault-request.input';
import { CredentialVaultEntryMetadataDTO } from 'src/engine/core-modules/credential-vault/dtos/credential-vault-entry.dto';
import { CredentialVaultRequestLinkDTO } from 'src/engine/core-modules/credential-vault/dtos/credential-vault-request-link.dto';
import { CredentialVaultRequestService } from 'src/engine/core-modules/credential-vault/services/credential-vault-request.service';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { AuthWorkspaceMemberId } from 'src/engine/decorators/auth/auth-workspace-member-id.decorator';
import { SettingsPermissionGuard } from 'src/engine/guards/settings-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

@UseGuards(
  WorkspaceAuthGuard,
  SettingsPermissionGuard(PermissionFlagType.CONNECTED_ACCOUNTS),
)
@MetadataResolver()
export class CredentialVaultResolver {
  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly credentialVaultRequestService: CredentialVaultRequestService,
  ) {}

  @Query(() => [CredentialVaultEntryMetadataDTO])
  async credentialVaultEntries(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @AuthWorkspaceMemberId() workspaceMemberId: string,
  ): Promise<CredentialVaultEntryMetadataDTO[]> {
    return this.credentialVaultService.listEntries({
      workspaceId: workspace.id,
      workspaceMemberId,
    });
  }

  @Mutation(() => Boolean)
  async deleteCredentialVaultEntry(
    @Args('credentialId') credentialId: string,
    @AuthWorkspace() workspace: WorkspaceEntity,
    @AuthWorkspaceMemberId() workspaceMemberId: string,
  ): Promise<boolean> {
    return this.credentialVaultService.deleteEntry({
      workspaceId: workspace.id,
      workspaceMemberId,
      credentialId,
    });
  }

  @Mutation(() => CredentialVaultRequestLinkDTO)
  async createCredentialVaultRequest(
    @Args('input') input: CreateCredentialVaultRequestInput,
    @AuthWorkspace() workspace: WorkspaceEntity,
    @AuthWorkspaceMemberId() workspaceMemberId: string,
  ): Promise<CredentialVaultRequestLinkDTO> {
    return this.credentialVaultRequestService.createRequest({
      workspaceId: workspace.id,
      workspaceMemberId,
      service: input.service,
      label: input.label,
      fields: input.fields,
      reason: input.reason ?? null,
    });
  }
}
