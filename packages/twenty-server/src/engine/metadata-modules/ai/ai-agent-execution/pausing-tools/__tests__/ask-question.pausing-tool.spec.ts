import { normalizeAskQuestionInput } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/normalize-ask-question-input.util';
import {
  ASK_QUESTION_PAUSING_TOOL,
  ASK_QUESTION_TOOL_NAME,
  createAskQuestionTool,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/ask-question.pausing-tool';

const parseDraft = (draft: Record<string, unknown>) =>
  createAskQuestionTool().inputSchema.parse(draft);

describe('ask_question tool', () => {
  it('is named ask_question (singular)', () => {
    expect(ASK_QUESTION_TOOL_NAME).toBe('ask_question');
  });

  it('execute echoes the question with a pending status', async () => {
    const tool = createAskQuestionTool();
    const question = {
      header: 'Email type',
      question: 'What type of email?',
      options: [{ label: 'Welcome' }, { label: 'Offer' }],
    };

    const output = await tool.execute(parseDraft(question));

    expect(output).toEqual({
      success: true,
      message: expect.any(String),
      result: { question, status: 'pending' },
    });
  });

  it('accepts one option, so a near-miss question is not lost', () => {
    const result = createAskQuestionTool().inputSchema.safeParse({
      header: 'h',
      question: 'q',
      options: [{ label: 'only one' }],
    });

    expect(result.success).toBe(true);
  });

  it('fills a missing label from the description instead of failing', async () => {
    const tool = createAskQuestionTool();
    const input = parseDraft({
      header: 'Company fetch',
      question: 'Which budget?',
      options: [
        {
          description: 'Fetch all ~372 records (~$0.74).',
          isRecommended: true,
        },
        { label: 'Refine query first' },
      ],
    });

    const output = await tool.execute(input);

    expect(output.result.question.options[0].label).toBe(
      'Fetch all ~372 records',
    );
    expect(output.result.question.options[1].label).toBe('Refine query first');
  });

  it('rejects zero options', () => {
    const result = createAskQuestionTool().inputSchema.safeParse({
      header: 'h',
      question: 'q',
      options: [],
    });

    expect(result.success).toBe(false);
  });

  it('rejects more than four options', () => {
    const result = createAskQuestionTool().inputSchema.safeParse({
      header: 'h',
      question: 'q',
      options: [
        { label: 'a' },
        { label: 'b' },
        { label: 'c' },
        { label: 'd' },
        { label: 'e' },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('keeps only the first recommended option', () => {
    const normalized = normalizeAskQuestionInput(
      parseDraft({
        header: 'h',
        question: 'q',
        options: [
          { label: 'a', isRecommended: true },
          { label: 'b', isRecommended: true },
        ],
      }),
    );

    expect(normalized.options.map((option) => option.isRecommended)).toEqual([
      true,
      false,
    ]);
  });

  it('keeps the free-text hints the front card reads', () => {
    const normalized = normalizeAskQuestionInput(
      parseDraft({
        header: 'Budget',
        question: 'What budget?',
        options: [{ label: 'a' }, { label: 'b' }],
        allowFreeText: true,
        freeTextHint: '₹500-800 Cr, FY25',
      }),
    );

    expect(normalized.allowFreeText).toBe(true);
    expect(normalized.freeTextHint).toBe('₹500-800 Cr, FY25');
  });

  it('reads back a stored question whose options had no label', () => {
    // The part keeps the model's raw input, so an option repaired on the way
    // in must still parse when the answer comes back.
    const storedInput = {
      header: 'Start chats',
      question: 'Start chats for all five?',
      options: [
        {
          description: 'The candidate chat writes the introduction itself.',
          isRecommended: true,
        },
        { label: 'Yes, message all five' },
      ],
    };

    const parsed = ASK_QUESTION_PAUSING_TOOL.parseCall(storedInput, null);

    expect(parsed).not.toBeNull();
    expect(
      parsed?.validate({ selectedOptionIndices: [1] }).isValid,
    ).toBe(true);
  });
});
