import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';

describe('CHAT_SYSTEM_PROMPTS.CORE', () => {
  // CORE is the search-core stub: skill routing moved to the Skill Catalog
  // section, and the routing lines are generated and tested in
  // skill-library.spec.ts. CORE must stay short so it does not restate them.
  it('should stay a short stub and not restate skill routing', () => {
    const core = CHAT_SYSTEM_PROMPTS.CORE;

    expect(core).toContain('You are a helpful AI assistant integrated into Arxena');
    expect(core).not.toContain('load_skills(["setup"])');
    expect(core).not.toContain('load_skills(["sourcing"])');
  });

  it('should delegate sourcing to run_subagent instead of loading the skill', () => {
    const core = CHAT_SYSTEM_PROMPTS.CORE;

    expect(core).toContain('run_subagent');
    expect(core).toContain('skillSections');
    expect(core).not.toContain('load_skills(["sourcing"])');
  });

  it('should route keyword and Boolean query planning to run_subagent', () => {
    const core = CHAT_SYSTEM_PROMPTS.CORE;

    expect(core).toContain('planning, reviewing or explaining search keywords');
    expect(core).toContain(
      'When the user names the sources, pass their guides as `skillSections`',
    );
  });
});

describe('CHAT_SYSTEM_PROMPTS chat-only sections', () => {
  it('should keep record-link format off the MCP transport prompt', () => {
    expect(CHAT_SYSTEM_PROMPTS.MCP_TRANSPORT).not.toContain(
      '<browsing_context>',
    );
    expect(CHAT_SYSTEM_PROMPTS.RESPONSE_FORMAT).toContain('recordReferences');
    expect(CHAT_SYSTEM_PROMPTS.MCP_TRANSPORT).toContain(
      'Construct CRUD names from grammar',
    );
    expect(CHAT_SYSTEM_PROMPTS.MCP_TRANSPORT).not.toContain('recordReferences');
  });

  it('should require ask_question when Outreach projectId is missing', () => {
    expect(CHAT_SYSTEM_PROMPTS.CHAT_UI).toContain(
      'If the campaign page has no `projectId`, ask which project before any paid fetch',
    );
    expect(CHAT_SYSTEM_PROMPTS.CHAT_UI).toContain(
      "Never choose a project without the user's answer",
    );
  });

  it('should keep the in-app question rules', () => {
    expect(CHAT_SYSTEM_PROMPTS.CHAT_UI).toContain('Use `ask_question`');
    expect(CHAT_SYSTEM_PROMPTS.CHAT_UI).toContain(
      'conflicting instructions',
    );
  });
});
