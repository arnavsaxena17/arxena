import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';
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

jest.mock(
  'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util',
  () => ({ ensureClientContactOnProject: jest.fn() }),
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
    find: jest.fn().mockResolvedValue([
      { id: 'contact-0', projectId: 'older-project' },
      { id: 'contact-1', projectId: 'project-1' },
    ]),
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
  const query = jest.fn().mockResolvedValue([{ id: 'recruiter-1' }]);
  const laneNewsService = {
    publish: jest.fn().mockResolvedValue(undefined),
  };

  createAttachmentFromBuffer.mockResolvedValue({ id: 'attachment-1' });
  jest.mocked(ensureClientContactOnProject).mockResolvedValue('contact-2');

  return {
    projects,
    laneNewsService,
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
      laneNewsService as never,
      { query } as never,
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
  clientCompanyId: 'company-1',
  recruiterId: 'recruiter-1',
};

describe('WhatsappLeadHandoffService client requests', () => {
  it('should tell the main agent about the new project with the JD text', async () => {
    const { service, projects, laneNewsService } = buildService();

    await service.submitClient({
      ...lead,
      companyName: 'Acme',
      roleTitle: 'CFO, Pune',
    });

    expect(projects.save).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Acme: CFO, Pune' }),
    );
    expect(laneNewsService.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'new-project',
        lane: 'client',
        events: [
          expect.objectContaining({
            text: expect.stringMatching(
              /Asha Rao[^]*CFO, Pune at Acme[^]*nobody has checked[^]*Plant head, Pune, 15 years/,
            ),
          }),
        ],
      }),
    );
  });

  it('should put the client on the new project as its main contact', async () => {
    const { service, laneNewsService } = buildService();

    await service.submitClient({
      ...lead,
      companyName: 'Acme',
      roleTitle: 'CFO, Pune',
    });

    expect(ensureClientContactOnProject).toHaveBeenCalledWith(
      expect.objectContaining({
        clientContactId: 'record-1',
        projectId: 'new-project',
        isMain: true,
      }),
    );
    expect(laneNewsService.publish.mock.calls[0][0].events[0].text).toContain(
      'clientContactId: contact-2',
    );
  });

  it('should still submit the client when the recruiter cannot be told', async () => {
    const { service, laneNewsService } = buildService();

    laneNewsService.publish.mockRejectedValue(new Error('redis down'));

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

  it('should pass every reminder to the main agent, even the same one twice', async () => {
    const { service, projects, laneNewsService } = buildService(latestProject);
    const reminder = { ...lead, note: 'Can you remind them once again?' };

    laneNewsService.publish.mockResolvedValue(true);

    await expect(service.passToRecruiter(reminder)).resolves.toBe(true);
    await service.passToRecruiter(reminder);

    const [first, second] = laneNewsService.publish.mock.calls.map(
      ([news]) => news,
    );

    expect(first).toMatchObject({ projectId: 'project-1', lane: 'client' });
    expect(first.events[0].text).toContain('clientContactId: contact-1');
    expect(first.events[0].text).toContain('Can you remind them once again?');
    expect(first.events[0].id).not.toBe(second.events[0].id);
    expect(projects.save).not.toHaveBeenCalled();
  });

  it('should fail to pass a message on when the recruiter cannot be told', async () => {
    const { service, laneNewsService } = buildService(latestProject);

    laneNewsService.publish.mockResolvedValue(false);

    await expect(
      service.passToRecruiter({ ...lead, note: 'Any news?' }),
    ).rejects.toThrow('could not be reached');
  });

  it('should pass nothing on when the client has no project', async () => {
    const { service, laneNewsService } = buildService(null);

    await expect(
      service.passToRecruiter({ ...lead, note: 'Any news?' }),
    ).resolves.toBe(false);
    expect(laneNewsService.publish).not.toHaveBeenCalled();
  });

  it('should return null when the client has no project left', async () => {
    const { service, laneNewsService } = buildService(null);

    await expect(service.addToClientRequest(lead)).resolves.toBeNull();
    expect(laneNewsService.publish).not.toHaveBeenCalled();
  });
});
