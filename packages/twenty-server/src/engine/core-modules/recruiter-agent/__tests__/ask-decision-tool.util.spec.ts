import {
  askDecisionSchema,
  runAskDecision,
} from 'src/engine/core-modules/recruiter-agent/utils/ask-decision-tool.util';

const input = askDecisionSchema.parse({
  items: [
    { id: 'a', facts: 'Facts about a' },
    { id: 'b', facts: 'Facts about b' },
  ],
  questions: [
    { type: 'yes_no', key: 'due', question: 'Is anything due?' },
    {
      type: 'choice',
      key: 'who',
      question: 'Who is next?',
      options: [
        { name: 'us', meaning: 'We owe something' },
        { name: 'them', meaning: 'They owe something' },
      ],
    },
    {
      type: 'score',
      key: 'urgency',
      question: 'How urgent?',
      levels: ['can wait', 'this week', 'today'],
    },
  ],
});

const answers = {
  due: { type: 'boolean' as const, probability: 0.934 },
  who: {
    type: 'choice' as const,
    choice: 'us',
    probabilities: { us: 0.8, them: 0.2 },
  },
  urgency: { type: 'score' as const, score: 1.5, probabilities: {} },
};

describe('ask_decision', () => {
  it('should ask every question about each item and keep the probabilities', async () => {
    const evaluate = jest.fn().mockResolvedValue({ model: 'm', answers });
    const output = await runAskDecision({ input, evaluate });

    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(evaluate.mock.calls[0][0]).toEqual({
      state: 'Facts about a',
      questions: {
        due: {
          type: 'boolean',
          instructions: 'Is anything due?',
          criteria: { true: 'Yes', false: 'No' },
        },
        who: {
          type: 'choice',
          instructions: 'Who is next?',
          criteria: { us: 'We owe something', them: 'They owe something' },
        },
        urgency: {
          type: 'score',
          instructions: 'How urgent?',
          criteria: ['can wait', 'this week', 'today'],
        },
      },
    });
    expect(output).toMatchObject({
      success: true,
      result: {
        items: [
          {
            id: 'a',
            answers: {
              due: { probabilityOfYes: 0.93 },
              who: { choice: 'us', probability: 0.8 },
              urgency: { level: 2.5 },
            },
          },
          { id: 'b' },
        ],
      },
    });
  });

  it('should report a missing answer or a failed item as unanswered', async () => {
    const evaluate = jest
      .fn()
      .mockResolvedValueOnce({ model: 'm', answers: { due: answers.due } })
      .mockRejectedValueOnce(new Error('timeout'));
    const output = await runAskDecision({ input, evaluate });

    expect(output).toMatchObject({
      success: true,
      result: {
        items: [
          { id: 'a', unanswered: ['who', 'urgency'] },
          { id: 'b', answers: {}, unanswered: ['due', 'who', 'urgency'] },
        ],
      },
    });
    expect(output.message).toContain('0 of 2');
  });

  it('should fail when the model answered nothing', async () => {
    const evaluate = jest.fn().mockRejectedValue(new Error('no credit'));

    await expect(runAskDecision({ input, evaluate })).resolves.toMatchObject({
      success: false,
      error: 'no credit',
    });
  });

  it('should use Gemini Decision when asked to', async () => {
    const evaluate = jest.fn().mockResolvedValue({ model: 'm', answers });

    await runAskDecision({
      input: { ...input, model: 'gemini' },
      evaluate,
    });

    expect(evaluate.mock.calls[0][0].model).toBe('google/gemini-decision-2');
  });

  it('should refuse two items or questions with the same name', () => {
    expect(
      askDecisionSchema.safeParse({
        ...input,
        items: [input.items[0], input.items[0]],
      }).success,
    ).toBe(false);
    expect(
      askDecisionSchema.safeParse({
        ...input,
        questions: [input.questions[0], input.questions[0]],
      }).success,
    ).toBe(false);
  });
});
