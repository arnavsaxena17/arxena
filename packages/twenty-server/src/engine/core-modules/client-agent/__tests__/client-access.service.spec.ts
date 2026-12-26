import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';

const getAccess = (otherFields: Record<string, unknown> | null) => {
  const query = jest.fn(async (sql: string) =>
    sql.includes('company.name') ? [{ name: 'Acme' }] : [{ otherFields }],
  );

  return new ClientAccessService({ query } as never).getAccess({
    workspaceId: '20202020-1c25-4d02-bf25-6aeccf7ea419',
    clientContactId: 'contact-1',
  });
};

describe('ClientAccessService', () => {
  it('should use the defaults when otherFields has no switches', async () => {
    expect(await getAccess(null)).toEqual({
      canViewShortlists: true,
      canGiveFeedback: true,
      canShareRequirements: true,
      hiddenCompanyNames: ['Acme'],
    });
  });

  it('should apply the switches stored in otherFields', async () => {
    expect(
      await getAccess({
        canViewShortlists: false,
        canGiveFeedback: true,
        canShareRequirements: false,
        canSeeEndClient: true,
      }),
    ).toEqual({
      canViewShortlists: false,
      canGiveFeedback: true,
      canShareRequirements: false,
      hiddenCompanyNames: [],
    });
  });

  it('should treat hand-typed text as off', async () => {
    const access = await getAccess({
      canViewShortlists: 'false',
      canSeeEndClient: 'true',
    });

    expect(access.canViewShortlists).toBe(false);
    expect(access.hiddenCompanyNames).toEqual(['Acme']);
  });
});
