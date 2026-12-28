import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import {
  CANDIDATE_CHAT_GUARDRAILS,
  CANDIDATE_CHAT_PROMPT,
  CANDIDATE_CHAT_STAGE,
  DEFAULT_PROJECT_PROMPTS,
  PROJECT_PROMPTS_VERSION,
  resolveCandidateChatPrompt,
  resolveProjectPrompt,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';

describe('project prompts', () => {
  it('should fall back to the default when the project has no override', () => {
    expect(resolveProjectPrompt({}, 'CANDIDATE_CHAT_PROMPT')).toBe(
      CANDIDATE_CHAT_PROMPT,
    );
    expect(resolveProjectPrompt(undefined, 'CANDIDATE_CHAT_PROMPT')).toBe(
      CANDIDATE_CHAT_PROMPT,
    );
  });

  it('should let a project override win', () => {
    expect(
      resolveProjectPrompt(
        { CANDIDATE_CHAT_PROMPT: 'my own prompt' },
        'CANDIDATE_CHAT_PROMPT',
      ),
    ).toBe('my own prompt');
  });

  it('should ignore a blank override rather than sending an empty prompt', () => {
    expect(
      resolveProjectPrompt(
        { CANDIDATE_CHAT_PROMPT: '   ' },
        'CANDIDATE_CHAT_PROMPT',
      ),
    ).toBe(CANDIDATE_CHAT_PROMPT);
  });

  it('should expose one recruiting prompt, not one per stage', () => {
    expect(DEFAULT_PROJECT_PROMPTS.CANDIDATE_CHAT_PROMPT).toBeDefined();
    expect(DEFAULT_PROJECT_PROMPTS.START_CHAT_PROMPT).toBeUndefined();
    expect(DEFAULT_PROJECT_PROMPTS.ONLINE_MEETING_PROMPT).toBeUndefined();
    expect(DEFAULT_PROJECT_PROMPTS.VIDEO_INTERVIEW_PROMPT).toBeUndefined();
  });

  it('should keep the sales prompt separate and have no classifier prompt', () => {
    expect(
      DEFAULT_PROJECT_PROMPTS.PROMPT_FOR_CHAT_CLASSIFICATION,
    ).toBeUndefined();
    expect(DEFAULT_PROJECT_PROMPTS.OUTREACH_SALES_CHAT_PROMPT).toBeDefined();
  });

  it('should carry the stage placeholders the builder fills', () => {
    for (const placeholder of [
      '${stageObjective}',
      '${stageInstructions}',
      '${firstMessage}',
      '${stagePromptName}',
    ]) {
      expect(CANDIDATE_CHAT_PROMPT).toContain(placeholder);
    }
  });

  it('should resolve the recruiting template through the override map', () => {
    expect(resolveCandidateChatPrompt({})).toBe(CANDIDATE_CHAT_PROMPT);
    expect(
      resolveCandidateChatPrompt({ CANDIDATE_CHAT_PROMPT: 'custom' }),
    ).toBe('custom');
  });

  it('should not order the candidate chat to sound neutral or firm', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain('Be direct, firm');
    expect(CANDIDATE_CHAT_STAGE.instructions).not.toContain('direct, firm');
  });

  it('should never let the candidate chat claim to be human', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain('never claim to be human');
  });

  it('should stamp a version so a stale copy is visible', () => {
    expect(PROJECT_PROMPTS_VERSION).toBeGreaterThan(1);
  });
});

describe('rendering the merged prompt', () => {
  const agents = new PromptingAgents({} as never, {} as never);

  const render = (
    stage: typeof CANDIDATE_CHAT_STAGE,
    variables: Record<string, unknown>,
  ) => {
    const stageValues = {
      stageObjective: agents.replaceTemplateVariables(
        stage.objective,
        variables,
      ),
      stageInstructions: agents.replaceTemplateVariables(
        stage.instructions,
        variables,
      ),
      firstMessage: agents.replaceTemplateVariables(
        stage.firstMessage,
        variables,
      ),
      stagePromptName: stage.promptName,
    };

    return agents.replaceTemplateVariables(CANDIDATE_CHAT_PROMPT, {
      ...variables,
      ...stageValues,
    });
  };

  const variables = {
    candidate: { firstName: 'Asha' },
    workspaceMember: {
      name: { firstName: 'Ravi' },
      jobTitle: 'Consultant',
      userEmail: 'ravi@huntmoksha.com',
    },
    workspaceCompany: { companyName: 'Huntmoksha', summary: 'We hire' },
    jobProfile: {
      name: 'Plant Head',
      companyDetails: 'Acme',
      jobLocation: 'Pune',
      company: { name: 'Acme' },
    },
    candidate_conversation_summary: 'Asha said she is interested.',
    screeningPlan: '- Notice period?',
    dayText: 'today',
    primary_available_slots: '2026-12-15T11:00:00+05:30',
    videoInterview: '',
  };

  it('should render the goal, the questions and the first message', () => {
    const rendered = render(CANDIDATE_CHAT_STAGE, variables);

    expect(rendered).toContain('interested and a good fit');
    expect(rendered).toContain('Hey Asha,');
    expect(rendered).toContain('- Notice period?');
    expect(rendered).not.toContain('${');
  });
});
