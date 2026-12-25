import { ClientAgentToolServiceImpl } from 'src/engine/core-modules/client-agent/services/client-agent-tool.service';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';

const buildService = ({
  projectRows = [] as Array<Record<string, unknown>>,
  jdRows = [] as Array<Record<string, unknown>>,
  candidateRows = [] as Array<Record<string, unknown>>,
  access = {} as Record<string, unknown>,
} = {}) => {
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.includes('JD file:%')) {
        return jdRows;
      }

      if (query.includes('FROM') && query.includes('"_project" p')) {
        return projectRows;
      }

      if (query.includes('"_candidate"')) {
        return candidateRows;
      }

      return [];
    }),
  };
  const clientNewsService = {
    publishEvents: jest.fn().mockResolvedValue(undefined),
  };
  const clientLaneGuardService = {
    audit: jest.fn(),
  };
  const fileService = { getFileContentById: jest.fn() };
  const whatsappCloudSenderService = {
    sendMedia: jest.fn(),
    getAgentPhoneNumberId: jest.fn().mockReturnValue('agent-number-id'),
  };
  const agentMessageLogService = { log: jest.fn() };
  const clientAccessService = {
    getAccess: jest.fn().mockResolvedValue({
      canViewShortlists: true,
      canGiveFeedback: true,
      canShareRequirements: true,
      hiddenCompanyNames: [],
      ...access,
    }),
  };
  const clientJobStatusService = {
    getStatus: jest.fn().mockResolvedValue({ kind: 'not_found' }),
  };
  const clientRequestTaskService = {
    create: jest.fn().mockResolvedValue('task-1'),
  };
  const staticGraphQLService = {};
  const recruiterApiTokenService = {
    getToken: jest.fn().mockResolvedValue(null),
  };

  return {
    service: new ClientAgentToolServiceImpl(
      dataSource as never,
      clientNewsService as never,
      clientLaneGuardService as never,
      fileService as never,
      whatsappCloudSenderService as never,
      agentMessageLogService as never,
      clientAccessService as never,
      clientJobStatusService as never,
      clientRequestTaskService as never,
      staticGraphQLService as never,
      recruiterApiTokenService as never,
    ),
    clientRequestTaskService,
    recruiterApiTokenService,
    fileService,
    dataSource,
    clientNewsService,
    clientLaneGuardService,
  };
};

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

const context = (clientContactId: string | null): ToolProviderContext =>
  ({
    workspaceId: WORKSPACE_ID,
    clientContactId,
    lane: 'client',
  }) as ToolProviderContext;

describe('ClientAgentToolServiceImpl scoping', () => {
  it('refuses a project that belongs to another client contact', async () => {
    const { service } = buildService({ projectRows: [] });
    const tools = service.generateClientAgentTools(context('client-1'));

    const result = await tools.list_shortlisted_candidates.execute!(
      { projectId: '11111111-1111-4111-8111-111111111111', limit: 10 },
      {} as never,
    );

    expect(result).toMatchObject({
      success: false,
      message: 'Project not found for this client',
    });
  });

  it('refuses every project tool when the thread has no client contact', async () => {
    const { service } = buildService();
    const tools = service.generateClientAgentTools(context(null));

    const result = await tools.list_shortlisted_candidates.execute!(
      { projectId: '11111111-1111-4111-8111-111111111111', limit: 10 },
      {} as never,
    );

    expect(result).toMatchObject({
      success: false,
      message: 'Project not found for this client',
    });
  });

  it('scopes the project lookup to the client contact', async () => {
    const { service, dataSource } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
      candidateRows: [],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.list_shortlisted_candidates.execute!(
      { projectId: 'project-1', limit: 10 },
      {} as never,
    );

    const projectQuery = (
      dataSource.query.mock.calls as unknown as Array<unknown[]>
    ).find(
      (call) =>
        String(call[0]).includes('"_project" p') &&
        String(call[0]).includes('primaryClientContactId'),
    );

    expect(projectQuery?.[1]).toEqual(['project-1', 'client-1']);
  });

  it('audits a client tool call', async () => {
    const { service, clientLaneGuardService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.update_project_requirements.execute!(
      { projectId: 'project-1', requirement: 'Needs 10 years' },
      {} as never,
    );

    expect(clientLaneGuardService.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TOOL_CALLED',
        clientContactId: 'client-1',
        projectId: 'project-1',
      }),
    );
  });

  it.each([
    ['list_shortlisted_candidates', { canViewShortlists: false }],
    ['get_candidate_summary', { canViewShortlists: false }],
    ['give_candidate_feedback', { canGiveFeedback: false }],
    ['share_requirement', { canShareRequirements: false }],
    ['update_project_requirements', { canShareRequirements: false }],
    ['attach_jd_to_project', { canShareRequirements: false }],
  ])('refuses %s when its switch is off', async (toolName, access) => {
    const { service, dataSource } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
      access,
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    const result = await tools[toolName].execute!(
      { projectId: 'project-1' },
      {} as never,
    );

    expect(result).toMatchObject({
      success: false,
      message: expect.stringContaining('may not'),
    });
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('removes a hidden end client from every tool result', async () => {
    const { service } = buildService({
      projectRows: [
        {
          id: 'project-1',
          name: null,
          searchName: 'Ops Head — Modern Insulators — Abu Road',
        },
      ],
      access: { hiddenCompanyNames: ['Modern Insulators Ltd'] },
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    const result = await tools.update_project_requirements.execute!(
      { projectId: 'project-1', requirement: 'Needs 10 years' },
      {} as never,
    );

    expect(JSON.stringify(result)).not.toMatch(/modern insulators/i);
    expect(JSON.stringify(result)).toContain('the end client');
  });

  it('turns a request for more candidates into a task for the job recruiter', async () => {
    const { service, clientRequestTaskService } = buildService({
      projectRows: [
        {
          id: 'project-1',
          name: 'Plant Head',
          searchName: null,
          recruiterId: 'recruiter-1',
        },
      ],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    const result = await tools.request_more_candidates.execute!(
      { projectId: 'project-1', note: 'Five more, please' },
      {} as never,
    );

    expect(result).toMatchObject({ success: true });
    expect(clientRequestTaskService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'project-1',
        clientContactId: 'client-1',
        recruiterId: 'recruiter-1',
        note: 'Five more, please',
      }),
    );
  });

  it('files a JD with system access, not the client login', async () => {
    const { service, recruiterApiTokenService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools({
      ...context('client-1'),
      userId: 'client-user',
    });

    await tools.attach_jd_to_project.execute!(
      { projectId: 'project-1', fileId: 'file-1' },
      {} as never,
    );

    expect(recruiterApiTokenService.getToken).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
    });
  });

  it('names the creator of a project the client asks for', async () => {
    const { service, dataSource } = buildService({});
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.share_requirement.execute!(
      { title: 'CFO', requirements: 'Listed company experience' },
      {} as never,
    );

    // Both name columns are NOT NULL
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringMatching(
        /"createdByName", "updatedByName"[^]*Client assistant/,
      ),
      expect.arrayContaining(['CFO']),
    );
  });

  it('asks for a separate project when the project already has a JD', async () => {
    const { service, clientNewsService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
      jdRows: [{ id: 'project-1' }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await expect(
      tools.attach_jd_to_project.execute!(
        { projectId: 'project-1', fileId: 'file-2' },
        {} as never,
      ),
    ).resolves.toMatchObject({
      success: false,
      message: expect.stringContaining('share_requirement'),
    });
    expect(clientNewsService.publishEvents).not.toHaveBeenCalled();

    await expect(
      tools.attach_jd_to_project.execute!(
        { projectId: 'project-1', fileId: 'file-2', replacesExistingJd: true },
        {} as never,
      ),
    ).resolves.toMatchObject({ success: true });
  });
});
