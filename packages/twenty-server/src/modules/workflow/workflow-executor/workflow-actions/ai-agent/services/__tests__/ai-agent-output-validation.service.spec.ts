import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { AiAgentOutputValidationService } from 'src/modules/workflow/workflow-executor/workflow-actions/ai-agent/services/ai-agent-output-validation.service';
import { scanOutputFields } from 'src/modules/workflow/workflow-executor/workflow-actions/ai-agent/utils/ai-agent-output-validation.util';

const decisionAnswer = (
  operatorNote: number,
  unresolvedPlaceholder: number,
) => ({
  model: 'typesafe/jev-1.14',
  answers: {
    message__operatorNote: {
      type: 'boolean' as const,
      probability: operatorNote,
    },
    message__unresolvedPlaceholder: {
      type: 'boolean' as const,
      probability: unresolvedPlaceholder,
    },
  },
});

describe('AiAgentOutputValidationService', () => {
  const evaluate = jest.fn();
  const decisionsService = { evaluate } as unknown as DecisionsService;

  const service = new AiAgentOutputValidationService(decisionsService);

  beforeEach(() => {
    evaluate.mockReset();
  });

  it('skips an empty field without calling the decision model', () => {
    const scanned = scanOutputFields({ message: '   ' }, ['message']);

    expect(scanned.decisionFields).toEqual([]);
    expect(scanned.fields).toEqual([
      { fieldKey: 'message', skipped: true, cleared: true },
    ]);
  });

  it('does not judge the do-not-send sentinel, it is a workflow instruction', async () => {
    const fields = await service.judgeDraft(
      { linkedinMessage: '#DONTRESPOND#' },
      ['linkedinMessage'],
    );

    expect(evaluate).not.toHaveBeenCalled();
    expect(fields).toEqual([
      { fieldKey: 'linkedinMessage', skipped: true, cleared: true },
    ]);
  });

  it('rejects a template token without calling the decision model', async () => {
    const fields = await service.judgeDraft({ message: 'Hi {{firstName}}' }, [
      'message',
    ]);

    expect(evaluate).not.toHaveBeenCalled();
    expect(fields[0]?.codeFailure).toBe('{{firstName}}');
    expect(fields[0]?.cleared).toBe(false);
  });

  it('retries when operatorNote is high and returns the cleared draft', async () => {
    evaluate
      .mockResolvedValueOnce(decisionAnswer(0.8, 0.1))
      .mockResolvedValueOnce(decisionAnswer(0.1, 0.1));
    const execute = jest
      .fn()
      .mockResolvedValueOnce({
        result: { message: 'Here is a draft you can tweak: Hi Priya' },
        hasNoMoreAvailableCredits: false,
      })
      .mockResolvedValueOnce({
        result: {
          message: 'Hi Priya, open to a short call next week?',
        },
        hasNoMoreAvailableCredits: false,
      });

    const { executionResult, report } = await service.runWithRetries({
      userPrompt: 'Draft a note',
      fieldKeys: ['message'],
      execute,
    });

    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.[0]).toContain(
      'it addresses the sender instead of the prospect',
    );
    expect(executionResult.result).toEqual({
      message: 'Hi Priya, open to a short call next week?',
    });
    expect(report).toEqual({
      attempts: 2,
      cleared: true,
      fields: [
        {
          fieldKey: 'message',
          skipped: false,
          cleared: true,
          operatorNote: 0.1,
          unresolvedPlaceholder: 0.1,
          checkResults: [
            {
              id: 'operatorNote',
              label: 'Operator note',
              noul: 0.1,
              failed: false,
            },
            {
              id: 'unresolvedPlaceholder',
              label: 'Unresolved blank',
              noul: 0.1,
              failed: false,
            },
          ],
        },
      ],
    });
  });

  it('judges a saved check and skips the model when every check is removed', async () => {
    evaluate.mockResolvedValue({
      model: 'typesafe/jev-1.14',
      answers: {
        message__tone: { type: 'boolean', probability: 0.9 },
      },
    });

    const fields = await service.judgeDraft(
      { message: 'Hi Priya' },
      ['message'],
      [
        {
          id: 'tone',
          label: 'Tone',
          instructions: 'Is this too casual to send to an executive?',
          invalidWhen: 'The wording is too casual for an executive.',
          validWhen: 'The wording is appropriate for an executive.',
        },
      ],
    );

    const request = evaluate.mock.calls[0]?.[0];

    expect(request.questions.message__tone.criteria.true).toBe(
      'The wording is too casual for an executive.',
    );
    expect(fields[0]?.cleared).toBe(false);
    expect(fields[0]?.checkResults).toEqual([
      {
        id: 'tone',
        label: 'Tone',
        noul: 0.9,
        failed: true,
      },
    ]);

    evaluate.mockClear();

    const clearedFields = await service.judgeDraft(
      { message: 'Hi Priya' },
      ['message'],
      [],
    );

    expect(evaluate).not.toHaveBeenCalled();
    expect(clearedFields[0]?.cleared).toBe(true);
  });
});
