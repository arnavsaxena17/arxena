import {
  applyOutreachSortLevel,
  sortOutreachRows,
} from '@/outreach-home/utils/outreachTableSort';

type Row = { name: string; city: string | null; score: number | null };

const columns = [
  { id: 'name', sortValue: (row: Row) => row.name },
  { id: 'city', sortValue: (row: Row) => row.city },
  { id: 'score', sortValue: (row: Row) => row.score },
];

const rows: Row[] = [
  { name: 'Ada', city: 'Pune', score: 9 },
  { name: 'Ben', city: null, score: 100 },
  { name: 'Cy', city: 'Agra', score: null },
  { name: 'Di', city: 'pune', score: 88 },
];

const sortNames = (sortLevels: Parameters<typeof sortOutreachRows>[2]) =>
  sortOutreachRows(rows, columns, sortLevels).map((row) => row.name);

describe('outreach table sort', () => {
  it('should keep empty values last in both directions', () => {
    expect(sortNames([{ columnId: 'score', direction: 'asc' }])).toEqual([
      'Ada',
      'Di',
      'Ben',
      'Cy',
    ]);
    expect(sortNames([{ columnId: 'score', direction: 'desc' }])).toEqual([
      'Ben',
      'Di',
      'Ada',
      'Cy',
    ]);
  });

  it('should break ties with the next level', () => {
    expect(
      sortNames([
        { columnId: 'city', direction: 'asc' },
        { columnId: 'score', direction: 'desc' },
      ]),
    ).toEqual(['Cy', 'Di', 'Ada', 'Ben']);
  });

  it('should add, turn around or replace a level', () => {
    const city = { columnId: 'city', direction: 'asc' } as const;
    const score = { columnId: 'score', direction: 'asc' } as const;

    expect(applyOutreachSortLevel([city], score, { keepOthers: true })).toEqual(
      [city, score],
    );
    expect(
      applyOutreachSortLevel(
        [city, score],
        { ...city, direction: 'desc' },
        { keepOthers: true },
      ),
    ).toEqual([{ ...city, direction: 'desc' }, score]);
    expect(
      applyOutreachSortLevel([city], score, { keepOthers: false }),
    ).toEqual([score]);
  });
});
