import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';

const given = {
  id: 'contact-1',
  name: 'Asha Rao',
  personId: 'person-1',
  companyId: 'company-1',
  projectId: 'project-1',
  userId: 'user-1',
  otherFields: { canViewShortlists: true },
  deletedAt: null,
};

const run = async ({
  source = given as Record<string, unknown>,
  samePerson = [given] as Array<Record<string, unknown>>,
  insert = jest.fn().mockResolvedValue({ identifiers: [{ id: 'copy' }] }),
} = {}) => {
  const lockedUpdate = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    returning: jest.fn().mockReturnThis(),
    execute: jest.fn(),
  };
  const repository = {
    find: jest
      .fn()
      .mockResolvedValueOnce([source])
      .mockResolvedValueOnce(samePerson),
    findOne: jest.fn().mockResolvedValue({ id: 'added-meanwhile' }),
    insert,
    createQueryBuilder: () => lockedUpdate,
  };
  const contactId = await ensureClientContactOnProject({
    globalWorkspaceOrmManager: {
      executeInWorkspaceContext: (callback: () => Promise<unknown>) =>
        callback(),
      getRepository: async () => repository,
      getGlobalWorkspaceDataSource: async () => ({
        transaction: (callback: (manager: unknown) => Promise<unknown>) =>
          callback({ getRepository: () => repository }),
      }),
    } as never,
    workspaceId: '11111111-1111-4111-8111-111111111111',
    clientContactId: 'contact-1',
    projectId: 'project-2',
    isMain: true,
  });

  return { contactId, insert, lockedUpdate };
};

describe('ensureClientContactOnProject', () => {
  it('should keep a row already on the project', async () => {
    const { contactId, insert, lockedUpdate } = await run({
      samePerson: [given, { ...given, id: 'c2', projectId: 'project-2' }],
    });

    expect(contactId).toBe('c2');
    expect(insert).not.toHaveBeenCalled();
    expect(lockedUpdate.set).not.toHaveBeenCalled();
  });

  it('should use a row that has no project yet', async () => {
    const { contactId, insert, lockedUpdate } = await run({
      samePerson: [given, { ...given, id: 'spare', projectId: null }],
    });

    expect(contactId).toBe('spare');
    expect(lockedUpdate.set).toHaveBeenCalledWith({
      projectId: 'project-2',
      isMain: true,
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('should copy the row with its login and permissions otherwise', async () => {
    const { contactId, insert } = await run();

    expect(contactId).toBe('copy');
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        personId: 'person-1',
        projectId: 'project-2',
        userId: 'user-1',
        otherFields: { canViewShortlists: true },
        isMain: true,
      }),
    );
  });

  it('should return the row another request added at the same moment', async () => {
    const { contactId } = await run({
      insert: jest.fn().mockRejectedValue(new Error('duplicate key')),
    });

    expect(contactId).toBe('added-meanwhile');
  });

  it('should not copy a deleted contact', async () => {
    const { contactId, insert } = await run({
      source: { ...given, deletedAt: new Date() },
      samePerson: [],
    });

    expect(contactId).toBeNull();
    expect(insert).not.toHaveBeenCalled();
  });
});
