import { normalizeOrderByDirections } from 'src/engine/core-modules/record-crud/utils/normalize-order-by-directions.util';

describe('normalizeOrderByDirections', () => {
  it.each([
    [[{ createdAt: 'desc' }], [{ createdAt: 'DescNullsLast' }]],
    [[{ name: 'ASC' }], [{ name: 'AscNullsFirst' }]],
    [
      [{ name: { firstName: 'asc' } }],
      [{ name: { firstName: 'AscNullsFirst' } }],
    ],
    [[{ dueAt: 'AscNullsLast' }], [{ dueAt: 'AscNullsLast' }]],
    [[{ dueAt: 'newest' }], [{ dueAt: 'newest' }]],
    [undefined, undefined],
  ])('should turn %j into %j', (orderBy, expected) => {
    expect(normalizeOrderByDirections(orderBy)).toEqual(expected);
  });
});
