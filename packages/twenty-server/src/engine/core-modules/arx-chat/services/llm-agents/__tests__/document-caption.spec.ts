import { CandidateEngagementArx } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement';
import { ChatControls } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/chat-controls';
import { OpenAIArxMultiStepClient } from 'src/engine/core-modules/arx-chat/services/llm-agents/arx-multi-step-client';
import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { type ReplyCheckInput } from 'src/engine/core-modules/reply-check/types/reply-check.type';
import { registerReplyCheck } from 'src/engine/core-modules/reply-check/utils/reply-check-registry.util';

// A model that only calls send_document writes no text. The lane used to fail
// the turn with "produced no message" and retry; the caption is the message.
describe('OpenAIArxMultiStepClient.getDocumentCaption', () => {
  const client = new OpenAIArxMultiStepClient(
    {} as never,
    {} as never,
    {} as never,
  ) as never as {
    getDocumentCaption: (message: unknown) => string;
  };

  it('returns the caption passed to send_document', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [
          {
            function: {
              name: 'send_document',
              arguments: JSON.stringify({ caption: 'Your offer letter' }),
            },
          },
        ],
      }),
    ).toBe('Your offer letter');
  });

  it('falls back to a default caption when send_document has none', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [
          { function: { name: 'send_document', arguments: '{}' } },
        ],
      }),
    ).toBe('Sharing the document');
  });

  it('returns an empty string when no document was sent', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [{ function: { name: 'share_jd', arguments: '{}' } }],
      }),
    ).toBe('');
  });
});

describe('OpenAIArxMultiStepClient.createCompletion', () => {
  const call = (id: string, name = 'share_jd') => ({
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }],
  });
  const reply = { role: 'assistant', content: 'Sent you the JD' };
  const system = { role: 'system', content: 'current stage prompt' };
  const earlier = { role: 'user', content: 'What is the role?' };
  const create = jest.fn();
  const shareJd = jest.fn();
  let send: jest.SpyInstance;

  const run = () => {
    const client = new OpenAIArxMultiStepClient(
      {} as never,
      {
        getWorkspaceIdFromToken: async () => 'workspace',
        getWorkspaceChatCompletionClient: async () => ({
          model: 'model',
          client: { complete: create },
        }),
      } as never,
      {} as never,
    );

    return client.createCompletion(
      [earlier] as never,
      {} as never,
      { chatControlType: 'startChat' },
      'token',
    );
  };
  const respond = (...messages: object[]) =>
    messages.forEach((message) =>
      create.mockResolvedValueOnce({ choices: [{ message }] }),
    );
  const savedTurns = () => send.mock.calls[0][3];

  beforeEach(() => {
    create.mockReset();
    shareJd.mockReset().mockResolvedValue('JD shared');
    jest
      .spyOn(CandidateEngagementArx.prototype, 'getSystemPrompt')
      .mockResolvedValue(system.content);
    jest.spyOn(ChatControls.prototype, 'getTools').mockResolvedValue([] as never);
    jest
      .spyOn(ToolCallingAgents.prototype, 'getAvailableFunctions')
      .mockReturnValue({ share_jd: shareJd } as never);
    send = jest
      .spyOn(MessagingControls.prototype, 'sendWhatsappMessageToCandidate')
      .mockResolvedValue({ sent: true });
  });

  afterEach(() => jest.restoreAllMocks());

  it('should send once and pass only this turn when tool calls are nested', async () => {
    respond(call('a'), call('b'), reply);

    await expect(run()).resolves.toEqual({ sent: true });

    expect(create.mock.calls[0][0].messages).toEqual([system, earlier]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(savedTurns()).toMatchObject([
      system,
      call('a'),
      { role: 'tool', tool_call_id: 'a', content: 'JD shared' },
      call('b'),
      { role: 'tool', tool_call_id: 'b', content: 'JD shared' },
      reply,
    ]);
  });

  it('should answer the call and continue when a tool throws', async () => {
    shareJd.mockRejectedValue(new Error('storage down'));
    respond(call('a'), reply);

    await run();

    expect(savedTurns()[2]).toMatchObject({ role: 'tool', tool_call_id: 'a' });
    expect(savedTurns()[2].content).toContain('failed');
  });

  it('should record the tools but message nobody when the follow-up fails', async () => {
    respond(call('a'));
    create.mockRejectedValueOnce(new Error('model down'));

    await expect(run()).resolves.toEqual({ sent: false, reason: 'model down' });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('#DONTRESPOND#');
    expect(savedTurns()).toHaveLength(4);
  });

  describe('when the reply check asks for another try', () => {
    const draft = { role: 'assistant', content: 'BAD DRAFT' };
    const second = { role: 'assistant', content: 'SECOND DRAFT' };
    const improve = jest.fn<Promise<string>, [ReplyCheckInput]>();
    const lastRequest = () => create.mock.calls.at(-1)[0];

    beforeEach(() => {
      improve.mockReset().mockImplementation(async ({ write }) => {
        await write({ kind: 'revise', draft: 'BAD DRAFT', note: 'NOTE 1' });

        return write({ kind: 'restart', note: 'NOTE 2' });
      });
      registerReplyCheck({ improve });
    });

    afterEach(() => registerReplyCheck(null));

    it('should send and save only the last attempt', async () => {
      respond(draft, second, reply);

      await run();

      expect(create.mock.calls[1][0].messages.slice(-2)).toEqual([
        draft,
        { role: 'user', content: 'NOTE 1' },
      ]);
      expect(lastRequest().messages).toEqual([
        system,
        earlier,
        { role: 'user', content: 'NOTE 2' },
      ]);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toBe('Sent you the JD');
      expect(savedTurns()).toMatchObject([system, reply]);
      expect(savedTurns()).toHaveLength(2);
    });

    it('should run no tool again once one has run', async () => {
      respond(call('a'), draft, second, reply);

      await run();

      expect(shareJd).toHaveBeenCalledTimes(1);
      expect(lastRequest().tool_choice).toBe('none');
      expect(savedTurns()).toMatchObject([
        system,
        call('a'),
        { role: 'tool', tool_call_id: 'a' },
        reply,
      ]);
    });

    it('should let a later attempt make the call the draft only wrote about', async () => {
      respond(draft, call('a'), second, reply);

      await run();

      expect(create.mock.calls[1][0].tool_choice).toBe('auto');
      expect(shareJd).toHaveBeenCalledTimes(1);
      expect(lastRequest().tool_choice).toBe('none');
      expect(savedTurns()).toMatchObject([
        system,
        call('a'),
        { role: 'tool', tool_call_id: 'a' },
        reply,
      ]);
      expect(savedTurns()).toHaveLength(4);
    });

    it('should give the check the conversation without the draft', async () => {
      improve.mockImplementation(async ({ draft: text }) => text);
      respond(reply);

      await run();

      expect(await improve.mock.calls[0][0].getConversation()).toEqual([
        { from: 'them', text: 'What is the role?' },
      ]);
      expect(savedTurns()).toMatchObject([system, reply]);
    });
  });

  it('should not show the model filler text for a turn that only called tools', async () => {
    respond(call('a'), reply);

    await run();

    expect(create.mock.calls[1][0].messages[2].content).toBeNull();
  });
});
