import { type ActorFromAuthContextService } from 'src/engine/core-modules/actor/services/actor-from-auth-context.service';
import { type CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import { type GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

type StoredPerson = Record<string, unknown> & { id: string };

describe('PersonResolverService', () => {
  let storedPeople: StoredPerson[];
  let insert: jest.Mock;
  let restore: jest.Mock;
  let service: PersonResolverService;

  beforeEach(() => {
    storedPeople = [];
    insert = jest.fn(async (people: StoredPerson[]) => {
      storedPeople.push(...people);
    });
    restore = jest.fn();

    const queryBuilder = {
      orWhere: () => queryBuilder,
      withDeleted: () => queryBuilder,
      orderBy: () => queryBuilder,
      // Gives way to other callers, so an unlocked lookup would overlap with another one
      getMany: async () => {
        const people = [...storedPeople];

        for (let turn = 0; turn < 20; turn++) {
          await Promise.resolve();
        }

        return people;
      },
    };
    let lock: Promise<unknown> = Promise.resolve();

    service = new PersonResolverService(
      {
        executeInWorkspaceContext: (callback: () => unknown) => callback(),
        getRepository: async () => ({
          metadata: { columns: [{ propertyName: 'uniqueStringKey' }] },
          createQueryBuilder: () => queryBuilder,
          maximum: async () => 4,
          insert,
          restore,
        }),
      } as unknown as GlobalWorkspaceOrmManager,
      {
        withLock: (callback: () => Promise<unknown>) => {
          const result = lock.then(callback);

          lock = result.catch(() => undefined);

          return result;
        },
      } as unknown as CacheLockService,
      {
        injectActorFieldsOnCreate: async ({
          records,
        }: {
          records: unknown[];
        }) => records,
      } as unknown as ActorFromAuthContextService,
    );
  });

  const resolve = (
    identities: Parameters<
      PersonResolverService['resolveMany']
    >[0]['identities'],
    shouldWrite = true,
  ) =>
    service.resolveMany({
      workspaceId: 'workspace-1',
      identities,
      shouldWrite,
    });

  it('should create one person for two rows of a batch with the same email', async () => {
    const [first, second] = await resolve([
      { name: 'Priya Sharma', email: 'priya@acme.com' },
      { name: 'Priya S', email: 'PRIYA@acme.com' },
    ]);

    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toHaveLength(1);
    expect(first.outcome).toBe('created');
    expect(second).toEqual({
      outcome: 'matched',
      personId: first.personId,
      reason: 'email',
    });
  });

  it('should create one person when the same contact is added twice at once', async () => {
    const identity = { name: 'Priya Sharma', companyId: 'company-1' };
    const [[first], [second]] = await Promise.all([
      resolve([identity]),
      resolve([identity]),
    ]);

    expect(storedPeople).toHaveLength(1);
    expect(second.personId).toBe(first.personId);
  });

  it('should create the person without the phone when the phone is unusable', async () => {
    await resolve([{ name: 'Priya Sharma', phone: 'View phone number' }]);

    expect(storedPeople[0]).toMatchObject({
      name: { firstName: 'Priya', lastName: 'Sharma' },
    });
    expect(storedPeople[0]).not.toHaveProperty('phones');
  });

  it('should restore a deleted person instead of inserting the same email', async () => {
    storedPeople = [
      {
        id: 'person-1',
        deletedAt: new Date(),
        emails: { primaryEmail: 'priya@acme.com' },
      },
    ];

    expect(await resolve([{ email: 'priya@acme.com' }])).toEqual([
      { outcome: 'restored', personId: 'person-1', reason: 'email' },
    ]);
    expect(restore).toHaveBeenCalledWith('person-1');
    expect(insert).not.toHaveBeenCalled();
  });

  it('should look again when another writer inserts the person first', async () => {
    insert.mockImplementationOnce(async () => {
      storedPeople.push({
        id: 'person-1',
        emails: { primaryEmail: 'priya@acme.com' },
      });
      throw new Error('duplicate key');
    });

    expect(await resolve([{ email: 'priya@acme.com' }])).toEqual([
      { outcome: 'matched', personId: 'person-1', reason: 'email' },
    ]);
  });

  it('should write nothing on a dry run', async () => {
    expect(await resolve([{ name: 'Priya Sharma' }], false)).toMatchObject([
      { outcome: 'created' },
    ]);
    expect(insert).not.toHaveBeenCalled();
  });
});
