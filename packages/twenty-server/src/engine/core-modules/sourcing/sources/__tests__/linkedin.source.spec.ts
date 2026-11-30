import { LinkedinSearchModeUnavailableError } from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-mode.util';
import { LinkedinSource } from 'src/engine/core-modules/sourcing/sources/linkedin.source';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

const response = {
  object: 'LinkedinSearch',
  items: [
    {
      id: 'member-1',
      name: 'Asha Rao',
      headline: 'CEO at Acme',
      location: 'Mumbai',
      public_profile_url: 'https://www.linkedin.com/in/asha-rao',
      current_positions: [{ role: 'CEO', company: 'Acme' }],
    },
  ],
  config: { params: { category: 'people', keywords: 'ceo' } },
  paging: { start: 0, page_count: 1, total_count: 1805 },
  cursor: 'next-cursor',
};

const buildSource = (
  account: { accountId: string } | null = {
    accountId: 'acc-1',
  },
) => {
  const linkedInSearchService = {
    resolveSearchMode: jest.fn(async () => ({
      accountId: 'acc-1',
      mode: 'sales_navigator',
      availability: { known: true, available: [], defaultMode: 'classic' },
    })),
    searchPeopleAuto: jest.fn(async () => response),
    searchCompaniesAuto: jest.fn(async () => response),
    searchWithCursor: jest.fn(async () => ({ ...response, cursor: null })),
    searchFromUrl: jest.fn(async () => response),
  };
  const resolver = { resolveForMember: jest.fn(async () => account) };

  return {
    source: new LinkedinSource(
      linkedInSearchService as never,
      resolver as never,
    ),
    linkedInSearchService,
    resolver,
  };
};

const request = {
  entity: 'people' as const,
  query: { keywords: 'ceo' },
  limit: 25,
  context: {
    workspaceId: 'workspace-1',
    workspaceMemberId: 'member-1',
    projectId: 'project-1',
  },
};

describe('LinkedinSource', () => {
  it('should search in the seat-resolved mode and normalise the rows', async () => {
    const { source, linkedInSearchService, resolver } = buildSource();

    const page = await source.fetchPage(request);

    expect(resolver.resolveForMember).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
    });
    expect(linkedInSearchService.searchPeopleAuto).toHaveBeenCalledWith({
      accountId: 'acc-1',
      mode: 'sales_navigator',
      searchParameters: { keywords: 'ceo' },
      limit: 25,
    });
    expect(page.normalized.rows).toHaveLength(1);
    expect(page.normalized.source).toBe('linkedin');
    expect(page.providerTotal).toBe(1805);
    expect(page.nextPageToken).toBe('next-cursor');
    expect(page.variant).toBe('sales_navigator');
  });

  it('should continue from a page token', async () => {
    const { source, linkedInSearchService } = buildSource();

    const page = await source.fetchPage({
      ...request,
      pageToken: 'next-cursor',
      variant: 'sales_navigator',
    });

    expect(linkedInSearchService.searchWithCursor).toHaveBeenCalledWith(
      'next-cursor',
      'acc-1',
      { limit: 25 },
    );
    expect(page.nextPageToken).toBeUndefined();
  });

  it('should refuse when no account is connected', async () => {
    const { source } = buildSource(null);

    await expect(source.fetchPage(request)).rejects.toBeInstanceOf(
      SourcingQueryRefusedError,
    );
  });

  it('should turn a missing seat into a fixable refusal', async () => {
    const { source, linkedInSearchService } = buildSource();

    linkedInSearchService.resolveSearchMode.mockRejectedValueOnce(
      new LinkedinSearchModeUnavailableError('no recruiter seat'),
    );

    await expect(
      source.fetchPage({ ...request, variant: 'recruiter' }),
    ).rejects.toThrow('no recruiter seat');
  });
});
