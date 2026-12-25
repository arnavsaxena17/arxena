import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { type GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { PersonLinkService } from 'src/modules/person-link/services/person-link.service';
import { type PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';
import { type PersonIdentity } from 'src/modules/person-link/types/person-identity.type';

const authContext = {
  workspace: { id: 'workspace-1' },
} as unknown as WorkspaceAuthContext;

describe('PersonLinkService', () => {
  let rowsByObject: Record<string, { id: string; [key: string]: unknown }[]>;
  let resolveMany: jest.Mock;
  let service: PersonLinkService;

  beforeEach(() => {
    rowsByObject = {};
    resolveMany = jest.fn(
      async ({ identities }: { identities: PersonIdentity[] }) =>
        identities.map((identity) => ({
          outcome: 'created',
          personId: `person of ${identity.name}`,
        })),
    );
    service = new PersonLinkService(
      {
        executeInWorkspaceContext: (callback: () => unknown) => callback(),
        getRepository: async (_workspaceId: string, objectName: string) => ({
          find: async () => rowsByObject[objectName] ?? [],
        }),
      } as unknown as GlobalWorkspaceOrmManager,
      { resolveMany } as unknown as PersonResolverService,
    );
  });

  it('should link every named record that has no person', async () => {
    const records = [
      { name: 'Priya Sharma' },
      { name: '' },
      { name: 'Linked', peopleId: 'person-9' },
      { name: 'Connected', people: { connect: { where: { id: 'x' } } } },
    ];

    await service.linkOnCreate({
      objectName: 'candidate',
      records,
      isUpsert: false,
      authContext,
    });

    expect(records.map((record) => record.peopleId)).toEqual([
      'person of Priya Sharma',
      undefined,
      'person-9',
      undefined,
    ]);
  });

  it('should read a candidate email and phone from otherFields', async () => {
    await service.linkOnCreate({
      objectName: 'candidate',
      records: [
        {
          name: 'Priya',
          projectId: 'project-1',
          otherFields: {
            email_address: 'priya@acme.com',
            phone_number: 9876543210,
            profile_url: 'https://resdex.naukri.com/x',
          },
        },
      ],
      isUpsert: false,
      authContext,
    });

    expect(resolveMany.mock.calls[0][0].identities).toEqual([
      {
        name: 'Priya',
        email: 'priya@acme.com',
        phone: '9876543210',
        linkedinUrl: null,
        companyName: null,
      },
    ]);
  });

  it("should fall back to the project's client company for a client contact", async () => {
    rowsByObject.project = [
      { id: 'project-1', clientCompanyId: 'company-1', companyId: 'company-2' },
    ];
    rowsByObject.company = [{ id: 'company-1', name: 'Acme' }];

    await service.linkOnCreate({
      objectName: 'clientContact',
      records: [{ name: 'Priya', projectId: 'project-1' }],
      isUpsert: false,
      authContext,
    });

    expect(resolveMany.mock.calls[0][0].identities[0]).toMatchObject({
      companyId: 'company-1',
      companyName: 'Acme',
    });
  });

  it('should not touch a stored record that is already linked when upserting', async () => {
    rowsByObject.clientContact = [
      { id: 'contact-1', name: 'Priya', personId: 'person-9' },
    ];
    const record = { id: 'contact-1', name: 'Priya Sharma' };

    await service.linkOnCreate({
      objectName: 'clientContact',
      records: [record],
      isUpsert: true,
      authContext,
    });

    expect(record).not.toHaveProperty('personId');
    expect(resolveMany).not.toHaveBeenCalled();
  });

  it('should link a blank record when it is first named', async () => {
    rowsByObject.clientContact = [
      { id: 'contact-1', name: '', personId: null, companyId: 'company-1' },
    ];
    const data: Record<string, unknown> = { name: 'Priya Sharma' };

    await service.linkOnUpdate({
      objectName: 'clientContact',
      recordId: 'contact-1',
      data,
      authContext,
    });

    expect(data.personId).toBe('person of Priya Sharma');
    expect(resolveMany.mock.calls[0][0].identities[0].companyId).toBe(
      'company-1',
    );
  });

  it.each([
    ['the record already had a name', { name: 'Old' }, { name: 'New' }],
    [
      'the record is already linked',
      { name: '', personId: 'person-9' },
      { name: 'New' },
    ],
    [
      'the person is cleared in the same update',
      { name: '' },
      { name: 'New', personId: null },
    ],
    ['the name does not change', { name: '' }, { clientRole: 'HR' }],
  ])('should not link on update when %s', async (_reason, stored, data) => {
    rowsByObject.clientContact = [{ id: 'contact-1', ...stored }];

    await service.linkOnUpdate({
      objectName: 'clientContact',
      recordId: 'contact-1',
      data,
      authContext,
    });

    expect(resolveMany).not.toHaveBeenCalled();
  });
});
