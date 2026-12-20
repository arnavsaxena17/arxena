import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import {
  assertUnreachable,
  getValidTimeZoneOrUndefined,
} from 'twenty-shared/utils';

import { LinkedinUnipileRequestService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile-request.service';
import { COMMON_PRELOAD_TOOLS } from 'src/engine/core-modules/tool-provider/constants/common-preload-tools.const';
import { ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import {
  EXECUTE_TOOL_TOOL_NAME,
  LEARN_TOOLS_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
} from 'src/engine/core-modules/tool-provider/tools';
import { GET_TOOL_CATALOG_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/get-tool-catalog.tool';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import {
  AgentActorContextService,
  type UserContext,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/services/agent-actor-context.service';
import { introLead } from 'src/engine/metadata-modules/ai/ai-chat/constants/campaign-find-rules.const';
import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { type FlatSkill } from 'src/engine/metadata-modules/flat-skill/types/flat-skill.type';
import { SkillService } from 'src/engine/metadata-modules/skill/skill.service';
import { selectSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/select-skill-sections.util';
import {
  isSubagentOnlySkill,
  resolveSkillSections,
} from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';
import { ToolCategory } from 'twenty-shared/ai';

// A skill whose tool is preloaded is inlined too: a model that holds the tool
// but not its skill improvises (it guessed the extension bridge's reply shape
// for seven steps before loading `computer`).
const SKILLS_PRELOADED_WITH_TOOL: Readonly<Record<string, string>> = {
  computer: 'computer',
};

export const getPreloadedSkillNames = (preloadedTools: string[]): string[] =>
  Object.entries(SKILLS_PRELOADED_WITH_TOOL)
    .filter(([toolName]) => preloadedTools.includes(toolName))
    .map(([, skillName]) => skillName);

export type SystemPromptSection = {
  title: string;
  content: string;
  estimatedTokenCount: number;
};

export type SystemPromptPreview = {
  sections: SystemPromptSection[];
  estimatedTokenCount: number;
};

export type LinkedinConnectedAccountsContext = {
  connected: boolean;
  accountId: string | null;
  inferredSearchType: 'classic' | 'sales_navigator' | 'recruiter' | null;
  salesNavigatorAvailable: boolean;
  recruiterAvailable: boolean;
};

// ~4 characters per token for mixed English/code content
const estimateTokenCount = (text: string): number => Math.ceil(text.length / 4);

const groupToolsByCategory = (
  tools: ToolIndexEntry[],
): Map<ToolCategory, ToolIndexEntry[]> =>
  tools.reduce<Map<ToolCategory, ToolIndexEntry[]>>((accumulator, tool) => {
    const categoryTools = accumulator.get(tool.category) ?? [];

    categoryTools.push(tool);
    accumulator.set(tool.category, categoryTools);

    return accumulator;
  }, new Map<ToolCategory, ToolIndexEntry[]>());

@Injectable()
export class SystemPromptBuilderService {
  private readonly logger = new Logger(SystemPromptBuilderService.name);

  constructor(
    private readonly toolRegistry: ToolRegistryService,
    private readonly skillService: SkillService,
    private readonly agentActorContextService: AgentActorContextService,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly linkedinUnipileRequestService: LinkedinUnipileRequestService,
  ) {}

  async buildPreview(
    workspaceId: string,
    userWorkspaceId: string,
    workspaceInstructions?: string,
  ): Promise<SystemPromptPreview> {
    const { roleId, userId, userContext } =
      await this.agentActorContextService.buildUserAndAgentActorContext(
        userWorkspaceId,
        workspaceId,
      );

    const toolCatalog = await this.toolRegistry.buildToolIndex(
      workspaceId,
      roleId,
      { userId, userWorkspaceId },
    );

    const skillCatalog = await this.skillService.findAllFlatSkills(workspaceId);

    // this.logger.log(
    //   `[SYSTEM_PROMPT_BUILDER] toolCatalog\n${JSON.stringify(toolCatalog)}`,
    // );

    // this.logger.log(
    //   `[SYSTEM_PROMPT_BUILDER] skillCatalog\n${JSON.stringify(skillCatalog)}`,
    // );

    const sections: SystemPromptSection[] = [];

    const baseContent = [
      CHAT_SYSTEM_PROMPTS.CORE,
      CHAT_SYSTEM_PROMPTS.CHAT_UI,
    ].join('\n');

    sections.push({
      title: 'Base Instructions',
      content: baseContent,
      estimatedTokenCount: estimateTokenCount(baseContent),
    });

    const responseFormatContent = CHAT_SYSTEM_PROMPTS.RESPONSE_FORMAT;

    sections.push({
      title: 'Response Format',
      content: responseFormatContent,
      estimatedTokenCount: estimateTokenCount(responseFormatContent),
    });

    const contextSection = this.buildContextSection({
      userContext,
      workspaceInstructions,
    });

    sections.push({
      title: 'Context',
      content: contextSection,
      estimatedTokenCount: estimateTokenCount(contextSection),
    });

    const toolSection = this.buildToolCatalogSection(
      toolCatalog,
      COMMON_PRELOAD_TOOLS,
    );

    sections.push({
      title: 'Tool Catalog',
      content: toolSection,
      estimatedTokenCount: estimateTokenCount(toolSection),
    });

    const skillSection = this.buildSkillCatalogSection(skillCatalog);

    if (skillSection) {
      sections.push({
        title: 'Skill Catalog',
        content: skillSection,
        estimatedTokenCount: estimateTokenCount(skillSection),
      });
    }

    const totalTokens = sections.reduce(
      (sum, section) => sum + section.estimatedTokenCount,
      0,
    );

    return {
      sections,
      estimatedTokenCount: totalTokens,
    };
  }

  buildFullPrompt(
    toolCatalog: ToolIndexEntry[],
    skillCatalog: FlatSkill[],
    preloadedTools: string[],
    storedFiles?: Array<{
      filename: string;
      fileId: string;
    }>,
    workspaceInstructions?: string,
    userContext?: UserContext,
    channel?: 'whatsapp' | 'whatsapp-client',
  ): string {
    const parts: string[] = [
      CHAT_SYSTEM_PROMPTS.CORE,
      CHAT_SYSTEM_PROMPTS.CHAT_UI,
      CHAT_SYSTEM_PROMPTS.RESPONSE_FORMAT,
    ];

    // WhatsApp rules go last so channel and audience guidance overrides the
    // shared formatting rules. The in-app prompt remains unchanged.
    if (channel === 'whatsapp') {
      parts.push(
        CHAT_SYSTEM_PROMPTS.WHATSAPP_COMMON,
        CHAT_SYSTEM_PROMPTS.WHATSAPP,
      );
    } else if (channel === 'whatsapp-client') {
      parts.push(
        CHAT_SYSTEM_PROMPTS.WHATSAPP_COMMON,
        CHAT_SYSTEM_PROMPTS.WHATSAPP_CLIENT,
      );
    }
    const contextSection = this.buildContextSection({
      userContext,
      workspaceInstructions,
    });
    this.logger.log(
      `[SYSTEM_PROMPT_BUILDER] contextSection\n${contextSection}`,
    );

    if (contextSection) {
      parts.push(contextSection);
    }

    const toolCatalogSection = this.buildToolCatalogSection(
      toolCatalog,
      preloadedTools,
    );
    this.logger.log(
      `[SYSTEM_PROMPT_BUILDER] toolCatalogSection\n${toolCatalogSection}`,
    );

    const preloadedSkillNames = getPreloadedSkillNames(preloadedTools);
    const skillCatalogSection = this.buildSkillCatalogSection(
      skillCatalog,
      preloadedSkillNames,
    );
    this.logger.log(
      `[SYSTEM_PROMPT_BUILDER] skillCatalogSection\n${skillCatalogSection}`,
    );

    parts.push(toolCatalogSection);
    parts.push(skillCatalogSection);

    const preloadedSkillsSection = this.buildPreloadedSkillsSection(
      skillCatalog,
      preloadedSkillNames,
    );

    if (preloadedSkillsSection) {
      parts.push(preloadedSkillsSection);
    }

    if (storedFiles && storedFiles.length > 0) {
      const uploadedFilesSection = this.buildUploadedFilesSection(storedFiles);
      this.logger.log(
        `[SYSTEM_PROMPT_BUILDER] uploadedFilesSection\n${uploadedFilesSection}`,
      );
      parts.push(uploadedFilesSection);
    }

    const fullPrompt = parts.join('\n');
    this.logger.log(`[SYSTEM_PROMPT_BUILDER] fullPrompt\n${fullPrompt}`);

    return fullPrompt;
  }

  async buildMcpInstructions({
    workspaceId,
    roleId,
    userId,
    userWorkspaceId,
    userContext,
    excludeTools,
    preloadedTools = COMMON_PRELOAD_TOOLS,
  }: {
    workspaceId: string;
    roleId: string;
    userId?: string;
    userWorkspaceId?: string;
    userContext?: UserContext;
    excludeTools?: Set<string>;
    preloadedTools?: string[];
  }): Promise<string> {
    const toolCatalog = await this.toolRegistry.buildToolIndex(
      workspaceId,
      roleId,
      { userId, userWorkspaceId },
    );

    const skillCatalog = await this.skillService.findAllFlatSkills(workspaceId);
    this.logger.log(
      `[SYSTEM_PROMPT_BUILDER] skillCatalog\n${JSON.stringify(skillCatalog)}`,
    );
    const parts: string[] = [
      CHAT_SYSTEM_PROMPTS.CORE,
      CHAT_SYSTEM_PROMPTS.MCP_TRANSPORT,
    ];

    const contextSection = this.buildContextSection({ userContext });

    if (contextSection) {
      parts.push(contextSection);
    }

    parts.push(
      this.buildMcpCompactToolCatalogSection(
        toolCatalog,
        preloadedTools,
        excludeTools,
      ),
    );
    parts.push(this.buildSkillCatalogSection(skillCatalog));

    return parts.join('\n');
  }

  async resolveLinkedinConnectedAccountsContext(
    workspaceId: string,
    workspaceMemberId: string,
  ): Promise<LinkedinConnectedAccountsContext> {
    const disconnected: LinkedinConnectedAccountsContext = {
      connected: false,
      accountId: null,
      inferredSearchType: null,
      salesNavigatorAvailable: false,
      recruiterAvailable: false,
    };

    try {
      const accountId =
        await this.workspaceQueryService.getWorkspaceMemberLinkedinUnipileAccountId(
          workspaceId,
          workspaceMemberId,
        );

      if (!accountId) {
        return disconnected;
      }

      const account =
        await this.linkedinUnipileRequestService.fetchAccountByIdIfExists(
          accountId,
        );

      if (!account) {
        return {
          ...disconnected,
          accountId,
        };
      }

      const capabilities =
        await this.linkedinUnipileRequestService.inferLinkedinSearchTypeForAccount(
          accountId,
        );

      return {
        connected: true,
        accountId,
        inferredSearchType: capabilities?.inferredSearchType ?? 'classic',
        salesNavigatorAvailable: capabilities?.salesNavigatorAvailable ?? false,
        recruiterAvailable: capabilities?.recruiterAvailable ?? false,
      };
    } catch (error) {
      this.logger.warn(
        `Failed to resolve LinkedIn connected accounts for workspaceMemberId=${workspaceMemberId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return disconnected;
    }
  }

  buildContextSection({
    userContext,
    workspaceInstructions,
  }: {
    userContext?: UserContext;
    workspaceInstructions?: string;
  }): string {
    const blocks: string[] = [];

    if (workspaceInstructions) {
      blocks.push(
        `The following are custom instructions provided by the workspace administrator:\n${workspaceInstructions}`,
      );
    }

    if (userContext) {
      const userLines = [
        `User: ${userContext.firstName} ${userContext.lastName}`.trim(),
        `Locale: ${userContext.locale}`,
      ];
      const resolvedTimeZone = getValidTimeZoneOrUndefined(
        userContext.timezone,
      );

      if (resolvedTimeZone) {
        userLines.push(`Timezone: ${resolvedTimeZone}`);
      }

      userLines.push(
        `Current date: ${this.formatCurrentDate(userContext.timezone)}`,
      );
      blocks.push(userLines.join('\n'));
    }

    if (blocks.length === 0) {
      return '';
    }

    return `
    ## Context

    ${blocks.join('\n\n')}`;
  }

  formatLinkedinConnectionStatus(
    connectedAccountsContext: LinkedinConnectedAccountsContext,
  ): string {
    const availableSearchTypes = ['classic'];

    if (connectedAccountsContext.salesNavigatorAvailable) {
      availableSearchTypes.push('sales_navigator');
    }

    if (connectedAccountsContext.recruiterAvailable) {
      availableSearchTypes.push('recruiter');
    }

    const lines = connectedAccountsContext.connected
      ? [
          `- LinkedIn (Unipile): connected (account_id=${connectedAccountsContext.accountId})`,
          `- Preferred searchType: ${connectedAccountsContext.inferredSearchType ?? 'classic'}`,
          `- Search types available: ${availableSearchTypes.join(', ')}`,
          `- Sales Navigator: ${connectedAccountsContext.salesNavigatorAvailable ? 'available' : 'not available'}`,
          `- Recruiter: ${connectedAccountsContext.recruiterAvailable ? 'available' : 'not available'}`,
        ]
      : [
          `- LinkedIn (Unipile): not connected${
            connectedAccountsContext.accountId
              ? ` (stale account_id=${connectedAccountsContext.accountId})`
              : ''
          }`,
          `- Search types available: none via Unipile`,
        ];

    return [
      'LinkedIn for this user. Use only these searchType values; omit searchType to use the preferred one.',
      ...lines,
    ].join('\n');
  }

  private formatCurrentDate(timezone: string | null): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: getValidTimeZoneOrUndefined(timezone),
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date());
  }

  buildUploadedFilesSection(
    storedFiles: Array<{ filename: string; fileId: string }>,
  ): string {
    const fileList = storedFiles.map((f) => `- ${f.filename}`).join('\n');

    const filesJson = JSON.stringify(
      storedFiles.map((f) => ({ filename: f.filename, fileId: f.fileId })),
    );

    return `
    ## Uploaded Files

    The user has uploaded the following files:
    ${fileList}

    **IMPORTANT**: Use the \`code_interpreter\` tool to analyze these files.
    When calling code_interpreter, include the files parameter with these values (use fileId to reference uploaded files):
    \`\`\`json
    ${filesJson}
    \`\`\`

    In your Python code, access files at \`/home/user/{filename}\`.`;
  }

  buildPreloadedSkillsSection(
    skillCatalog: FlatSkill[],
    preloadedSkillNames: string[],
  ): string {
    const sections = skillCatalog
      .filter(
        (skill) =>
          preloadedSkillNames.includes(skill.name) &&
          isNonEmptyString(skill.content),
      )
      .map(
        (skill) =>
          `## Skill already loaded: ${skill.name}\n\n${
            selectSkillSections(skill.content, resolveSkillSections(skill.name))
              .content
          }`,
      );

    return sections.join('\n\n');
  }

  buildSkillCatalogSection(
    skillCatalog: FlatSkill[],
    preloadedSkillNames: string[] = [],
  ): string {
    // Sourcing skills belong to the sourcing subagent; the main agent
    // delegates instead of loading them. Preloaded skills are already in the
    // prompt, so listing them again would invite a redundant load_skills call.
    const loadableSkills = skillCatalog.filter(
      (skill) =>
        !isSubagentOnlySkill(skill.name) &&
        !preloadedSkillNames.includes(skill.name),
    );

    if (loadableSkills.length === 0) {
      return '';
    }

    const skillsList = loadableSkills
      .map(
        (skill) => `- \`${skill.name}\`: ${skill.description ?? skill.label}`,
      )
      .join('\n');

    return `
    ## Available Skills

    Skills provide detailed expertise for specialized tasks. Load a skill before attempting complex operations.
    To load a skill, call \`${LOAD_SKILL_TOOL_NAME}\` with the skill name(s).

    ${skillsList}`;
  }

  buildMcpCompactToolCatalogSection(
    toolCatalog: ToolIndexEntry[],
    preloadedTools: string[],
    excludeTools?: Set<string>,
  ): string {
    return this.buildToolCatalogSection(toolCatalog, preloadedTools, {
      excludeTools,
      intro: 'mcp',
    });
  }

  buildToolCatalogSection(
    toolCatalog: ToolIndexEntry[],
    preloadedTools: string[],
    options?: {
      excludeTools?: Set<string>;
      intro?: 'chat' | 'mcp';
    },
  ): string {
    const excludeTools = options?.excludeTools;
    const intro = options?.intro ?? 'chat';

    const visibleTools = excludeTools
      ? toolCatalog.filter((entry) => !excludeTools.has(entry.name))
      : toolCatalog;

    const visiblePreloadedTools = excludeTools
      ? preloadedTools.filter((name) => !excludeTools.has(name))
      : preloadedTools;

    const toolsByCategory = groupToolsByCategory(visibleTools);
    const availableToolsSection = this.buildAvailableToolsSection(
      visiblePreloadedTools,
      intro,
    );

    const arxenaCatalogSection = this.buildArxenaCatalogSection(
      toolsByCategory.get(ToolCategory.ARXENA) ?? [],
    );

    const toolUsageFooter = this.buildToolUsageFooter();

    const sections = [
      availableToolsSection,
      arxenaCatalogSection,
      toolUsageFooter,
    ];
    const filteredSections = sections.filter(isNonEmptyString).join('\n');

    this.logger.log(
      `[SYSTEM_PROMPT_BUILDER] final prompt\n${filteredSections}`,
    );

    return filteredSections;
  }

  private buildAvailableToolsSection(
    preloadedTools: string[],
    intro: 'chat' | 'mcp',
  ): string {
    const preloadedList =
      preloadedTools.length > 0
        ? preloadedTools.map((toolName) => `- \`${toolName}\` ✓`).join('\n')
        : '(none)';
    const catalogHeading =
      intro === 'chat' ? '\n\n      ### Tool Catalog by Category' : '';

    return `
## Available Tools

${introLead}

      ### Pre-loaded Tools (ready to use now)
      ${preloadedList}${catalogHeading}`;
  }

  private buildToolUsageFooter(): string {
    return `
      ### How to Use Tools
      1. **Pre-loaded tools** (marked with ✓): Use directly
      2. **Other tools**: First call \`${LEARN_TOOLS_TOOL_NAME}({toolNames: ["tool_name"]})\` to learn the schema, then call \`${EXECUTE_TOOL_TOOL_NAME}({toolName: "tool_name", arguments: {...}})\` to run it`;
  }

  private buildArxenaCatalogSection(tools: ToolIndexEntry[]): string {
    if (tools.length === 0) {
      return '';
    }

    return `
      #### ${this.getCategoryLabel(ToolCategory.ARXENA)} (${tools.length} tools)
      Names come from the loaded skill. If the skill does not name the tool, search with \`${GET_TOOL_CATALOG_TOOL_NAME}({query: "..."})\`.`;
  }

  private getCategoryLabel(category: ToolCategory): string {
    switch (category) {
      case ToolCategory.DATABASE_CRUD:
        return 'Database Tools (CRUD operations)';
      case ToolCategory.ACTION:
        return 'Action Tools (HTTP, Email, etc.)';
      case ToolCategory.WORKFLOW:
        return 'Workflow Tools (create/manage workflows)';
      case ToolCategory.METADATA:
        return 'Metadata Tools (schema management)';
      case ToolCategory.VIEW:
        return 'View Tools (manage views, fields, filters, and sorts)';
      case ToolCategory.DASHBOARD:
        return 'Dashboard Tools (create/manage dashboards)';
      case ToolCategory.LOGIC_FUNCTION:
        return 'Logic Functions (custom / native workflow actions)';
      case ToolCategory.NAVIGATION_MENU_ITEM:
        return 'Navigation Menu Item Tools (sidebar entries, folders, and user favorites)';
      case ToolCategory.WEBHOOK:
        return 'Webhook Tools (outgoing webhooks)';
      case ToolCategory.ARXENA:
        return 'People and company search';
      case ToolCategory.EXTERNAL_MCP:
        return 'Connected apps (workspace MCP servers)';
      case ToolCategory.RECRUITER:
        return 'Recruiter agent (project focus, candidate chats, scheduled follow-ups)';
      case ToolCategory.CLIENT:
        return 'Client agent (project progress, shared shortlists, client feedback)';
      default:
        return assertUnreachable(category);
    }
  }
}
