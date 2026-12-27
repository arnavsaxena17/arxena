import { type DataSource } from 'typeorm';

import { type SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { ProjectFactsService } from 'src/engine/metadata-modules/ai/ai-chat/services/project-facts.service';

const describeWithMessages = async (messages: object[]) => {
  const service = new ProjectFactsService(
    {
      query: jest.fn(async (sql: string) =>
        sql.includes('AS "isFromClient"') ? messages : [],
      ),
    } as unknown as DataSource,
    {} as SourcingLedgerService,
  );

  const parts = await service.describe({
    workspaceId: 'workspace-1',
    schema: 'workspace_1',
    projectId: 'project-1',
  });

  return parts.join('\n\n');
};

describe('ProjectFactsService client chat', () => {
  it('should show what the client was told, oldest first', async () => {
    const facts = await describeWithMessages([
      {
        message: 'The team has it and\nwill come back to you here.',
        isFromClient: false,
        createdAt: new Date('2026-12-26T16:39:44Z'),
      },
      {
        message: 'Here is the JD',
        isFromClient: true,
        createdAt: new Date('2026-12-26T16:38:00Z'),
      },
    ]);

    expect(facts).toContain(
      '- 2026-12-26T16:38Z client: Here is the JD\n- 2026-12-26T16:39Z us: The team has it and will come back to you here.',
    );
  });

  it('should leave the client chat out when there is none', async () => {
    expect(await describeWithMessages([])).not.toContain('client chat');
  });
});
