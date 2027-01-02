import { type StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { type OutreachCacheRealtimeService } from 'src/engine/core-modules/outreach-command/services/outreach-cache-realtime.service';
import { OutreachCommandMaterializeService } from 'src/engine/core-modules/outreach-command/services/outreach-command-materialize.service';

describe('OutreachCommandMaterializeService.applyCandidateEvent', () => {
  const sendWhatsapp = async (candidateFlags: Record<string, boolean>) => {
    const executeGraphQL = jest.fn().mockResolvedValue({
      data: {
        data: {
          candidates: {
            edges: [{ node: { id: 'c1', projectId: 'p1', candidateFlags } }],
          },
        },
      },
    });
    const service = new OutreachCommandMaterializeService(
      { executeGraphQL } as unknown as StaticGraphQLService,
      {
        notifyProjectCacheUpdated: jest.fn(),
      } as unknown as OutreachCacheRealtimeService,
    );

    await service.applyCandidateEvent({
      candidateId: 'c1',
      event: 'outbound_message',
      apiToken: 'token',
      messagingChannel: 'whatsapp-official',
    });

    return executeGraphQL.mock.calls
      .map(([, variables]) => variables)
      .find((variables) => variables?.idToUpdate === 'c1')?.input;
  };

  it('should record the contact but no sequencer stage when only the bot is chatting', async () => {
    const input = await sendWhatsapp({ startChat: true });

    expect(input).not.toHaveProperty('outreachSequenceStage');
    expect(input).toHaveProperty('outreachAnalytics');
  });

  it('should set the stage when the sequencer was started', async () => {
    const input = await sendWhatsapp({ startChat: true, startOutreach: true });

    expect(input.outreachSequenceStage).toBe('WHATSAPP_SENT');
  });
});
