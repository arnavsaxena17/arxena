import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';

describe('findPersonIdsByPhone', () => {
  it('should skip deleted people for both primary and additional phones', async () => {
    const runQuery = jest.fn().mockResolvedValue([]);

    await findPersonIdsByPhone({
      runQuery,
      schema: 'workspace_test',
      phone: '919876543210',
    });

    const sql = (runQuery.mock.calls[0][0] as string).replace(/\s+/g, ' ');

    // The parentheses matter: without them the OR lets deleted people through
    expect(sql).toMatch(
      /WHERE person\."deletedAt" IS NULL AND \(.+ OR .+\)$/,
    );
  });
});
