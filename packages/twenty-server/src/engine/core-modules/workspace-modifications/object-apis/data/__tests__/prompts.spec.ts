import { type CandidateNode, type Project } from 'twenty-shared';

import { LANE_TOOL_DEFINITIONS } from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-tool-definitions';
import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import { type StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { type WorkspaceCompanyProfile } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import {
  CANDIDATE_CHAT_GUARDRAILS,
  CANDIDATE_CHAT_PROMPT,
  CANDIDATE_CHAT_STAGE,
  DEFAULT_PROJECT_PROMPTS,
  PROJECT_PROMPTS_VERSION,
  resolveCandidateChatPrompt,
  resolveProjectPrompt,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { type WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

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

  it('should not tell the candidate chat to comment on answers', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'Never give your opinion of what they tell you',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain('react to it');
  });

  it('should never let the candidate chat claim to be human', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain('Never claim to be human');
    expect(DEFAULT_PROJECT_PROMPTS.OUTREACH_SALES_CHAT_PROMPT).toContain(
      'never claim to be human',
    );
  });

  it('should keep answering after promising to get back', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'Still answer anything new they ask or tell you',
    );
  });

  it('should ask screening questions one at a time', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'Ask the screening questions one at a time',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain('in a single message');
  });

  it('should ask for the latest CV even when an older one is on record', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'still ask for the latest one, so you have it before any call',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain(
      'If a CV is on record, do not ask for one',
    );
  });

  it('should ask only the saved questions, then pay and notice period', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'then always current and expected CTC, then notice period',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain('Ask nothing beyond that');
    expect(CANDIDATE_CHAT_STAGE.instructions).toContain('What to find out');
  });

  it('should speak as the recruiter and never promise a call', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'never promise that a call will happen',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).not.toContain(
      'the recruiter will update them',
    );
  });

  it('should chase a missing CV once, then tell the recruiter', () => {
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      'Whenever you ask for the CV, always call "set_reminder"',
    );
    expect(CANDIDATE_CHAT_GUARDRAILS).toContain(
      '"set_conversation_status" with NEEDS_RECRUITER',
    );
  });

  it('should call the budget flexible unless the recruiter said otherwise', () => {
    expect(CANDIDATE_CHAT_STAGE.instructions).toContain(
      'flexible depending on their experience',
    );
  });

  it('should only name tools the candidate chat has', () => {
    const toolNames = Object.keys(LANE_TOOL_DEFINITIONS);
    const named =
      `${CANDIDATE_CHAT_GUARDRAILS}${CANDIDATE_CHAT_STAGE.instructions}`.match(
        /(?<=")[a-z]+(?:_[a-z]+)+(?=")/g,
      );

    expect(named).toContain('save_cv');
    expect(toolNames).toEqual(expect.arrayContaining(named ?? []));
  });

  it('should stamp a version so a stale copy is visible', () => {
    expect(PROJECT_PROMPTS_VERSION).toBeGreaterThan(1);
  });
});

describe('rendering the merged prompt', () => {
  const render = (
    workspaceCompany: WorkspaceCompanyProfile,
    linkedCompany: { name: string } | null = { name: 'Acme' },
    prompts?: Project['prompts'],
  ) => {
    const workspaceMember = {
      id: 'recruiter-id',
      name: { firstName: 'Ravi' },
      jobTitle: 'Consultant',
      userEmail: 'ravi@example.com',
    };
    const project = {
      id: 'project-id',
      name: 'Plant Head',
      recruiterId: workspaceMember.id,
      companyDetails: 'Manufacturing business',
      jobLocation: 'Pune',
      company: linkedCompany,
      prompts,
    } as Project;
    const candidate = { name: 'Asha', project } as CandidateNode;
    const agents = new PromptingAgents(
      {
        getWorkspaceIdFromToken: jest.fn().mockResolvedValue(undefined),
      } as unknown as WorkspaceQueryService,
      {
        getCurrentUser: jest
          .fn()
          .mockResolvedValue({ currentWorkspace: workspaceCompany }),
        executeGraphQL: jest.fn().mockResolvedValue({
          data: {
            data: { workspaceMembers: { edges: [{ node: workspaceMember }] } },
          },
        }),
      } as unknown as StaticGraphQLService,
    );

    return agents.getCandidateChatPrompt(candidate, project, 'test-token');
  };

  it('should render the goal and confirmed company details', async () => {
    const rendered = await render({
      companyName: 'Arxena',
      summary: 'We work on leadership hiring.',
    });

    expect(rendered).toContain('interested and a good fit');
    expect(rendered).toContain(
      "I'm Ravi, Consultant at Arxena. We work on leadership hiring.",
    );
    expect(rendered).toContain(
      "I'm hiring for a Plant Head role for Acme based out of Pune.",
    );
    expect(rendered).not.toContain('${');
  });

  it('should open with a brief introduction and a single ask when the summary is blank', async () => {
    jest.setSystemTime(new Date('2026-12-28T14:00:00Z'));

    expect(await render({ companyName: 'Arxena', summary: ' ' })).toContain(
      [
        'Hey Asha,',
        "I'm Ravi, Consultant at Arxena.",
        "I'm hiring for a Plant Head role for Acme based out of Pune.",
        'Would you be available for a short call sometime tomorrow?',
      ].join('\n\n'),
    );
  });

  it('should omit missing company names without using project notes as a name', async () => {
    const rendered = await render({ companyName: null, summary: null }, null);

    expect(rendered).toContain("I'm Ravi, Consultant.\n\n");
    expect(rendered).toContain(
      "I'm hiring for a Plant Head role based out of Pune.",
    );
    expect(rendered).not.toContain('${');
  });

  it('should require the CV before screening even with a project prompt override', async () => {
    const rendered = await render({ companyName: null, summary: null }, null, {
      CANDIDATE_CHAT_PROMPT: 'Custom recruiting prompt.',
    });

    expect(rendered).toContain('Custom recruiting prompt.');
    expect(rendered).toContain(
      'When the candidate first shows interest in the role or agrees to a call about it, call "share_jd" in that turn',
    );
    expect(rendered).toContain(
      'whether the role interests them after a look at the JD',
    );
    expect(rendered).toContain(
      'Ask for the CV right after the last screening question is answered',
    );
    expect(rendered).toContain('Files: none, so no CV yet');
  });
});
