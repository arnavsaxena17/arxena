import { compileShardFilter } from 'src/engine/core-modules/bright-data/ludicrous/utils/bright-data-ludicrous-shard-compiler.util';

describe('a generic title with the specialty on the profile', () => {
  it('should require any specialty word in the profile text for a people slice', () => {
    const { query } = compileShardFilter({
      entity: 'people',
      filter: {
        titles: ['consultant physician'],
        cities: ['Mumbai'],
        specialtiesAny: ['nephrology', 'nephrologist'],
      },
    });

    const serialized = JSON.stringify(query);

    expect(serialized).toContain('"about"');
    expect(serialized).toContain('"all_text"');
    expect(serialized).toContain('nephrologist');
  });
});
