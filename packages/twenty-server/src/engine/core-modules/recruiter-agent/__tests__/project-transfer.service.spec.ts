import { ProjectTransferService } from 'src/engine/core-modules/recruiter-agent/services/project-transfer.service';

const scope = {
  workspaceId: '20202020-1c25-4d02-bf25-6aeccf7ea419',
  userWorkspaceId: 'u',
  projectId: 'p',
};
const message = (id: string) => ({
  id,
  turnId: `turn-${id}`,
  role: 'user',
  createdAt: new Date(),
  processedAt: null,
  parts: [{ id: `part-${id}`, messageId: id, fileId: 'file', type: 'text' }],
});

const build = ({ projectExists = true, knownMessageIds = [] as string[] }) => {
  let people = [
    { id: 'kept', name: 'Kept' },
    { id: 'both', name: 'Old' },
  ];
  const insert = jest.fn();
  const turnInsert = {
    insert: () => turnInsert,
    into: () => turnInsert,
    values: () => turnInsert,
    orIgnore: () => turnInsert,
    execute: jest.fn(),
  };
  const service = new ProjectTransferService(
    {
      query: jest.fn(async () => (projectExists ? [{}] : [])),
      transaction: (run: (manager: unknown) => Promise<void>) =>
        run({
          find: async () => knownMessageIds.map((id) => ({ id })),
          insert,
          createQueryBuilder: () => turnInsert,
        }),
    } as never,
    {
      update: jest.fn(async (_workspaceId, _projectId, change) => {
        people = change(people).people;
      }),
    } as never,
    {} as never,
    {} as never,
    { getOrCreateProjectThread: async () => ({ id: 'thread' }) } as never,
  );

  return { service, insert, getPeople: () => people };
};

describe('ProjectTransferService', () => {
  it('should replace sent people and keep the others', async () => {
    const { service, getPeople } = build({});

    await service.write(scope, {
      people: [{ id: 'both', name: 'New' }] as never,
    });

    expect(getPeople()).toEqual([
      { id: 'kept', name: 'Kept' },
      { id: 'both', name: 'New' },
    ]);
  });

  it('should add only new messages, without the source file ids', async () => {
    const { service, insert } = build({ knownMessageIds: ['a'] });

    await service.write(scope, {
      thread: { title: 'T', messages: [message('a'), message('b')] as never },
    });

    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({
        id: 'b',
        threadId: 'thread',
        workspaceId: scope.workspaceId,
      }),
    ]);
    expect(insert.mock.calls[1][1]).toEqual([
      expect.objectContaining({ id: 'part-b', messageId: 'b', fileId: null }),
    ]);
  });

  it('should refuse a project that is not in the workspace', async () => {
    const { service } = build({ projectExists: false });

    await expect(service.write(scope, { people: [] })).rejects.toThrow(
      'Project not found',
    );
  });
});
