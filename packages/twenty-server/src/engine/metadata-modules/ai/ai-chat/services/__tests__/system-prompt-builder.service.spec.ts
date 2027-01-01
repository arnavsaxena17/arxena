import { ToolCategory } from 'twenty-shared/ai';

import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { SystemPromptBuilderService } from 'src/engine/metadata-modules/ai/ai-chat/services/system-prompt-builder.service';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';

describe('SystemPromptBuilderService', () => {
  const buildService = (overrides?: {
    toolRegistry?: { buildToolIndex: jest.Mock };
    skillService?: { findAllFlatSkills: jest.Mock };
  }) =>
    new SystemPromptBuilderService(
      (overrides?.toolRegistry ?? {}) as never,
      (overrides?.skillService ?? {}) as never,
      {} as never,
      {} as never,
      {} as never,
    );

  const crudCompany: ToolIndexEntry = {
    name: 'find_many_companies',
    label: 'Find companies',
    description: 'Find companies',
    category: ToolCategory.DATABASE_CRUD,
    executionRef: {} as never,
    objectName: 'companies',
    operation: 'find_many',
  };

  const arxenaSearch: ToolIndexEntry = {
    name: 'search_people_api',
    label: 'Search people',
    description: 'Search people',
    category: ToolCategory.ARXENA,
    executionRef: {} as never,
  };

  const codeInterpreter: ToolIndexEntry = {
    name: 'code_interpreter',
    label: 'Code interpreter',
    description: 'Run python',
    category: ToolCategory.ACTION,
    executionRef: {} as never,
  };

  describe('buildContextSection', () => {
    it('omits the timezone line when timezone is the "system" sentinel', () => {
      const service = buildService();

      const result = service.buildContextSection({
        userContext: {
          firstName: 'John',
          lastName: 'Doe',
          locale: 'en',
          timezone: 'system',
        },
      });

      expect(result).toContain('## Context');
      expect(result).not.toContain('Timezone:');
      expect(result).toContain('Current date:');
    });

    it('includes the timezone line for a valid IANA timezone', () => {
      const service = buildService();

      const result = service.buildContextSection({
        userContext: {
          firstName: 'John',
          lastName: 'Doe',
          locale: 'en',
          timezone: 'America/New_York',
        },
      });

      expect(result).toContain('Timezone: America/New_York');
      expect(result).toContain('Current date:');
    });

    it('puts workspace instructions, the user, and the browsing rule in one section', () => {
      const service = buildService();

      const result = service.buildContextSection({
        userContext: {
          firstName: 'John',
          lastName: 'Doe',
          locale: 'en',
          timezone: 'America/New_York',
        },
        workspaceInstructions: 'Always reply in French',
      });

      expect(result).toContain('## Context');
      expect(result).not.toContain('## User Context');
      expect(result).not.toContain('## Workspace Instructions');
      expect(result).toContain('Always reply in French');
      expect(result).toContain('User: John Doe');
      // The browsing-context tag is no longer injected into the context section
      expect(result).not.toContain('<browsing_context>');
      expect(result).not.toContain('LinkedIn (Unipile)');
    });
  });

  describe('formatLinkedinConnectionStatus', () => {
    it('lists available Unipile search types when connected', () => {
      const service = buildService();

      const result = service.formatLinkedinConnectionStatus({
        connected: true,
        accountId: 'acc-123',
        inferredSearchType: 'sales_navigator',
        salesNavigatorAvailable: true,
        recruiterAvailable: false,
      });

      expect(result).toContain('connected (account_id=acc-123)');
      expect(result).toContain('Preferred searchType: sales_navigator');
      expect(result).toContain(
        'Search types available: classic, sales_navigator',
      );
      expect(result).toContain('Recruiter: not available');
      expect(result).not.toContain('linkedin_unipile_get_own_profile');
    });

    it('reports no Unipile search types when disconnected', () => {
      const service = buildService();

      const result = service.formatLinkedinConnectionStatus({
        connected: false,
        accountId: null,
        inferredSearchType: null,
        salesNavigatorAvailable: false,
        recruiterAvailable: false,
      });

      expect(result).toContain('LinkedIn (Unipile): not connected');
      expect(result).toContain('Search types available: none via Unipile');
    });
  });

  describe('buildFullPrompt', () => {
    it('includes CORE plus chat-only UI and omits MCP transport rules', () => {
      const service = buildService();
      const prompt = service.buildFullPrompt([], [], ['search_help_center']);

      // CORE is the search-core stub; the routing lines live in the skills
      expect(prompt).toContain(CHAT_SYSTEM_PROMPTS.CORE);
      expect(prompt).toContain('## In-app Ask AI');
      expect(prompt).toContain('### Asking questions');
      expect(prompt).toContain('Record References');
      expect(prompt).not.toContain(CHAT_SYSTEM_PROMPTS.MCP_TRANSPORT);
    });

    it('points Arxena tools at skills instead of listing every tool', () => {
      const service = buildService();
      const prompt = service.buildFullPrompt(
        [crudCompany, arxenaSearch, codeInterpreter],
        [],
        ['search_help_center'],
      );

      expect(prompt).toContain('People and company search');
      expect(prompt).toContain('Names come from the loaded skill');
      expect(prompt).not.toContain('`search_people_api`');
      expect(prompt).not.toContain('prospecting');
    });

    it('inlines the computer skill and drops it from the catalog when the computer tool is preloaded', () => {
      const service = buildService();
      const skillCatalog = [
        {
          name: 'computer',
          label: 'Computer',
          description: 'Operate a desktop',
          content: '# Computer Skill\n\nReading extension storage',
        },
        {
          name: 'documents',
          label: 'Documents',
          description: 'Generate documents',
          content: '# Documents',
        },
      ] as never;

      const withComputer = service.buildFullPrompt([], skillCatalog, [
        'computer',
      ]);
      const withoutComputer = service.buildFullPrompt([], skillCatalog, []);

      expect(withComputer).toContain('## Skill already loaded: computer');
      expect(withComputer).toContain('Reading extension storage');
      expect(withComputer).not.toContain('- `computer`:');
      expect(withComputer).toContain('- `documents`:');
      expect(withoutComputer).not.toContain('## Skill already loaded');
      expect(withoutComputer).toContain('- `computer`:');
    });

    it('adds shared WhatsApp rules and the matching audience rules only on WhatsApp', () => {
      const service = buildService();

      const inAppPrompt = service.buildFullPrompt([], [], []);
      const whatsappPrompt = service.buildFullPrompt(
        [],
        [],
        [],
        undefined,
        undefined,
        undefined,
        'whatsapp',
      );

      expect(inAppPrompt).not.toContain('## WhatsApp channel');
      expect(inAppPrompt).not.toContain('## WhatsApp client channel');
      expect(whatsappPrompt).toContain('## WhatsApp channel rules');
      expect(whatsappPrompt).toContain('## WhatsApp recruiter channel');
      expect(whatsappPrompt).toContain('no capability menus');
      expect(whatsappPrompt).toContain('under 4,000 characters');
      expect(whatsappPrompt).toContain('There is no app page to open');
      // Record-reference markup is an in-app affordance; WhatsApp shows it raw
      expect(whatsappPrompt).toContain('record-reference markup');
      expect(inAppPrompt).not.toContain('There is no app page to open');
      // The channel section is additive: everything else is still there
      expect(whatsappPrompt).toContain(CHAT_SYSTEM_PROMPTS.CORE);

      const clientPrompt = service.buildFullPrompt(
        [],
        [],
        [],
        undefined,
        undefined,
        undefined,
        'whatsapp-client',
      );

      expect(clientPrompt).toContain('## WhatsApp channel rules');
      expect(clientPrompt).toContain('## WhatsApp client channel');
      expect(clientPrompt).not.toContain('## WhatsApp recruiter channel');
      // The client agent has none of the tools these sections describe
      expect(clientPrompt).not.toContain(CHAT_SYSTEM_PROMPTS.CORE);
      expect(clientPrompt).not.toContain('run_subagent');
      expect(clientPrompt).not.toContain('learn_tools');
    });
  });

  describe('buildMcpCompactToolCatalogSection', () => {
    it('omits excluded tools and uses CRUD grammar instead of schemas', () => {
      const service = buildService();
      const section = service.buildMcpCompactToolCatalogSection(
        [crudCompany, arxenaSearch, codeInterpreter],
        ['search_help_center', 'code_interpreter'],
        new Set(['code_interpreter']),
      );

      // Only the Arxena section is emitted; CRUD/action categories are dropped
      expect(section).toContain('People and company search');
      expect(section).toContain('Names come from the loaded skill');
      expect(section).not.toContain('Database Tools (CRUD operations)');
      expect(section).not.toContain('Action Tools');
      expect(section).not.toContain('`code_interpreter`');
      expect(section).not.toContain('inputSchema');
    });
  });

  describe('buildToolCatalogSection', () => {
    it('emits only the Arxena category and drops the rest', () => {
      const service = buildService();
      const externalTools = Array.from({ length: 16 }, (_, index) => ({
        name: `postman__tool_${index}`,
        label: `postman ${index}`,
        description: 'external tool',
        category: ToolCategory.EXTERNAL_MCP,
        executionRef: {} as never,
      }));

      const section = service.buildToolCatalogSection(
        [crudCompany, arxenaSearch, codeInterpreter, ...externalTools],
        ['search_help_center'],
      );

      expect(section).toContain('### Pre-loaded Tools');
      expect(section).toContain('### How to Use Tools');
      expect(section).toContain('People and company search');
      expect(section).not.toContain('Database Tools (CRUD operations)');
      expect(section).not.toContain('Action Tools');
      expect(section).not.toContain('Connected apps');
      expect(section).not.toContain('Workflow Tools');
      expect(section).not.toContain('Webhook Tools');
    });

    it('lists pre-loaded tools and points other tools at learn_tools', () => {
      const service = buildService();

      const section = service.buildToolCatalogSection(
        [crudCompany, arxenaSearch],
        ['search_help_center'],
      );

      expect(section).toContain('- `search_help_center` ✓');
      expect(section).toContain('learn_tools({toolNames: ["tool_name"]})');
      expect(section).toContain('execute_tool({toolName: "tool_name"');
      // The Arxena section names the skill, never the individual tool
      expect(section).not.toContain('`search_people_api`');
    });
  });

  describe('buildMcpInstructions', () => {
    it('includes CORE, MCP transport, skills, and omits chat-only UI', async () => {
      const service = buildService({
        toolRegistry: {
          buildToolIndex: jest
            .fn()
            .mockResolvedValue([crudCompany, arxenaSearch, codeInterpreter]),
        },
        skillService: {
          findAllFlatSkills: jest.fn().mockResolvedValue([
            {
              name: 'search',
              label: 'Search',
              description: 'Source companies and people',
            },
            {
              name: 'setup',
              label: 'Setup',
              description: 'Campaign setup',
            },
          ]),
        },
      });

      const instructions = await service.buildMcpInstructions({
        workspaceId: 'workspace-1',
        roleId: 'role-1',
        excludeTools: new Set(['code_interpreter', 'http_request']),
      });

      expect(instructions).toContain(CHAT_SYSTEM_PROMPTS.CORE);
      expect(instructions).toContain('load_skills');
      expect(instructions).toContain('setup');
      expect(instructions).toContain('People and company search');
      expect(instructions).not.toContain('Category `ARXENA`');
      expect(instructions).toContain('Anti-bloat');
      expect(instructions).toContain('not in-app Ask AI');
      expect(instructions).not.toContain('### Asking questions');
      expect(instructions).not.toContain('## In-app Ask AI');
      expect(instructions).not.toContain('[[record:');
      expect(instructions).not.toContain('<browsing_context>');
    });

    it('leaves subagent-only skills out of the skill catalog', async () => {
      const service = buildService({
        toolRegistry: {
          buildToolIndex: jest.fn().mockResolvedValue([]),
        },
        skillService: {
          findAllFlatSkills: jest.fn().mockResolvedValue([
            {
              name: 'sourcing',
              label: 'Sourcing',
              description: 'Source companies and people',
            },
            {
              name: 'setup',
              label: 'Setup',
              description: 'Campaign setup',
            },
          ]),
        },
      });

      const instructions = await service.buildMcpInstructions({
        workspaceId: 'workspace-1',
        roleId: 'role-1',
      });

      expect(instructions).toContain('- `setup`: Campaign setup');
      expect(instructions).not.toContain('- `sourcing`: Source companies and people');
    });
  });
});
