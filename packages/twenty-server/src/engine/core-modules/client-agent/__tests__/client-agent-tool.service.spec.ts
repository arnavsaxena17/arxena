import { ClientAgentToolServiceImpl } from 'src/engine/core-modules/client-agent/services/client-agent-tool.service';
import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';

jest.mock(
  'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util',
  () => ({ ensureClientContactOnProject: jest.fn() }),
);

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
  const laneNewsService = {
    publish: jest.fn().mockResolvedValue(undefined),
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
  const serviceAgreementService = {
    send: jest.fn().mockResolvedValue({ filename: 'agreement.pdf' }),
    recordSignedCopy: jest.fn().mockResolvedValue('Saved.'),
  };
  const reminderService = {
    setReminder: jest.fn().mockResolvedValue({ reminderId: 'task-1' }),
  };
  const updateQueryBuilder = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    returning: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const repository = {
    save: jest.fn().mockResolvedValue({ id: 'new-project' }),
    findOne: jest.fn().mockResolvedValue(candidateRows[0] ?? null),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn().mockReturnValue(updateQueryBuilder),
  };
  const globalWorkspaceOrmManager = {
    executeInWorkspaceContext: jest.fn((callback: () => Promise<unknown>) =>
      callback(),
    ),
    getRepository: jest.fn().mockResolvedValue(repository),
  };
  const staticGraphQLService = {};
  const recruiterApiTokenService = {
    getToken: jest.fn().mockResolvedValue(null),
  };

  return {
    service: new ClientAgentToolServiceImpl(
      dataSource as never,
      laneNewsService as never,
      clientLaneGuardService as never,
      fileService as never,
      whatsappCloudSenderService as never,
      agentMessageLogService as never,
      clientAccessService as never,
      clientJobStatusService as never,
      serviceAgreementService as never,
      { find: jest.fn() } as never,
      reminderService as never,
      globalWorkspaceOrmManager as never,
      staticGraphQLService as never,
      recruiterApiTokenService as never,
    ),
    reminderService,
    serviceAgreementService,
    recruiterApiTokenService,
    fileService,
    dataSource,
    repository,
    updateQueryBuilder,
    laneNewsService,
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
        String(call[0]).includes('scoped_contact."projectId" = p.id'),
    );

    expect(projectQuery?.[1]).toEqual(['project-1', 'client-1']);
  });

  it('audits a client tool call', async () => {
    const { service, clientLaneGuardService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.share_requirement.execute!(
      { projectId: 'project-1', requirements: 'Needs 10 years' },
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

    const result = await tools.share_requirement.execute!(
      { projectId: 'project-1', requirements: 'Needs 10 years' },
      {} as never,
    );

    expect(JSON.stringify(result)).not.toMatch(/modern insulators/i);
    expect(JSON.stringify(result)).toContain('the end client');
  });

  it('passes a request on in the words of the client', async () => {
    const { service, laneNewsService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    const result = await tools.pass_to_recruiter.execute!(
      { projectId: 'project-1', note: 'Five more, please' },
      {} as never,
    );

    expect(result).toMatchObject({ success: true });
    expect(laneNewsService.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'project-1',
        lane: 'client',
        events: [
          expect.objectContaining({
            text: expect.stringMatching(/Plant Head[^]*Five more, please/),
          }),
        ],
      }),
    );
  });

  it('names the candidate in the feedback the main agent gets', async () => {
    const { service, laneNewsService, repository } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
      candidateRows: [{ id: 'candidate-1', name: 'Asha Rao' }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.give_candidate_feedback.execute!(
      {
        projectId: 'project-1',
        candidateId: 'candidate-1',
        feedback: 'Too junior',
        decision: 'REJECTED',
      },
      {} as never,
    );

    expect(laneNewsService.publish.mock.calls[0][0].events[0].text).toMatch(
      /feedback on Asha Rao[^]*REJECTED[^]*Too junior/,
    );
    expect(repository.update).toHaveBeenCalledWith('candidate-1', {
      clientFeedback: 'Too junior',
      clientDecision: 'REJECTED',
    });
  });

  it('should refuse feedback on a candidate who was not shared', async () => {
    const { service, laneNewsService, repository } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await expect(
      tools.give_candidate_feedback.execute!(
        {
          projectId: 'project-1',
          candidateId: 'candidate-1',
          feedback: 'Too junior',
        },
        {} as never,
      ),
    ).resolves.toMatchObject({ success: false });
    expect(repository.update).not.toHaveBeenCalled();
    expect(laneNewsService.publish).not.toHaveBeenCalled();
  });

  it('should append a requirement without replacing the earlier ones', async () => {
    const { service, updateQueryBuilder } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.share_requirement.execute!(
      { projectId: 'project-1', requirements: "Client's plant" },
      {} as never,
    );

    expect(
      updateQueryBuilder.set.mock.calls[0][0].clientRequirements(),
    ).toBe(`COALESCE("clientRequirements", '') || :appendedText`);
    expect(updateQueryBuilder.setParameter).toHaveBeenCalledWith(
      'appendedText',
      expect.stringContaining("Client's plant"),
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
    const { service, repository } = buildService({});
    const tools = service.generateClientAgentTools(context('client-1'));

    await tools.share_requirement.execute!(
      { title: 'CFO', requirements: 'Listed company experience' },
      {} as never,
    );

    // Both name columns are NOT NULL
    const actor = expect.objectContaining({ name: 'Client assistant' });

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'CFO',
        createdBy: actor,
        updatedBy: actor,
      }),
    );
    expect(ensureClientContactOnProject).toHaveBeenCalledWith(
      expect.objectContaining({
        clientContactId: 'client-1',
        projectId: 'new-project',
        isMain: true,
      }),
    );
  });

  it('asks for a separate project when the project already has a JD', async () => {
    const { service, laneNewsService } = buildService({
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
    expect(laneNewsService.publish).not.toHaveBeenCalled();

    await expect(
      tools.attach_jd_to_project.execute!(
        { projectId: 'project-1', fileId: 'file-2', replacesExistingJd: true },
        {} as never,
      ),
    ).resolves.toMatchObject({ success: true });
  });
});

describe('set_reminder in the client chat', () => {
  const run = (
    service: ReturnType<typeof buildService>['service'],
    projectId?: string,
  ) =>
    service.generateClientAgentTools({ ...context('client-1'), projectId })
      .set_reminder.execute!(
      { note: 'Will send the JD', inMinutes: 60 },
      {} as never,
    );

  it("should set it on the client's own role", async () => {
    const { service, reminderService } = buildService({
      projectRows: [{ id: 'project-1', name: 'Plant Head', searchName: null }],
    });

    await expect(run(service, 'project-1')).resolves.toMatchObject({
      success: true,
    });
    expect(reminderService.setReminder).toHaveBeenCalledWith(
      expect.objectContaining({
        setBy: 'client_chat',
        projectId: 'project-1',
        clientContactId: 'client-1',
      }),
    );
  });

  it("should refuse a project that is not the client's", async () => {
    const { service, reminderService } = buildService({ projectRows: [] });

    await expect(run(service, 'project-9')).resolves.toMatchObject({
      success: false,
    });
    expect(reminderService.setReminder).not.toHaveBeenCalled();
  });
});
