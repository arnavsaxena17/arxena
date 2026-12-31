import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { isOrgChartEnabledEnv } from 'twenty-shared';
import {
  DataSource,
  EntityManager,
  type ObjectLiteral,
  Repository,
} from 'typeorm';

import {
  createOpenRouterClient,
  OPENROUTER_CHAT_MODEL,
} from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { ApiKeyService } from 'src/engine/core-modules/api-key/services/api-key.service';
import {
  buildChatCompletionReasoningParams,
  type ChatCompletionReasoningParams,
} from 'src/engine/core-modules/arx-chat/utils/chat-completion-reasoning.util';
import {
  getSystemMetaWhatsappEnvCredentials,
  resolveUseSystemMetaAccount,
} from 'src/engine/core-modules/arx-chat/utils/meta-whatsapp-account.util';
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { EmailService } from 'src/engine/core-modules/email/email.service';
import { EnvironmentService } from 'src/engine/core-modules/environment/environment.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { DataSourceEntity } from 'src/engine/metadata-modules/data-source/data-source.entity';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { type MeteredChatClient } from 'src/engine/core-modules/metered-llm/types/metered-llm.types';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { type WorkspaceRepository } from 'src/engine/twenty-orm/repository/workspace.repository';
import { TwentyORMGlobalManager } from 'src/engine/twenty-orm/twenty-orm-global.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceDataSourceService } from 'src/engine/workspace-datasource/workspace-datasource.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { WebSocketService } from 'src/modules/websocket/websocket.service';
import { StaticGraphQLService } from '../graphql/static-graphql.service';

const readTrimmedId = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    const trimmed = value.trim();

    return trimmed || undefined;
  }

  if (value && typeof value === 'object' && 'id' in value) {
    return readTrimmedId((value as { id?: unknown }).id);
  }

  return undefined;
};

export type UnipileAccountMappingType = 'LINKEDIN' | 'WHATSAPP';

export type WorkspaceIntegrationKeys = {
  openaikey?: string;
  twilio_account_sid?: string;
  twilio_auth_token?: string;
  linkedin_url?: string;
  whatsapp_key?: string;
  linkedin_unipile_account_id?: string;
  whatsapp_unipile_account_id?: string;
  linkedin_profile_id?: string;
  anthropic_key?: string;
  facebook_whatsapp_api_token?: string;
  facebook_whatsapp_phone_number_id?: string;
  whatsapp_web_phone_number?: string;
  facebook_whatsapp_app_id?: string;
  facebook_whatsapp_asset_id?: string;
  use_system_meta_account?: string;
  is_chrome_extension_installed?: string;
  chrome_extension_id?: string;
  is_org_chart_enabled?: string;
};

const WORKSPACE_KEY_PROPERTY_BY_NAME: Record<string, keyof WorkspaceEntity> = {
  openaikey: 'openaikey',
  twilio_account_sid: 'twilioAccountSid',
  twilioAccountSid: 'twilioAccountSid',
  twilio_auth_token: 'twilioAuthToken',
  twilioAuthToken: 'twilioAuthToken',
  linkedin_url: 'linkedinUrl',
  linkedinUrl: 'linkedinUrl',
  whatsapp_key: 'whatsappKey',
  whatsappKey: 'whatsappKey',
  linkedin_unipile_account_id: 'linkedinUnipileAccountId',
  linkedinUnipileAccountId: 'linkedinUnipileAccountId',
  whatsapp_unipile_account_id: 'whatsappUnipileAccountId',
  whatsappUnipileAccountId: 'whatsappUnipileAccountId',
  linkedin_profile_id: 'linkedinProfileId',
  linkedinProfileId: 'linkedinProfileId',
  anthropic_key: 'anthropicKey',
  anthropicKey: 'anthropicKey',
  facebook_whatsapp_api_token: 'facebookWhatsappApiToken',
  facebookWhatsappApiToken: 'facebookWhatsappApiToken',
  facebook_whatsapp_phone_number_id: 'facebookWhatsappPhoneNumberId',
  facebookWhatsappPhoneNumberId: 'facebookWhatsappPhoneNumberId',
  whatsapp_web_phone_number: 'whatsappWebPhoneNumber',
  whatsappWebPhoneNumber: 'whatsappWebPhoneNumber',
  facebook_whatsapp_app_id: 'facebookWhatsappAppId',
  facebookWhatsappAppId: 'facebookWhatsappAppId',
  facebook_whatsapp_asset_id: 'facebookWhatsappAssetId',
  facebookWhatsappAssetId: 'facebookWhatsappAssetId',
  use_system_meta_account: 'useSystemMetaAccount',
  useSystemMetaAccount: 'useSystemMetaAccount',
  is_chrome_extension_installed: 'isChromeExtensionInstalled',
  isChromeExtensionInstalled: 'isChromeExtensionInstalled',
  chrome_extension_id: 'chromeExtensionId',
  chromeExtensionId: 'chromeExtensionId',
  is_org_chart_enabled: 'isOrgChartEnabled',
  isOrgChartEnabled: 'isOrgChartEnabled',
};

@Injectable()
export class WorkspaceQueryService {
  constructor(
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(DataSourceEntity)
    public readonly dataSourceRepository: Repository<DataSourceEntity>,
    @InjectDataSource()
    private readonly metadataDataSource: DataSource,
    public readonly apiKeyService: ApiKeyService,
    public readonly accessTokenService: AccessTokenService,
    public readonly workspaceDataSourceService: WorkspaceDataSourceService,
    public readonly webSocketService: WebSocketService,
    public readonly emailService: EmailService,
    private readonly environmentService: EnvironmentService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly twentyORMGlobalManager: TwentyORMGlobalManager,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly aiModelRegistryService: AiModelRegistryService,
    public readonly meteredLlmService: MeteredLlmService,
  ) {}

  async getWorkspaceIdFromToken(apiToken: string) {
    if (!apiToken) {
      throw new Error('API token is required');
    }
    try {
      const validatedToken =
        await this.accessTokenService.validateToken(apiToken);

      return validatedToken.workspace.id;
    } catch (error) {
      console.error('Error getting workspace ID from token:', error);
      throw new Error(
        `Failed to get workspace ID from token: ${error.message}`,
      );
    }
  }

  async getWorkspaceMemberIdFromToken(
    apiToken: string,
  ): Promise<string | null> {
    if (!apiToken) {
      return null;
    }
    try {
      const validatedToken =
        await this.accessTokenService.validateToken(apiToken);
      return validatedToken.workspaceMemberId ?? null;
    } catch {
      return null;
    }
  }

  async getWorkspaceMemberLinkedinUnipileAccountId(
    workspaceId: string,
    workspaceMemberId: string,
  ): Promise<string | null> {
    if (!workspaceId || !workspaceMemberId) {
      return null;
    }

    try {
      return await this.executeInWorkspaceContext(workspaceId, async () => {
        const memberRepository = await this.getObjectRepository<{
          id: string;
          linkedinUnipileAccountId: string | null;
        }>(workspaceId, 'workspaceMember');
        const member = await memberRepository.findOne({
          where: { id: workspaceMemberId },
          select: { linkedinUnipileAccountId: true },
        });
        const accountId = member?.linkedinUnipileAccountId?.trim();

        return accountId ? accountId : null;
      });
    } catch (error) {
      console.error(
        'getWorkspaceMemberLinkedinUnipileAccountId: query failed',
        workspaceId,
        workspaceMemberId,
        error,
      );

      return null;
    }
  }

  async listWorkspaceMemberLinkedinUnipileProfiles(
    workspaceId: string,
  ): Promise<
    Array<{
      workspaceMemberId: string;
      // The member's user, so callers that only know the user can find them
      userId: string | null;
      linkedinUnipileAccountId: string;
      linkedinProfile: unknown;
    }>
  > {
    if (!workspaceId) {
      return [];
    }

    try {
      return await this.executeInWorkspaceContext(workspaceId, async () => {
        const memberRepository = await this.getObjectRepository<{
          id: string;
          userId: string | null;
          linkedinUnipileAccountId: string | null;
          linkedinProfile: unknown;
        }>(workspaceId, 'workspaceMember');
        const members = await memberRepository.find();

        return members.flatMap((member) => {
          const linkedinUnipileAccountId = readTrimmedId(
            member.linkedinUnipileAccountId,
          );
          if (!linkedinUnipileAccountId) {
            return [];
          }

          const memberId = readTrimmedId(member.id) ?? '';

          return [
            {
              workspaceMemberId: memberId,
              userId: readTrimmedId(member.userId) ?? null,
              linkedinUnipileAccountId,
              linkedinProfile: member.linkedinProfile,
            },
          ];
        });
      });
    } catch (error) {
      console.error(
        'listWorkspaceMemberLinkedinUnipileProfiles: query failed',
        workspaceId,
        error,
      );

      return [];
    }
  }

  async getWorkspaceNameFromToken(apiToken: string) {
    if (!apiToken) {
      throw new Error('API token is required');
    }
    try {
      const validatedToken =
        await this.accessTokenService.validateToken(apiToken);
      console.log(
        'This isthe validated name workspace:',
        validatedToken.workspace.displayName,
      );
      return validatedToken.workspace.displayName;
    } catch (error) {
      console.error('Error getting workspace name from token:', error);
      throw new Error(
        `Failed to get workspace name from token: ${error.message}`,
      );
    }
  }

  async getWorkspaceApiKey(
    workspaceId: string,
    keyName: string,
  ): Promise<string | null> {
    try {
      return this.getSpecificWorkspaceKey(workspaceId, keyName);
    } catch (error) {
      console.log(
        `Error fetching ${keyName} for workspace ${workspaceId}:`,
        error,
      );
      return null;
    }
  }

  async initializeLLMClients(workspaceId: string) {
    const anthropicKey =
      (await this.getWorkspaceApiKey(workspaceId, 'anthropicKey')) || '';

    return {
      // Talks to OpenRouter and charges each call to this workspace
      openAIclient: this.meteredLlmService.createChatClient(
        { workspaceId, feature: 'AI_BACKGROUND' },
        createOpenRouterClient(),
      ),
      anthropic: new Anthropic({ apiKey: anthropicKey }),
    };
  }

  // Chat-completions client for the workspace's configured model. The Ask AI
  // agent resolves credentials through the AI model registry (provider keys
  // from env or the workspace's provider credential), so candidate-facing
  // agents use the same path instead of the legacy `openaikey` column, which
  // is empty on most workspaces.
  async getWorkspaceChatCompletionClient(workspaceId: string): Promise<{
    client: MeteredChatClient;
    model: string;
    supportsStructuredOutputs: boolean;
    // Extra request fields the provider needs on every call. OpenRouter needs
    // them to keep a reasoning model's thinking out of `content`.
    reasoningParams: ChatCompletionReasoningParams;
  } | null> {
    const workspace = await this.workspaceRepository.findOne({
      where: { id: workspaceId },
      select: { id: true, fastModel: true, smartModel: true },
    });

    if (!workspace) {
      return null;
    }

    const modelId = workspace.smartModel || workspace.fastModel;

    if (modelId) {
      try {
        const providerConfig =
          await this.aiModelRegistryService.resolveOpenAiCompatibleProviderConfig(
            { modelId, workspaceId },
          );

        if (providerConfig) {
          return {
            client: this.meteredLlmService.createChatClient(
              {
                workspaceId,
                feature: 'AI_BACKGROUND',
                keySource: providerConfig.keySource,
                registryModelId: providerConfig.registryModelId,
              },
              new OpenAI({
                apiKey: providerConfig.apiKey,
                ...(providerConfig.baseUrl
                  ? { baseURL: providerConfig.baseUrl }
                  : {}),
              }),
            ),
            model: providerConfig.model,
            supportsStructuredOutputs: providerConfig.supportsStructuredOutputs,
            reasoningParams: buildChatCompletionReasoningParams(
              providerConfig.providerName,
            ),
          };
        }
      } catch (error) {
        console.warn(
          `Could not resolve a chat-completions provider for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (!process.env.OPENROUTER_API_KEY?.trim()) {
      return null;
    }

    return {
      client: this.meteredLlmService.createChatClient(
        { workspaceId, feature: 'AI_BACKGROUND' },
        createOpenRouterClient(),
      ),
      model: OPENROUTER_CHAT_MODEL,
      supportsStructuredOutputs: true,
      reasoningParams: buildChatCompletionReasoningParams('openrouter'),
    };
  }

  getDataSourceSchema(workspaceId: string) {
    return getWorkspaceSchemaName(workspaceId);
  }

  async getObjectRepository<T extends ObjectLiteral>(
    workspaceId: string,
    objectNameSingular: string,
  ): Promise<WorkspaceRepository<T>> {
    return this.twentyORMGlobalManager.getRepositoryForWorkspace<T>(
      workspaceId,
      objectNameSingular,
      { shouldBypassPermissionChecks: true },
    );
  }

  // WorkspaceRepository ops read AsyncLocalStorage — wrap all find/save/update/delete.
  async executeInWorkspaceContext<T>(
    workspaceId: string,
    fn: () => T | Promise<T>,
  ): Promise<T> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      fn,
      authContext,
    );
  }

  // Workspace-schema SQL for system/jobs when repository APIs are awkward (joins, DDL, bulk).
  async executeWorkspaceRawQuery<T = unknown>(
    query: string,
    parameters: unknown[] = [],
    workspaceId?: string,
  ): Promise<T> {
    if (!query || !workspaceId) {
      throw new Error(
        `Invalid parameters: query=${query}, workspaceId=${workspaceId}`,
      );
    }

    return this.executeInWorkspaceContext(workspaceId, async () => {
      const dataSource =
        await this.globalWorkspaceOrmManager.getGlobalWorkspaceDataSource();

      return dataSource.query(query, parameters, undefined, {
        shouldBypassPermissionChecks: true,
      }) as Promise<T>;
    });
  }

  // Physical table for workspaceMember in tenant schemas.
  async resolveWorkspaceMemberTableName(
    schema: string,
  ): Promise<'workspaceMember' | null> {
    if (await this.checkIfTableExists(schema, 'workspaceMember')) {
      return 'workspaceMember';
    }

    return null;
  }

  /**
   * Indexed mapping (metadata.unipile_accounts), maintained when a member links Unipile in profile.
   */
  private async findWorkspaceIdFromUnipileMetadataMapping(
    accountId: string,
    accountType: UnipileAccountMappingType,
  ): Promise<string | null> {
    try {
      const rows = await this.metadataDataSource.query(
        `SELECT workspace_id FROM metadata.unipile_accounts
         WHERE account_id = $1 AND account_type = $2
         LIMIT 1`,
        [accountId, accountType],
      );

      return rows?.[0]?.workspace_id ?? null;
    } catch (error) {
      console.error(
        'findWorkspaceIdFromUnipileMetadataMapping: query failed',
        accountId,
        accountType,
        error,
      );

      return null;
    }
  }

  // Fallback: scan each tenant schema workspaceMember for Unipile account columns.
  private async findWorkspaceIdFromTenantMembersByUnipileColumn(
    accountId: string,
    columnName: 'whatsappUnipileAccountId' | 'linkedinUnipileAccountId',
  ): Promise<string | null> {
    const workspaceIds = await this.getWorkspaces();
    if (workspaceIds.length === 0) {
      return null;
    }

    // Schema name is derived from workspaceId (getWorkspaceSchemaName) — do not
    // gate on core.dataSource rows; that table can be empty after ORM migrations
    // while tenant schemas still exist.
    for (const workspaceId of workspaceIds) {
      const schema = this.getDataSourceSchema(workspaceId);
      const memberTable = await this.resolveWorkspaceMemberTableName(schema);

      if (!memberTable) {
        continue;
      }

      const columnExists = await this.checkIfColumnExists(
        schema,
        memberTable,
        columnName,
        { silent: true },
      );

      if (!columnExists) {
        continue;
      }

      try {
        const rows = await this.executeWorkspaceRawQuery<
          Array<Record<string, unknown>>
        >(
          `SELECT 1 FROM ${schema}."${memberTable}" WHERE "${columnName}" = $1 LIMIT 1`,
          [accountId],
          workspaceId,
        );

        if (rows?.length) {
          return workspaceId;
        }
      } catch (error) {
        console.error(
          `findWorkspaceIdFromTenantMembersByUnipileColumn: workspace ${workspaceId}`,
          error,
        );
      }
    }

    return null;
  }

  async upsertUnipileMemberAccountMapping(
    workspaceMemberId: string,
    workspaceId: string,
    accountId: string,
    accountType: UnipileAccountMappingType,
  ): Promise<void> {
    await this.metadataDataSource.query(
      `INSERT INTO metadata.unipile_accounts
        (workspace_member_id, workspace_id, account_id, account_type, last_active)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (workspace_member_id, account_type)
       DO UPDATE SET
         account_id = EXCLUDED.account_id,
         workspace_id = EXCLUDED.workspace_id,
         last_active = NOW()`,
      [workspaceMemberId, workspaceId, accountId, accountType],
    );
  }

  async deleteUnipileMemberAccountMapping(
    workspaceMemberId: string,
    accountType: UnipileAccountMappingType,
  ): Promise<void> {
    await this.metadataDataSource.query(
      `DELETE FROM metadata.unipile_accounts
       WHERE workspace_member_id = $1 AND account_type = $2`,
      [workspaceMemberId, accountType],
    );
  }

  async findWorkspaceIdByWhatsappUnipileAccountId(
    accountId: string,
  ): Promise<string | null> {
    if (!accountId) {
      console.log(
        'findWorkspaceIdByWhatsappUnipileAccountId: accountId is empty, skipping lookup',
      );
      return null;
    }

    try {
      const fromMapping = await this.findWorkspaceIdFromUnipileMetadataMapping(
        accountId,
        'WHATSAPP',
      );

      if (fromMapping) {
        return fromMapping;
      }

      return await this.findWorkspaceIdFromTenantMembersByUnipileColumn(
        accountId,
        'whatsappUnipileAccountId',
      );
    } catch (error) {
      console.error(
        'findWorkspaceIdByWhatsappUnipileAccountId: Failed to lookup workspace for account id',
        accountId,
        'Error:',
        error,
      );

      return null;
    }
  }

  async findWorkspaceIdByLinkedinUnipileAccountId(
    accountId: string,
  ): Promise<string | null> {
    if (!accountId) {
      console.log(
        'findWorkspaceIdByLinkedinUnipileAccountId: accountId is empty, skipping lookup',
      );

      return null;
    }

    try {
      const fromMapping = await this.findWorkspaceIdFromUnipileMetadataMapping(
        accountId,
        'LINKEDIN',
      );

      if (fromMapping) {
        return fromMapping;
      }

      return await this.findWorkspaceIdFromTenantMembersByUnipileColumn(
        accountId,
        'linkedinUnipileAccountId',
      );
    } catch (error) {
      console.error(
        'findWorkspaceIdByLinkedinUnipileAccountId: Failed to lookup workspace for account id',
        accountId,
        'Error:',
        error,
      );

      return null;
    }
  }

  async executeQueryAcrossWorkspaces<T>(
    queryCallback: (
      workspaceId: string,
      dataSourceSchema: string,
      transactionManager?: EntityManager,
    ) => Promise<T>,
    options: {
      stopOnFirstResult?: boolean;
      // Optional per-caller table gate. Only skip a workspace when the caller
      // declares the table it actually needs; never hardcode one here, since
      // this helper is shared by WhatsApp inbound, Google Sheets and
      // video-interview callers.
      requiredTable?: string;
      // Optional pre-filtered workspace list. Callers that can narrow the
      // candidate set cheaply (e.g. by phone number id) should pass it so we
      // do not scan every workspace on a hot webhook path.
      workspaceIds?: string[];
    } = { stopOnFirstResult: true },
  ): Promise<T[]> {
    const queryRunner = this.metadataDataSource.createQueryRunner();
    await queryRunner.connect();
    const results: T[] = [];
    const stopOnFirstResult = options.stopOnFirstResult ?? true;
    const requiredTable = options.requiredTable;

    try {
      await queryRunner.startTransaction();
      const transactionManager = queryRunner.manager;
      const workspaceIds =
        options.workspaceIds && options.workspaceIds.length > 0
          ? options.workspaceIds
          : await this.getWorkspaces();

      // Schema name is derived from workspaceId (getWorkspaceSchemaName) — do not
      // gate on core.dataSource rows; that table can be empty after ORM migrations
      // while tenant schemas still exist. Same reasoning as
      // findWorkspaceIdFromTenantMembersByUnipileColumn below.
      for (const workspaceId of workspaceIds) {
        const dataSourceSchema = this.getDataSourceSchema(workspaceId);

        if (requiredTable) {
          const tableExists = await this.checkIfTableExists(
            dataSourceSchema,
            requiredTable,
          );

          if (!tableExists) {
            continue;
          }
        }

        try {
          const result = await queryCallback(
            workspaceId,
            dataSourceSchema,
            transactionManager,
          );
          if (result) {
            results.push(result);
            if (stopOnFirstResult) {
              await queryRunner.commitTransaction();
              return results;
            }
          }
        } catch (error) {
          console.log('Going to throw an error');
          console.error(`Error processing workspace ${workspaceId}:`, error);
        }
      }

      await queryRunner.commitTransaction();
      return results;
    } catch (error) {
      console.error('Error executing query across workspaces:', error);
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
    } finally {
      try {
        if (!queryRunner.isReleased) {
          await queryRunner.release();
        }
      } catch (releaseError) {
        console.error('Error releasing query runner:', releaseError);
      }
    }

    return [];
  }

  // Helper function to check if table exists
  async checkIfTableExists(
    schema: string,
    tableName: string,
  ): Promise<boolean> {
    try {
      if (!schema || !tableName) {
        console.error('checkIfTableExists: Invalid parameters:', {
          schema,
          tableName,
        });
        return false;
      }

      const query = `
        SELECT EXISTS (
          SELECT FROM information_schema.tables
          WHERE table_schema = $1
          AND table_name = $2
        );
      `;

      const result = await this.metadataDataSource.query(query, [
        schema,
        tableName,
      ]);

      const exists = result[0]?.exists;
      return Boolean(exists);
    } catch (error) {
      console.error(
        `checkIfTableExists: Error checking if table ${tableName} exists in schema ${schema}:`,
        error,
      );
      return false;
    }
  }

  // The Video Interview app is optional and uninstalled by default; its
  // objects only exist while the app is installed.
  async isVideoInterviewInstalled(workspaceId: string): Promise<boolean> {
    return this.checkIfTableExists(
      this.getDataSourceSchema(workspaceId),
      '_videoInterviewTemplate',
    );
  }

  // Helper function to check if column exists in table
  async checkIfColumnExists(
    schema: string,
    tableName: string,
    columnName: string,
    options?: { silent?: boolean },
  ): Promise<boolean> {
    const silent = options?.silent === true;

    try {
      if (!silent) {
        console.log(
          `checkIfColumnExists: Checking if column ${columnName} exists in table ${tableName} in schema ${schema}`,
        );
      }

      if (!schema || !tableName || !columnName) {
        console.error('checkIfColumnExists: Invalid parameters:', {
          schema,
          tableName,
          columnName,
        });
        return false;
      }

      const query = `
        SELECT EXISTS (
          SELECT FROM information_schema.columns
          WHERE table_schema = $1
          AND table_name = $2
          AND column_name = $3
        );
      `;

      const result = await this.metadataDataSource.query(query, [
        schema,
        tableName,
        columnName,
      ]);

      const exists = result[0]?.exists;
      if (!silent) {
        console.log(
          `checkIfColumnExists: Column ${columnName} exists in table ${tableName} in schema ${schema}: ${exists}`,
        );
      }

      return Boolean(exists);
    } catch (error) {
      console.error(
        `checkIfColumnExists: Error checking if column ${columnName} exists in table ${tableName} in schema ${schema}:`,
        error,
      );
      return false;
    }
  }

  async executeRawQuery(
    query: string,
    params: unknown[] = [],
    workspaceId: string,
    _transactionManager?: EntityManager,
  ) {
    try {
      return await this.executeWorkspaceRawQuery(query, params, workspaceId);
    } catch (error) {
      console.error(
        `executeRawQuery: Error executing query for workspace ${workspaceId}:`,
        error,
      );
      throw new Error(
        `Failed to execute raw query for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async getWorkspaces(): Promise<string[]> {
    const workspaces = await this.workspaceRepository.find({
      select: ['id'],
    });
    const workspaceIds = workspaces.map((workspace) => workspace.id);

    return workspaceIds;
  }

  // Cheap pre-filter for inbound webhooks: narrow the candidate workspace set
  // with a single query instead of scanning every tenant schema.
  async findWorkspaceIdsByWhatsappIdentifiers({
    phoneNumberId,
    phoneNumber,
  }: {
    phoneNumberId?: string | null;
    phoneNumber?: string | null;
  }): Promise<string[]> {
    const needles = [phoneNumberId, phoneNumber]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value));

    if (needles.length === 0) {
      return [];
    }

    const queryParts: string[] = [];
    const params: string[] = [];

    needles.forEach((needle) => {
      params.push(`%${needle}%`);
      queryParts.push(
        `"facebook_whatsapp_phone_number_id" ILIKE $${params.length}`,
        `"whatsapp_web_phone_number" ILIKE $${params.length}`,
      );
    });

    // Workspaces on the shared instance Meta account leave the per-workspace
    // phone columns empty, so the identifier match above never finds them.
    // When the webhook's phone_number_id is the instance number, every
    // workspace that opted into the system account is a candidate.
    const systemPhoneNumberId =
      process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim();
    const normalizedPhoneNumberId = phoneNumberId?.trim();

    if (
      systemPhoneNumberId &&
      normalizedPhoneNumberId &&
      (systemPhoneNumberId === normalizedPhoneNumberId ||
        systemPhoneNumberId.includes(normalizedPhoneNumberId) ||
        normalizedPhoneNumberId.includes(systemPhoneNumberId))
    ) {
      queryParts.push(`"use_system_meta_account" IS TRUE`);
    }

    const rows = await this.metadataDataSource.query<Array<{ id: string }>>(
      // Deleted workspaces are skipped by upgrades, so their schemas are stale
      `SELECT "id" FROM core."workspace" WHERE "deletedAt" IS NULL AND (${queryParts.join(' OR ')})`,
      params,
    );

    return rows.map((row) => row.id);
  }

  async getWorkspaceById(workspaceId: string) {
    return this.workspaceRepository.findOne({ where: { id: workspaceId } });
  }

  async getApiKeys(workspaceId: string, _dataSourceSchema?: string) {
    try {
      return await this.apiKeyService.findActiveByWorkspaceId(workspaceId);
    } catch (error) {
      console.log(
        'Error in getApiKeys for workspace ID',
        workspaceId,
        'Error:',
        error,
      );

      return [];
    }
  }

  async getWorkspaceKeys(
    workspaceId: string,
  ): Promise<WorkspaceIntegrationKeys> {
    try {
      const workspace = await this.workspaceRepository.findOne({
        where: { id: workspaceId },
        select: {
          id: true,
          openaikey: true,
          twilioAccountSid: true,
          twilioAuthToken: true,
          linkedinUrl: true,
          whatsappKey: true,
          linkedinUnipileAccountId: true,
          whatsappUnipileAccountId: true,
          linkedinProfileId: true,
          anthropicKey: true,
          facebookWhatsappApiToken: true,
          facebookWhatsappPhoneNumberId: true,
          whatsappWebPhoneNumber: true,
          facebookWhatsappAppId: true,
          facebookWhatsappAssetId: true,
          useSystemMetaAccount: true,
          isChromeExtensionInstalled: true,
          chromeExtensionId: true,
          isOrgChartEnabled: true,
        },
      });

      if (!workspace) {
        return {};
      }

      const rawIsOrgChartEnabled = workspace.isOrgChartEnabled;
      const isOrgChartEnabledNormalized =
        rawIsOrgChartEnabled != null &&
        String(rawIsOrgChartEnabled).trim() !== ''
          ? String(rawIsOrgChartEnabled).trim()
          : isOrgChartEnabledEnv
            ? 'true'
            : 'false';

      return {
        openaikey: workspace.openaikey ?? undefined,
        twilio_account_sid: workspace.twilioAccountSid ?? undefined,
        twilio_auth_token: workspace.twilioAuthToken ?? undefined,
        linkedin_url: workspace.linkedinUrl ?? undefined,
        whatsapp_key: workspace.whatsappKey ?? undefined,
        linkedin_unipile_account_id:
          workspace.linkedinUnipileAccountId ?? undefined,
        whatsapp_unipile_account_id:
          workspace.whatsappUnipileAccountId ?? undefined,
        linkedin_profile_id: workspace.linkedinProfileId ?? undefined,
        anthropic_key: workspace.anthropicKey ?? undefined,
        facebook_whatsapp_api_token:
          workspace.facebookWhatsappApiToken ?? undefined,
        facebook_whatsapp_phone_number_id:
          workspace.facebookWhatsappPhoneNumberId ?? undefined,
        whatsapp_web_phone_number:
          workspace.whatsappWebPhoneNumber ?? undefined,
        facebook_whatsapp_app_id: workspace.facebookWhatsappAppId ?? undefined,
        facebook_whatsapp_asset_id:
          workspace.facebookWhatsappAssetId ?? undefined,
        use_system_meta_account: workspace.useSystemMetaAccount
          ? 'true'
          : 'false',
        is_chrome_extension_installed:
          workspace.isChromeExtensionInstalled ?? undefined,
        chrome_extension_id: workspace.chromeExtensionId ?? undefined,
        is_org_chart_enabled: isOrgChartEnabledNormalized,
      };
    } catch (error) {
      console.error(
        `Error fetching API keys for workspace ${workspaceId}:`,
        error,
      );
      throw new Error('Failed to fetch workspace API keys');
    }
  }

  async getSpecificWorkspaceKey(
    workspaceId: string,
    keyName: string,
  ): Promise<string | null> {
    try {
      const propertyName = WORKSPACE_KEY_PROPERTY_BY_NAME[keyName];

      if (!propertyName) {
        return null;
      }

      const workspace = await this.workspaceRepository.findOne({
        where: { id: workspaceId },
        select: { id: true, [propertyName]: true },
      });

      if (!workspace) {
        return null;
      }

      const value = workspace[propertyName];

      return typeof value === 'string'
        ? value
        : value == null
          ? null
          : String(value);
    } catch (error) {
      console.error(
        `Error fetching ${keyName} for workspace ${workspaceId}:`,
        error,
      );
      throw new Error(`Failed to fetch ${keyName}`);
    }
  }

  async checkWorkspaceKeyExists(
    workspaceId: string,
    keyName: string,
  ): Promise<boolean> {
    const value = await this.getSpecificWorkspaceKey(workspaceId, keyName);

    return value !== null && value !== undefined && value !== '';
  }

  // Meta WhatsApp credentials for a workspace. A workspace either brings its
  // own Meta app credentials or opts into the instance's shared Meta account,
  // in which case the FACEBOOK_WHATSAPP_* env vars are used. The flag is read
  // from the workspace row so a single toggle switches every sender. When the
  // flag is unavailable the instance credentials are used as a fallback.
  async getMetaWhatsappCredentials(workspaceId: string): Promise<{
    apiToken: string | null;
    phoneNumberId: string | null;
    appId: string | null;
    assetId: string | null;
    usesSystemAccount: boolean;
  }> {
    const workspace = await this.workspaceRepository.findOne({
      where: { id: workspaceId },
      select: {
        id: true,
        useSystemMetaAccount: true,
        facebookWhatsappApiToken: true,
        facebookWhatsappPhoneNumberId: true,
        facebookWhatsappAppId: true,
        facebookWhatsappAssetId: true,
      },
    });

    if (!workspace) {
      return {
        apiToken: null,
        phoneNumberId: null,
        appId: null,
        assetId: null,
        usesSystemAccount: false,
      };
    }

    const usesSystemAccount = resolveUseSystemMetaAccount(
      workspace.useSystemMetaAccount,
    );

    if (usesSystemAccount) {
      return {
        ...getSystemMetaWhatsappEnvCredentials(),
        usesSystemAccount: true,
      };
    }

    return {
      apiToken: workspace.facebookWhatsappApiToken?.trim() || null,
      phoneNumberId: workspace.facebookWhatsappPhoneNumberId?.trim() || null,
      appId: workspace.facebookWhatsappAppId?.trim() || null,
      assetId: workspace.facebookWhatsappAssetId?.trim() || null,
      usesSystemAccount: false,
    };
  }

  async updateWorkspaceKeys(
    workspaceId: string,
    keys: WorkspaceIntegrationKeys,
  ): Promise<boolean> {
    try {
      console.log('Going to try and update workspace api keys::', keys);

      const sanitizedKeys = Object.fromEntries(
        Object.entries(keys).filter(([key]) => key !== 'linkedin_cookie_auth'),
      );

      const updatePayload: Partial<WorkspaceEntity> = {};

      for (const [key, value] of Object.entries(sanitizedKeys)) {
        if (value === undefined) {
          continue;
        }

        const propertyName = WORKSPACE_KEY_PROPERTY_BY_NAME[key];

        if (!propertyName) {
          continue;
        }

        if (propertyName === 'useSystemMetaAccount') {
          (updatePayload as Record<string, boolean>)[propertyName] =
            value === 'true' || value === '1';

          continue;
        }

        (updatePayload as Record<string, string | null>)[propertyName] = value;
      }

      if (Object.keys(updatePayload).length === 0) {
        return true;
      }

      await this.workspaceRepository.update(workspaceId, updatePayload);

      return true;
    } catch (error) {
      console.error(
        `Error updating API keys for workspace ${workspaceId}:`,
        error,
      );
      throw new Error('Failed to update workspace API keys');
    }
  }

  async getUserIdFromWorkspaceId(workspaceId: string): Promise<string | null> {
    try {
      const userWorkspace = await this.userWorkspaceRepository.findOne({
        where: { workspaceId },
        select: { userId: true },
      });

      return userWorkspace?.userId ?? null;
    } catch (error) {
      console.error(
        `Error fetching userId for workspace ${workspaceId}:`,
        error,
      );
      return null;
    }
  }
}
