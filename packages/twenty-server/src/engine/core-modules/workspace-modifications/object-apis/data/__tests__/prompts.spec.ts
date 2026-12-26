import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import {
  CANDIDATE_CHAT_GUARDRAILS,
  CANDIDATE_CHAT_PROMPT,
  DEFAULT_PROJECT_PROMPTS,
  MEETING_SCHEDULING_STAGE,
  PROJECT_PROMPTS_VERSION,
  resolveCandidateChatPrompt,
  resolveProjectPrompt,
  START_CHAT_STAGE,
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

  it('should give each stage its own objective and first message', () => {
    expect(START_CHAT_STAGE.objective).not.toBe(
      MEETING_SCHEDULING_STAGE.objective,
    );
    expect(START_CHAT_STAGE.firstMessage).not.toBe(
      MEETING_SCHEDULING_STAGE.firstMessage,
    );
    expect(START_CHAT_STAGE.promptName).toBe('startChat');
    expect(MEETING_SCHEDULING_STAGE.promptName).toBe(
      'startMeetingSchedulingChat',
    );
  });

  it('should resolve the recruiting template through the override map', () => {
    expect(resolveCandidateChatPrompt({})).toBe(CANDIDATE_CHAT_PROMPT);
    expect(
      resolveCandidateChatPrompt({ CANDIDATE_CHAT_PROMPT: 'custom' }),
    ).toBe('custom');
  });

  it('should not order the candidate chat to sound neutral or firm', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain('Be direct, firm');
    expect(START_CHAT_STAGE.instructions).not.toContain('direct, firm');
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
    stage: typeof START_CHAT_STAGE,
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
    formattedQuestions: '1. Notice period?',
    mannerOfAskingQuestions: 'Ask one at a time.',
    screeningPlan: '',
    dayText: 'today',
    meeting_type: 'Online meeting',
    primary_available_slots: '2026-12-15T11:00:00+05:30',
    videoInterviewNextDayInstruction: '',
  };

  it('should render the startChat stage with its own objective and first message', () => {
    const rendered = render(START_CHAT_STAGE, variables);

    expect(rendered).toContain(
      'assess the candidates for interest and fitment',
    );
    expect(rendered).toContain('Hey Asha,');
    expect(rendered).toContain('1. Notice period?');
    expect(rendered).not.toContain('${');
  });

  it('should render the scheduling stage with the offered slots', () => {
    const rendered = render(MEETING_SCHEDULING_STAGE, variables);

    expect(rendered).toContain('set up a Online meeting');
    expect(rendered).toContain('2026-12-15T11:00:00+05:30');
    expect(rendered).not.toContain('${');
  });

  it('should not leak the startChat first message into the scheduling stage', () => {
    const rendered = render(MEETING_SCHEDULING_STAGE, variables);

    expect(rendered).not.toContain('got your application on my job posting');
  });
});
