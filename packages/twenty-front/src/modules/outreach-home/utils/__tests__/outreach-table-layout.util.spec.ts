import {
  collectRawJsonColumnIds,
  filterOutreachRows,
  hideColumnInLayout,
  readRawJsonCell,
  resolveRawJsonStorageKey,
  reorderColumnInLayout,
  resolveVisibleColumns,
  showColumnInLayout,
} from '@/outreach-home/utils/outreach-table-layout.util';

type Row = { name: string; title: string; location: string };

const columns = [
  { id: 'name', width: 200, sortValue: (row: Row) => row.name },
  { id: 'title', width: 180, sortValue: (row: Row) => row.title },
  {
    id: 'location',
    width: 170,
    sortValue: (row: Row) => row.location,
  },
];

describe('outreach table layout', () => {
  it('should put Chat status beside Outreach stage in layouts saved before it', () => {
    const columns = ['name', 'stage', 'next', 'candConversationStatus'].map(
      (id) => ({ id, width: 150 }),
    );
    const layout = ['name', 'stage', 'next'].map((id, position) => ({
      id,
      isVisible: true,
      size: 100,
      position,
    }));

    expect(
      resolveVisibleColumns(columns, layout).map(({ id, width }) => [
        id,
        width,
      ]),
    ).toEqual([
      ['name', 100],
      ['candConversationStatus', 150],
      ['stage', 100],
      ['next', 100],
    ]);
  });

  it('shows scalar raw json keys and skips objects', () => {
    const rows = [
      {
        otherFields: {
          network_distance: 'DISTANCE_2',
          experience: [{ company: 'Acme' }],
        },
        outreachAnalytics: { lastOutboundMessageKind: 'CONNECTION_NOTE' },
      },
    ];

    expect(collectRawJsonColumnIds(rows)).toEqual([
      'otherFields.networkDistance',
      'outreachAnalytics.lastOutboundMessageKind',
    ]);
    expect(readRawJsonCell(rows[0], 'otherFields.networkDistance')).toBe(
      'DISTANCE_2',
    );
  });

  it('should never show the result set bookkeeping as columns', () => {
    const rows = [
      {
        otherFields: {
          confidence: 'high',
          firstResultSetId: 'bright-data:people:abc',
          resultSetIds: ['bright-data:people:abc'],
        },
      },
    ];

    expect(
      collectRawJsonColumnIds(rows, ['otherFields.firstResultSetId']),
    ).toEqual(['otherFields.confidence']);
  });

  it('should fold snake_case and source-specific spellings into one column', () => {
    const rows = [
      // CRM candidate: snake_case from the profile record
      { otherFields: { inferred_salary: 1200000, notice_period: '30 days' } },
      // Sourced row: camelCase
      { otherFields: { inferredSalary: 900000, noticePeriod: '60 days' } },
      // Bright Data row: its own name for years of experience
      { otherFields: { experienceYears: 7, inferredYearsExperience: 12 } },
      { otherFields: { experienceYears: 4 } },
    ];

    expect(collectRawJsonColumnIds(rows)).toEqual([
      'otherFields.inferredSalary',
      'otherFields.noticePeriod',
      'otherFields.inferredYearsExperience',
    ]);
    expect(readRawJsonCell(rows[0], 'otherFields.inferredSalary')).toBe(
      '1200000',
    );
    // The draft's own key wins over an alias on the same row
    expect(
      readRawJsonCell(rows[2], 'otherFields.inferredYearsExperience'),
    ).toBe('12');
    expect(
      readRawJsonCell(rows[3], 'otherFields.inferredYearsExperience'),
    ).toBe('4');
    expect(resolveRawJsonStorageKey(rows[0], 'otherFields.noticePeriod')).toBe(
      'notice_period',
    );
  });

  it('should drop keys the fixed columns already show', () => {
    const rows = [
      {
        otherFields: {
          full_name: 'Ada Lovelace',
          firstName: 'Ada',
          city: 'London',
          current_company_name: 'Analytical Engines',
          currentCompanyIndustry: 'Computing',
        },
        outreachAnalytics: { v: 2, updatedAt: '2026-01-01', enrolledAt: 'x' },
      },
    ];

    expect(collectRawJsonColumnIds(rows)).toEqual([
      'otherFields.currentCompanyIndustry',
      'outreachAnalytics.enrolledAt',
    ]);
  });

  it('should keep a saved layout column under its folded id', () => {
    expect(collectRawJsonColumnIds([], ['otherFields.fitment_score'])).toEqual([
      'otherFields.fitmentScore',
    ]);
  });

  it('should keep default-hidden columns out until the user adds them', () => {
    const hiddenByDefault = [
      ...columns,
      {
        id: 'otherFields.dataSource',
        width: 160,
        isHiddenByDefault: true,
        sortValue: () => 'resdex_naukri',
      },
    ];
    const rows = [{ name: 'Ada', title: 'VP', location: 'Riyadh' }];

    expect(
      resolveVisibleColumns(hiddenByDefault, null, rows).map(
        (column) => column.id,
      ),
    ).toEqual(['name', 'title', 'location']);

    const shown = showColumnInLayout(
      hiddenByDefault,
      null,
      'otherFields.dataSource',
    );

    expect(
      resolveVisibleColumns(hiddenByDefault, shown, rows).map(
        (column) => column.id,
      ),
    ).toContain('otherFields.dataSource');
  });

  it('hides, reorders, and filters columns', () => {
    const rows = [
      { name: 'Ada', title: 'VP', location: 'Riyadh' },
      { name: 'Grace', title: 'Director', location: 'Dubai' },
    ];
    const hidden = hideColumnInLayout(columns, null, 'title');
    const visible = resolveVisibleColumns(columns, hidden, rows);

    expect(visible.map((column) => column.id)).toEqual(['name', 'location']);

    const reordered = reorderColumnInLayout(columns, null, 'location', 'title');

    expect(
      resolveVisibleColumns(columns, reordered, rows).map(
        (column) => column.id,
      ),
    ).toEqual(['name', 'location', 'title']);

    expect(
      filterOutreachRows(rows, columns, [
        { columnId: 'location', kind: 'values', values: ['Riyadh'] },
        {
          columnId: 'title',
          kind: 'condition',
          operator: 'contains',
          value: 'vp',
        },
      ]),
    ).toEqual([rows[0]]);
  });

  it('hides entirely blank columns until force-shown', () => {
    const rows = [
      { name: 'Ada', title: 'VP', location: '' },
      { name: 'Grace', title: 'Director', location: '' },
    ];

    expect(
      resolveVisibleColumns(columns, null, rows).map((column) => column.id),
    ).toEqual(['name', 'title']);

    const forced = showColumnInLayout(columns, null, 'location');

    expect(
      resolveVisibleColumns(columns, forced, rows).map((column) => column.id),
    ).toEqual(['name', 'title', 'location']);
    expect(forced.find((item) => item.id === 'location')?.forceVisible).toBe(
      true,
    );
  });
});
