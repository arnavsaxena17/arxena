import {
  decodeSourcingCursor,
  encodeSourcingCursor,
} from 'src/engine/core-modules/sourcing/utils/sourcing-cursor.util';

describe('sourcing cursor', () => {
  it('should round-trip the state', () => {
    const state = {
      source: 'harvest',
      entity: 'people' as const,
      query: { filters: { currentJobTitles: ['CEO'] } },
      pageToken: 3,
      fetchedSoFar: 50,
    };

    expect(decodeSourcingCursor(encodeSourcingCursor(state))).toEqual(state);
  });

  it('should reject a string it did not write', () => {
    expect(decodeSourcingCursor('abc')).toBeUndefined();
    expect(
      decodeSourcingCursor(
        Buffer.from(JSON.stringify({ source: 'x' })).toString('base64url'),
      ),
    ).toBeUndefined();
  });
});
