import {
  patchDecisionModelOnAiColumns,
  patchDecisionModelOnSteps,
} from 'src/database/commands/upgrade-version-command/2-25/utils/patch-decision-model.util';

describe('patchDecisionModelOnSteps', () => {
  it('rewrites a legacy jev model id to decisions', () => {
    const result = patchDecisionModelOnSteps([
      {
        type: 'AI_FILTERING',
        settings: { input: { selectedModel: 'typesafe-ai/jev', name: 'x' } },
      },
    ]);

    expect(result.changed).toBe(true);
    expect(result.next).toEqual([
      {
        type: 'AI_FILTERING',
        settings: { input: { selectedModel: 'decisions', name: 'x' } },
      },
    ]);
  });

  it('leaves chat models and already-migrated steps alone', () => {
    const steps = [
      { settings: { input: { selectedModel: 'gpt6luna' } } },
      { settings: { input: { selectedModel: 'decisions' } } },
    ];

    expect(patchDecisionModelOnSteps(steps)).toEqual({
      next: steps,
      changed: false,
    });
  });

  it('ignores non-array input', () => {
    expect(patchDecisionModelOnSteps(null)).toEqual({
      next: null,
      changed: false,
    });
  });
});

describe('patchDecisionModelOnAiColumns', () => {
  it('rewrites the model recorded on each AI column', () => {
    const result = patchDecisionModelOnAiColumns({
      aiColumns: {
        isCeo: { label: 'CEO', model: 'jev', status: 'ok' },
        revenue: { label: 'Revenue', model: 'gpt6luna', status: 'ok' },
      },
    });

    expect(result.changed).toBe(true);
    expect(result.next).toEqual({
      aiColumns: {
        isCeo: { label: 'CEO', model: 'decisions', status: 'ok' },
        revenue: { label: 'Revenue', model: 'gpt6luna', status: 'ok' },
      },
    });
  });

  it('leaves records without AI columns alone', () => {
    const otherFields = { aiColumns: { isCeo: { model: 'decisions' } } };

    expect(patchDecisionModelOnAiColumns(otherFields)).toEqual({
      next: otherFields,
      changed: false,
    });
    expect(patchDecisionModelOnAiColumns({})).toEqual({
      next: {},
      changed: false,
    });
  });
});
