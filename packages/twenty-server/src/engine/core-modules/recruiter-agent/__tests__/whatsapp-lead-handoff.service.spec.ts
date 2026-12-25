import { WhatsappLeadHandoffService } from 'src/engine/core-modules/recruiter-agent/services/whatsapp-lead-handoff.service';

const createAttachmentFromBuffer = jest.fn();

jest.mock(
  'src/engine/core-modules/arx-chat/utils/attachment-processes',
  () => ({
    AttachmentProcessingService: class {
      createAttachmentFromBuffer = (...parameters: unknown[]) =>
        createAttachmentFromBuffer(...parameters);
    },
  }),
);

const JD = {
  buffer: Buffer.from('Plant head, Pune, 15 years'),
  filename: 'jd.txt',
};

const buildService = (latestProject: Record<string, unknown> | null = null) => {
  const projects = {
    findOne: jest.fn().mockResolvedValue(latestProject),
    save: jest.fn(async (record) => ({ id: 'new-project', ...record })),
  };
  const others = {
    find: jest.fn().mockResolvedValue([{ id: 'contact-1' }]),
    findOne: jest.fn().mockResolvedValue({ id: 'record-1', name: 'Acme' }),
    save: jest.fn(async (record) => ({ id: 'record-2', ...record })),
    createQueryBuilder: () => {
      const builder = {
        where: () => builder,
        orderBy: () => builder,
        getOne: async () => ({ id: 'company-1' }),
      };

      return builder;
    },
  };
  const clientNewsService = {
    publishEvents: jest.fn().mockResolvedValue(undefined),
  };

  createAttachmentFromBuffer.mockResolvedValue({ id: 'attachment-1' });

  return {
    projects,
    clientNewsService,
    service: new WhatsappLeadHandoffService(
      {
        getRepository: async (_workspaceId: string, objectName: string) =>
          objectName === 'project' ? projects : others,
        executeInWorkspaceContext: (callback: () => Promise<unknown>) =>
          callback(),
      } as never,
      { resolveOne: async () => ({ personId: 'person-1' }) } as never,
      {} as never,
      { getToken: async () => 'token' } as never,
      clientNewsService as never,
      { query: async () => [{ id: 'recruiter-1' }] } as never,
    ),
  };
};

const lead = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  phoneE164: '+919876543210',
  profileName: 'Asha Rao',
  details: null,
  file: JD,
};

const latestProject = {
  id: 'project-1',
  primaryClientContactId: 'contact-1',
  clientCompanyId: 'company-1',
  recruiterId: 'recruiter-1',
};

describe('WhatsappLeadHandoffService client requests', () => {
  it('should tell the main agent about the new project with the JD text', async () => {
    const { service, projects, clientNewsService } = buildService();

    await service.submitClient({
      ...lead,
      companyName: 'Acme',
      roleTitle: 'CFO, Pune',
    });

    expect(projects.save).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Acme: CFO, Pune' }),
    );
    expect(clientNewsService.publishEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'new-project',
        events: [
          expect.objectContaining({
            kind: 'jd_uploaded',
            attention: 'turn',
            documentText: 'Plant head, Pune, 15 years',
          }),
        ],
      }),
    );
  });

  it('should still submit the client when the recruiter cannot be told', async () => {
    const { service, clientNewsService } = buildService();

    clientNewsService.publishEvents.mockRejectedValue(new Error('redis down'));

    await expect(
      service.submitClient({
        ...lead,
        companyName: 'Acme',
        roleTitle: 'CFO, Pune',
      }),
    ).resolves.toEqual({ isFileSaved: true });
  });

  it('should create another project when the same client sends another role', async () => {
    const { service, projects } = buildService(latestProject);

    await service.submitClient({
      ...lead,
      companyName: 'Acme',
      roleTitle: 'CFO, Pune',
    });

    expect(projects.save).toHaveBeenCalledWith(
      expect.not.objectContaining({ id: 'project-1' }),
    );
    expect(createAttachmentFromBuffer).toHaveBeenCalledWith(
      expect.objectContaining({ targetProjectId: 'new-project' }),
      'token',
    );
  });

  it('should add to the latest project', async () => {
    const { service } = buildService(latestProject);

    await expect(service.addToClientRequest(lead)).resolves.toEqual({
      isFileSaved: true,
    });
    expect(createAttachmentFromBuffer).toHaveBeenCalledWith(
      expect.objectContaining({ targetProjectId: 'project-1' }),
      'token',
    );
  });

  it('should return null when the client has no project left', async () => {
    const { service, clientNewsService } = buildService(null);

    await expect(service.addToClientRequest(lead)).resolves.toBeNull();
    expect(clientNewsService.publishEvents).not.toHaveBeenCalled();
  });
});
