import { buildPassthroughMeteredLlm } from 'src/engine/core-modules/metered-llm/__tests__/passthrough-metered-llm';
import { ReplyCheckService } from 'src/engine/core-modules/reply-check/reply-check.service';
import {
  type ReplyAttempt,
  type ReplyCheckLane,
  type ReplyCheckMode,
} from 'src/engine/core-modules/reply-check/types/reply-check.type';

const flushBackgroundCheck = () =>
  new Promise((resolve) => setImmediate(resolve));

// One entry per check, each a probability for `machine_text`
const setup = ({
  mode = 'rewrite',
  lane = 'candidate',
  probabilities = [],
  replies = [],
}: {
  mode?: ReplyCheckMode;
  lane?: ReplyCheckLane;
  probabilities?: number[];
  replies?: (string | Error)[];
}) => {
  const evaluate = jest.fn(async (_request: unknown) => ({
    answers: {
      machine_text: {
        type: 'boolean',
        probability: probabilities.shift() ?? 0,
      },
      repeats: { type: 'boolean', probability: 0.1 },
    },
  }));
  const write = jest.fn(async (_attempt: ReplyAttempt) => {
    const reply = replies.shift() ?? '';

    if (reply instanceof Error) {
      throw reply;
    }

    return reply;
  });
  const service = new ReplyCheckService(
    { isConfigured: () => true, evaluate } as never,
    buildPassthroughMeteredLlm(),
    { get: () => mode } as never,
  );
  const improve = (draft = 'first draft') =>
    service.improve({
      workspaceId: 'workspace-1',
      lane,
      draft,
      getConversation: () =>
        Array.from({ length: 20 }, (_, index) => ({
          from: 'them' as const,
          text: `message ${index}`,
        })),
      write,
    });

  return { evaluate, write, improve };
};

describe('ReplyCheckService', () => {
  it('should send a good draft unchanged after one check', async () => {
    const { improve, evaluate, write } = setup({ probabilities: [0.49] });

    await expect(improve()).resolves.toBe('first draft');
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it('should judge the draft against the last 12 messages', async () => {
    const { improve, evaluate } = setup({});

    await improve();

    const { state } = evaluate.mock.calls[0][0] as {
      state: { draft: string; conversation: { text: string }[] };
    };

    expect(state.draft).toBe('first draft');
    expect(state.conversation).toHaveLength(12);
    expect(state.conversation.at(-1)?.text).toBe('message 19');
  });

  it('should show the model its draft and the problem on the second attempt', async () => {
    const { improve, write } = setup({
      probabilities: [0.9, 0.7],
      replies: ['second draft'],
    });

    await expect(improve()).resolves.toBe('second draft');
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({
      kind: 'revise',
      draft: 'first draft',
      note: expect.stringContaining('text meant for software'),
    });
  });

  it('should start again without the drafts on the third attempt and send it whatever the check says', async () => {
    const { improve, write } = setup({
      probabilities: [0.9, 0.9, 0.99],
      replies: ['second draft', 'third draft'],
    });

    await expect(improve()).resolves.toBe('third draft');
    expect(write).toHaveBeenCalledTimes(2);

    const restart = write.mock.calls[1][0];

    expect(restart.kind).toBe('restart');
    expect(restart.note).toContain('text meant for software');
    expect(restart.note).not.toContain('{{');
    expect(JSON.stringify(restart)).not.toMatch(/first draft|second draft/);
  });

  it.each([
    ['fails', new Error('model down')],
    ['is empty', ''],
    ['chooses silence', '#DONTRESPOND#'],
  ])(
    'should send the second attempt when the third %s',
    async (_, thirdReply) => {
      const { improve } = setup({
        probabilities: [0.9, 0.9],
        replies: ['second draft', thirdReply],
      });

      await expect(improve()).resolves.toBe('second draft');
    },
  );

  it('should send the first draft when no other attempt works', async () => {
    const { improve } = setup({
      probabilities: [0.9],
      replies: [new Error('model down'), new Error('model down')],
    });

    await expect(improve()).resolves.toBe('first draft');
  });

  it.each([
    ['candidate', true],
    ['client', false],
  ] as const)(
    'should ask whether a %s draft sounds like someone other than the recruiter: %s',
    async (lane, isAsked) => {
      const { improve, evaluate } = setup({ lane });

      await improve();

      const { questions } = evaluate.mock.calls[0][0] as {
        questions: Record<string, unknown>;
      };

      expect('not_the_recruiter' in questions).toBe(isAsked);
      expect(questions).toHaveProperty('machine_text');
    },
  );

  it('should send the draft when the check fails', async () => {
    const { improve, evaluate, write } = setup({});

    evaluate.mockRejectedValue(new Error('decisions down'));

    await expect(improve()).resolves.toBe('first draft');
    expect(write).not.toHaveBeenCalled();
  });

  it('should send the draft when the check takes longer than five seconds', async () => {
    jest.useFakeTimers();

    try {
      const { improve, evaluate } = setup({});

      evaluate.mockReturnValue(new Promise(() => undefined));

      const sent = improve();

      await jest.advanceTimersByTimeAsync(5_000);
      await expect(sent).resolves.toBe('first draft');
    } finally {
      jest.useRealTimers();
    }
  });

  it('should only record the problem in log mode', async () => {
    const { improve, evaluate, write } = setup({
      mode: 'log',
      probabilities: [0.99],
    });

    await expect(improve()).resolves.toBe('first draft');
    await flushBackgroundCheck();
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['the check is off', 'off', 'first draft'],
    ['the model chose not to reply', 'rewrite', '#DONTRESPOND#'],
    ['there is no text', 'rewrite', ''],
  ] as const)('should ask nothing when %s', async (_, mode, draft) => {
    const { improve, evaluate } = setup({ mode });

    await expect(improve(draft)).resolves.toBe(draft);
    await flushBackgroundCheck();
    expect(evaluate).not.toHaveBeenCalled();
  });
});
