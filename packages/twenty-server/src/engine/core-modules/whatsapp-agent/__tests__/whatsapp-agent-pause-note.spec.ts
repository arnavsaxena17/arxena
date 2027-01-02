import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

const pauseFor = async (textContent: string | null, hasMessage = true) => {
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('"activeStreamId"')) {
      return [{ activeStreamId: null }];
    }
    if (sql.includes('wait_for_duration')) {
      const resumeAt = new Date(Date.now() + 120_000).toISOString();

      return [{ toolOutput: { result: { wait: { type: 'TIME', resumeAt } } } }];
    }
    if (sql.includes('"toolCallId"') && params?.[1]) {
      return [];
    }
    if (sql.includes('FROM core."agentMessagePart"')) {
      return [{ type: 'text', textContent, toolOutput: null }];
    }
    if (sql.includes('FROM core."agentMessage"')) {
      return hasMessage ? [{ id: 'assistant-message-id' }] : [];
    }

    return [{ pendingToolCallId: 'wait-call' }];
  });
  // Only the data source (13th) is used here
  const dependencies = Array.from({ length: 14 }, (_, index) =>
    index === 12 ? { query } : {},
  );
  const service = new (WhatsappAgentService as never as new (
    ...args: unknown[]
  ) => {
    waitForReply: (input: {
      threadId: string;
      since: Date;
    }) => Promise<{ kind: string; text: string }>;
  })(...dependencies);
  const pending = service.waitForReply({
    threadId: 'thread-id',
    since: new Date(),
  });

  await jest.advanceTimersByTimeAsync(2000);

  return pending;
};

describe('WhatsappAgentService when the agent pauses', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([true, false])(
    'should tell the recruiter when the agent wrote nothing (saved message: %s)',
    async (hasMessage) => {
      const outcome = await pauseFor(null, hasMessage);

      expect(outcome.kind).toBe('waiting');
      expect(outcome.text).toBe(
        'Still working on this. I will check again in about 2 minutes.',
      );
    },
  );

  it("should keep the agent's own line", async () => {
    expect((await pauseFor('4 of 10 are out.')).text).toBe('4 of 10 are out.');
  });
});
