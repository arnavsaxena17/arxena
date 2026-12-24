import {
  ARXENA_INTERNAL_TOOL_NAMES,
  ARXENA_TOOL_CATALOG,
} from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-catalog.const';
import { Injectable, Logger, Optional } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { ToolCategory } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';

import { applyDefaultProjectId } from 'src/engine/core-modules/arxena-tools/utils/apply-default-project-id.util';
import {
  getDisabledSearchToolNames,
  isSearchToolEnabled,
  resolveSearchToolsConfig,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config.util';
import { isLibrarySearchToolName } from 'src/engine/core-modules/arxena-tools/library/schemas';
import { SearchToolAvailabilityService } from 'src/engine/core-modules/arxena-tools/services/search-tool-availability.service';
import { buildLibrarySearchDefinition } from 'src/engine/core-modules/arxena-tools/utils/library-search-definition.util';
import { ArxenaInProcessRestTransportService } from 'src/engine/core-modules/arxena-tools/services/arxena-in-process-rest-transport.service';
import { ArxenaMcpBridgeService } from 'src/engine/core-modules/arxena-tools/services/arxena-mcp-bridge.service';

import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SOURCING_PAID_SOURCE_KEYS } from 'src/engine/core-modules/sourcing/constants/sourcing-paid-source-keys.const';
import { runSearchTool } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { sourceKeyOfTool } from 'src/engine/core-modules/tool-provider/utils/sourcing-source-guard.util';
import { ApiKeyService } from 'src/engine/core-modules/api-key/services/api-key.service';
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { type ApiKeyWorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { type GenerateDescriptorOptions } from 'src/engine/core-modules/tool-provider/interfaces/generate-descriptor-options.type';
import { type ToolProvider } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolDescriptor } from 'src/engine/core-modules/tool-provider/types/tool-descriptor.type';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';

// Token minting only needs identity fields, so top-level MCP tools (search/fetch)
// can call executeStaticTool without a full tool-provider context.
export type ArxenaToolExecutionContext = Pick<
  ToolProviderContext,
  | 'workspaceId'
  | 'authContext'
  | 'userId'
  | 'userWorkspaceId'
  | 'actorContext'
  | 'projectId'
  | 'threadId'
>;

const extractTextFromMcpResult = (result: unknown): string => {
  if (!isDefined(result) || typeof result !== 'object') {
    return JSON.stringify(result ?? null);
  }

  const content = (
    result as { content?: Array<{ type?: string; text?: string }> }
  ).content;

  if (Array.isArray(content)) {
    const textParts = content
      .filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text as string);

    if (textParts.length > 0) {
      return textParts.join('\n');
    }
  }

  return JSON.stringify(result);
};

@Injectable()
export class ArxenaToolProvider implements ToolProvider {
  readonly category = ToolCategory.ARXENA;
  private readonly logger = new Logger(ArxenaToolProvider.name);

  constructor(
    private readonly arxenaMcpBridgeService: ArxenaMcpBridgeService,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly accessTokenService: AccessTokenService,
    private readonly apiKeyService: ApiKeyService,
    private readonly sourcingService: SourcingService,
    private readonly arxenaInProcessRestTransportService: ArxenaInProcessRestTransportService,
    private readonly searchToolAvailabilityService: SearchToolAvailabilityService,
    @Optional()
    private readonly sourcingBudgetService?: SourcingBudgetService,
  ) {}

  async isAvailable(_context: ToolProviderContext): Promise<boolean> {
    try {
      return this.twentyConfigService.get('IS_ARXENA_TOOLS_ENABLED') !== false;
    } catch {
      return true;
    }
  }

  private async resolveApiToken(
    context: ArxenaToolExecutionContext,
  ): Promise<string | null> {
    const authContext = context.authContext;

    if (authContext?.type === 'apiKey') {
      const apiKeyContext = authContext as ApiKeyWorkspaceAuthContext;

      // The flat API key never carries the raw secret, so re-sign a token for the same key id
      const apiKeyToken = await this.apiKeyService.generateApiKeyToken(
        context.workspaceId,
        apiKeyContext.apiKey.id,
      );

      if (isDefined(apiKeyToken?.token)) {
        return apiKeyToken.token;
      }
    }

    if (isDefined(context.userId)) {
      const { token } = await this.accessTokenService.generateAccessToken({
        userId: context.userId,
        workspaceId: context.workspaceId,
        authProvider: AuthProviderEnum.Password,
      });

      return token;
    }

    return null;
  }

  async generateDescriptors(
    context: ToolProviderContext,
    options?: GenerateDescriptorOptions,
  ): Promise<(ToolIndexEntry | ToolDescriptor)[]> {
    const includeSchemas = options?.includeSchemas ?? true;
    const searchToolsConfig = resolveSearchToolsConfig(
      this.twentyConfigService,
    );
    const disabledSearchToolNames = new Set(
      getDisabledSearchToolNames(searchToolsConfig),
    );
    const unavailableSearchToolNames =
      await this.searchToolAvailabilityService.listUnavailable(context);
    const catalogEntries = ARXENA_TOOL_CATALOG.filter(
      (entry) =>
        !ARXENA_INTERNAL_TOOL_NAMES.has(entry.name) &&
        !disabledSearchToolNames.has(entry.name) &&
        !unavailableSearchToolNames.has(entry.name),
    );

    let schemaByName = new Map<string, object>();

    if (includeSchemas) {
      const apiToken = await this.resolveApiToken(context);

      if (isDefined(apiToken)) {
        try {
          const mcpTools =
            await this.arxenaMcpBridgeService.listTools(apiToken);

          schemaByName = new Map(
            mcpTools
              .filter((tool) => isDefined(tool.inputSchema))
              .map((tool) => [tool.name, tool.inputSchema as object]),
          );
        } catch (error) {
          this.logger.warn(
            `Failed to load Arxena MCP schemas: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }

    return catalogEntries.map((entry) => {
      const base: ToolIndexEntry = {
        name: entry.name,
        label: entry.label,
        description: entry.description,
        category: ToolCategory.ARXENA,
        executionRef: { kind: 'static', toolId: entry.name },
      };

      if (!includeSchemas) {
        return base;
      }

      return {
        ...base,
        inputSchema: schemaByName.get(entry.name) ?? {
          type: 'object',
          properties: {},
        },
      } satisfies ToolDescriptor;
    });
  }

  async executeStaticTool(
    toolName: string,
    requestedArgs: Record<string, unknown>,
    context: ArxenaToolExecutionContext,
  ): Promise<ToolOutput> {
    const args = applyDefaultProjectId(
      toolName,
      requestedArgs,
      context.projectId,
    );
    const searchToolsConfig = resolveSearchToolsConfig(
      this.twentyConfigService,
    );

    if (!isSearchToolEnabled(toolName, searchToolsConfig)) {
      return {
        success: false,
        message: `Tool "${toolName}" is not available`,
        error: `Tool "${toolName}" is disabled by server configuration`,
      };
    }

    const apiToken = await this.resolveApiToken(context);

    if (!isDefined(apiToken)) {
      return {
        success: false,
        message: 'Missing API token for Arxena tool execution',
        error: 'UNAUTHORIZED',
      };
    }

    // Pages, dedupes, judges and budgets itself
    if (isLibrarySearchToolName(toolName)) {
      return runSearchTool({
        definition: buildLibrarySearchDefinition(toolName, (name, pageArgs) =>
          this.callArxenaHandler(apiToken, name, pageArgs, context),
        ),
        parameters: args,
        context: {
          workspaceId: context.workspaceId,
          projectId: context.projectId,
          threadId: context.threadId,
          userId: context.userId,
          workspaceMemberId:
            context.actorContext?.workspaceMemberId ?? undefined,
        },
        sourcingService: this.sourcingService,
      });
    }

    const sourceKey = sourceKeyOfTool(toolName);

    if (
      sourceKey !== undefined &&
      SOURCING_PAID_SOURCE_KEYS.has(sourceKey) &&
      isNonEmptyString(context.projectId)
    ) {
      const budget = await this.sourcingBudgetService?.check({
        workspaceId: context.workspaceId,
        projectId: context.projectId,
        // No per-call estimate is available here; this refuses once the run
        // cap is spent, before another paid call goes out
        estimatedUsd: 0,
        tool: toolName,
      });

      if (isDefined(budget) && !budget.allowed) {
        return {
          success: false,
          message: `Arxena tool ${toolName} refused by the run budget`,
          error: budget.message,
        };
      }
    }

    try {
      const { parsed, text, isError } = await this.callArxenaHandler(
        apiToken,
        toolName,
        args,
        context,
      );

      if (!isError) {
        const listed = await this.sourcingService.recordSearchResults(
          toolName,
          args,
          parsed,
          context,
        );

        if (isDefined(listed)) {
          return {
            success: true,
            message: `Arxena tool ${toolName} completed`,
            result: listed,
          };
        }
      }

      return {
        success: !isError,
        message: isError
          ? `Arxena tool ${toolName} failed`
          : `Arxena tool ${toolName} completed`,
        result: parsed,
        error: isError ? text : undefined,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`Arxena tool ${toolName} failed: ${message}`);

      return {
        success: false,
        message: `Arxena tool ${toolName} failed`,
        error: message,
      };
    }
  }

  // Runs one Arxena handler and parses its text result. No tab routing, no
  // budget: callers that record search results do that themselves.
  async callArxenaHandler(
    apiToken: string,
    toolName: string,
    args: Record<string, unknown>,
    context: ArxenaToolExecutionContext,
  ): Promise<{ parsed: object; text: string; isError: boolean }> {
    // Handlers expect a workspace member id; a userWorkspaceId is a different id
    const result = await this.arxenaMcpBridgeService.callTool(
      apiToken,
      context.actorContext?.workspaceMemberId ?? undefined,
      toolName,
      args,
      this.arxenaInProcessRestTransportService.forContext({
        workspaceId: context.workspaceId,
        userId: context.userId,
        userWorkspaceId: context.userWorkspaceId,
        workspaceMemberId: context.actorContext?.workspaceMemberId ?? undefined,
        projectId: context.projectId,
        threadId: context.threadId,
      }),
    );
    const text = extractTextFromMcpResult(result);
    let parsed: object = { raw: text };

    try {
      parsed = JSON.parse(text) as object;
    } catch {
      parsed = { raw: text };
    }

    const isError =
      typeof result === 'object' &&
      isDefined(result) &&
      (result as { isError?: boolean }).isError === true;

    return { parsed, text, isError };
  }
}
