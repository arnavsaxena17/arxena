import { ClientReplyService } from 'src/engine/core-modules/client-agent/services/client-reply.service';
import { readClientReply } from 'src/engine/core-modules/client-agent/utils/read-client-reply.util';
import { type ReplyCheckInput } from 'src/engine/core-modules/reply-check/types/reply-check.type';

const text = (id: string, textContent: string) => ({
  id,
  type: 'text',
  textContent,
  toolOutput: null,
});
const tool = (id: string) => ({
  id,
  type: 'tool-save_note',
  textContent: null,
  toolOutput: { saved: true },
});

describe('readClientReply', () => {
  it('should leave out what the model wrote between its tool calls', () => {
    const reply = readClientReply('message-1', [
      text('1', 'Let me save that'),
      tool('2'),
      text('3', 'Thanks, noted.'),
      text('4', 'Anything else?'),
    ]);

    expect(reply.text).toBe('Thanks, noted.\n\nAnything else?');
    expect(reply.textPartIds).toEqual(['3', '4']);
    expect(reply.toolResults).toEqual(['save_note: {"saved":true}']);
  });

  it('should use the last text when nothing follows the last tool call', () => {
    expect(
      readClientReply('message-1', [
        text('1', 'Let me look'),
        tool('2'),
        text('3', 'Two people fit.'),
        tool('4'),
      ]).text,
    ).toBe('Two people fit.');
  });
});

describe('ClientReplyService', () => {
  const setup = (improve: (input: ReplyCheckInput) => Promise<string>) => {
    const query = jest.fn().mockResolvedValue([]);
    const generateText = jest.fn().mockResolvedValue({ text: 'Rewritten' });
    const claimed = new Set<string>();
    const service = new ClientReplyService(
      { query } as never,
      {
        setIfAbsent: async (key: string) =>
          claimed.has(key) ? false : Boolean(claimed.add(key)),
      } as never,
      {
        // Newest first, as the log returns them
        findClientMessages: async () => [
          { direction: 'in', body: 'Any news?' },
          { direction: 'out', body: 'We have started.' },
        ],
      } as never,
      { improve } as never,
      {
        resolveModelForAgentInWorkspace: async () => ({
          model: 'model',
          modelId: 'model-id',
        }),
      } as never,
      { generateText } as never,
    );
    const run = () =>
      service.improve({
        workspace: { id: 'workspace-1', smartModel: 'smart' } as never,
        phoneE164: '+15550100',
        reply: readClientReply('message-1', [tool('1'), text('2', 'Draft')]),
      });

    return { service, query, generateText, run };
  };

  it('should let only one waiting message send a reply', async () => {
    const { service } = setup(async ({ draft }) => draft);

    await expect(service.claim('message-1')).resolves.toBe(true);
    await expect(service.claim('message-1')).resolves.toBe(false);
  });

  it('should leave the thread alone when the draft is good', async () => {
    const { run, query } = setup(async ({ draft }) => draft);

    await expect(run()).resolves.toBe('Draft');
    expect(query).not.toHaveBeenCalled();
  });

  it('should write again without tools, note last, and save what was sent', async () => {
    const { run, query, generateText } = setup(({ write }) =>
      write({ kind: 'restart', note: 'NOTE' }),
    );

    await expect(run()).resolves.toBe('Rewritten');

    const { options } = generateText.mock.calls[0][0];

    expect(options.tools).toBeUndefined();
    expect(options.prompt).toMatch(
      /You: We have started\.\nClient: Any news\?[\s\S]*save_note[\s\S]*NOTE$/,
    );
    expect(options.prompt).not.toContain('Draft');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE core."agentMessagePart"'),
      ['2', 'Rewritten', ['2']],
    );
  });
});
