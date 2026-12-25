import { ClientPromptService } from 'src/engine/core-modules/client-agent/services/client-prompt.service';
import {
  CLIENT_CHAT_GUARDRAILS,
  REQUEST_FEEDBACK_STAGE,
  SHARE_SHORTLIST_STAGE,
  START_CLIENT_CHAT_STAGE,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

const buildService = ({
  contact = {
    firstName: 'Asha',
    lastName: 'Rao',
    recruiterFirstName: 'Ravi',
    companyName: 'Acme',
  } as Record<string, unknown> | null,
  project = { name: 'Plant Head', searchName: null } as
    | Record<string, unknown>
    | null,
  prompts = null as unknown,
  messages = [] as Array<Record<string, unknown>>,
} = {}) => {
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.includes('"_clientContact" cc')) {
        return contact ? [contact] : [];
      }

      if (query.includes('SELECT name, "searchName"')) {
        return project ? [project] : [];
      }

      if (query.includes('SELECT prompts FROM')) {
        return [{ prompts }];
      }

      if (query.includes('"_chatMessage"')) {
        return messages;
      }

      return [];
    }),
  };

  return {
    service: new ClientPromptService(dataSource as never, { getAccess: jest.fn().mockResolvedValue({ canViewShortlists: true, canGiveFeedback: true, canShareRequirements: true, hiddenCompanyNames: [] }) } as never),
    dataSource,
  };
};

describe('ClientPromptService', () => {
  it('renders the startClientChat stage with the client guardrails', async () => {
    const { service } = buildService();

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'startClientChat',
    });

    expect(prompt).toContain(START_CLIENT_CHAT_STAGE.objective);
    expect(prompt).toContain('Hi Asha');
    expect(prompt).toContain(CLIENT_CHAT_GUARDRAILS);
    expect(prompt).not.toContain('${');
  });

  it('renders the shareShortlist stage with the project name', async () => {
    const { service } = buildService();

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'shareShortlist',
    });

    expect(prompt).toContain(SHARE_SHORTLIST_STAGE.objective);
    expect(prompt).toContain('Plant Head');
  });

  it('renders the requestFeedback stage', async () => {
    const { service } = buildService();

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'requestFeedback',
    });

    expect(prompt).toContain(REQUEST_FEEDBACK_STAGE.objective);
  });

  it('honours a project override of CLIENT_CHAT_PROMPT', async () => {
    const { service } = buildService({
      prompts: { CLIENT_CHAT_PROMPT: 'CUSTOM CLIENT TEMPLATE ${stageObjective}' },
    });

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'startClientChat',
    });

    expect(prompt).toContain('CUSTOM CLIENT TEMPLATE');
    expect(prompt).toContain(START_CLIENT_CHAT_STAGE.objective);
  });

  it('includes the recruiter instruction when given', async () => {
    const { service } = buildService();

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'startClientChat',
      instruction: 'Tell them the interview is on Monday',
    });

    expect(prompt).toContain('Tell them the interview is on Monday');
  });

  it('summarises the client conversation', async () => {
    const { service } = buildService({
      messages: [
        { direction: 'client_in', message: 'Need a plant head', createdAt: new Date() },
        { direction: 'client_out', message: 'Noted', createdAt: new Date() },
      ],
    });

    const prompt = await service.buildClientChatPrompt({
      workspaceId: WORKSPACE_ID,
      projectId: 'project-1',
      clientContactId: 'client-1',
      stage: 'startClientChat',
    });

    expect(prompt).toContain('Client: Need a plant head');
    expect(prompt).toContain('Recruiter: Noted');
  });
});
