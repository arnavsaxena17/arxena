import { Injectable, Logger } from '@nestjs/common';

import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';

// The candidate-chat services authenticate with an API token. A tool call
// acts as the recruiter; a job or listener has no user and uses the
// workspace's API key, like CandidateChatControlListener.
@Injectable()
export class RecruiterApiTokenService {
  private readonly logger = new Logger(RecruiterApiTokenService.name);

  constructor(
    private readonly accessTokenService: AccessTokenService,
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {}

  async getToken({
    workspaceId,
    userId,
  }: {
    workspaceId: string;
    userId?: string | null;
  }): Promise<string | null> {
    if (typeof userId === 'string' && userId.length > 0) {
      try {
        const { token } = await this.accessTokenService.generateAccessToken({
          userId,
          workspaceId,
          authProvider: AuthProviderEnum.Password,
        });

        return token;
      } catch (error) {
        this.logger.warn(
          `User token failed for ${userId}, falling back to the workspace API key: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return this.getWorkspaceApiKeyToken(workspaceId);
  }

  private async getWorkspaceApiKeyToken(
    workspaceId: string,
  ): Promise<string | null> {
    try {
      const schema =
        this.workspaceQueryService.getDataSourceSchema(workspaceId);
      const apiKeys = await this.workspaceQueryService.getApiKeys(
        workspaceId,
        schema,
      );

      if (!apiKeys?.length) {
        return null;
      }

      const token =
        await this.workspaceQueryService.apiKeyService.generateApiKeyToken(
          workspaceId,
          apiKeys[0].id,
        );

      return token?.token ?? null;
    } catch (error) {
      this.logger.error(
        `No API token for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }
}
