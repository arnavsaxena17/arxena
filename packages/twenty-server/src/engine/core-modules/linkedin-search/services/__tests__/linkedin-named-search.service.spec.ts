import {
  LinkedinNamedSearchService,
  LinkedinUnknownNameError,
} from 'src/engine/core-modules/linkedin-search/services/linkedin-named-search.service';

const KNOWN: Record<string, { id: string; title: string }> = {
  Pune: { id: '114', title: 'Pune, Maharashtra, India' },
  Acme: { id: '900', title: 'Acme Ltd' },
};

const buildService = () => {
  const search = {
    searchPeopleAuto: jest.fn(async (_request: unknown) => ({ items: [] })),
    searchCompaniesAuto: jest.fn(async (_request: unknown) => ({ items: [] })),
  };
  // Drops a name it does not know, as the real resolver does
  const resolver = {
    resolveParameterIds: jest.fn(async (names: Record<string, string[]>) => {
      const [[kind, [name]]] = Object.entries(names);
      const match = KNOWN[name];

      return match === undefined
        ? { [kind]: [] }
        : { [kind]: [match.id], [`${kind}_display`]: [match] };
    }),
  };

  return {
    service: new LinkedinNamedSearchService(search as never, resolver as never),
    search,
    resolver,
  };
};

const base = {
  accountId: 'account-1',
  mode: 'sales_navigator' as const,
  category: 'people' as const,
};

describe('LinkedinNamedSearchService', () => {
  it('should turn names into ids and report what they became', async () => {
    const { service, search } = buildService();

    const result = await service.search({
      ...base,
      searchParameters: {
        role: { include: ['Plant Head'] },
        location: { include: ['Pune', '42'] },
        company: { exclude: ['Acme'] },
      },
    });

    expect(search.searchPeopleAuto).toHaveBeenCalledWith(
      expect.objectContaining({
        searchParameters: {
          role: { include: ['Plant Head'] },
          location: { include: ['114', '42'] },
          company: { exclude: ['900'] },
        },
      }),
    );
    expect(result.resolvedNames).toEqual([
      'location "Pune" -> Pune, Maharashtra, India',
      'company "Acme" -> Acme Ltd',
    ]);
  });

  it('should refuse a name LinkedIn does not know before searching', async () => {
    const { service, search } = buildService();

    const promise = service.search({
      ...base,
      searchParameters: { location: { include: ['Pune', 'Atlantis'] } },
    });

    await expect(promise).rejects.toBeInstanceOf(LinkedinUnknownNameError);
    await expect(promise).rejects.toThrow('location "Atlantis"');
    expect(search.searchPeopleAuto).not.toHaveBeenCalled();
  });

  it('should resolve recruiter places and leave keyword companies alone', async () => {
    const { service, search, resolver } = buildService();

    await service.search({
      ...base,
      mode: 'recruiter',
      searchParameters: {
        location: [{ id: 'Pune', scope: 'CURRENT' }],
        company: [{ keywords: 'Acme', priority: 'DOESNT_HAVE' }],
      },
    });

    expect(resolver.resolveParameterIds).toHaveBeenCalledTimes(1);
    expect(search.searchPeopleAuto).toHaveBeenCalledWith(
      expect.objectContaining({
        searchParameters: {
          location: [{ id: '114', scope: 'CURRENT' }],
          company: [{ keywords: 'Acme', priority: 'DOESNT_HAVE' }],
        },
      }),
    );
  });
});
