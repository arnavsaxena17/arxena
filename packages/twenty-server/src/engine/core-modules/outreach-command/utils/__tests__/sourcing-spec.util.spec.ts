import {
  mergeSourcingBrief,
  normalizeSourcingBriefDraft,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import {
  mandateFromBrief,
  normalizeSourcingSpecDraft,
  resolveJudgeRequest,
  resolveSourcingSpec,
  splitExclusionsText,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';

describe('normalizeSourcingSpecDraft', () => {
  it('should accept strings, a bare target and drop bad values', () => {
    expect(
      normalizeSourcingSpecDraft({
        hard: ['Head of Supply Chain'],
        soft: [{ userWords: 'SAP', field: 'skill', weight: 2 }],
        exclusions: 'Tata group',
        target: 50,
        budgetUsd: '3',
        queryType: 'Z',
      }),
    ).toEqual({
      hard: [
        {
          field: 'other',
          userWords: 'Head of Supply Chain',
          normalized: ['head of supply chain'],
        },
      ],
      soft: [
        { field: 'skill', userWords: 'SAP', normalized: ['sap'], weight: 2 },
      ],
      exclusions: [
        { field: 'other', userWords: 'Tata group', normalized: ['tata group'] },
      ],
      target: { count: 50 },
      budgetUsd: 3,
    });
  });

  it('should keep only the fields that were sent', () => {
    expect(normalizeSourcingSpecDraft({ budgetUsd: 2 })).toEqual({
      budgetUsd: 2,
    });
    expect(normalizeSourcingSpecDraft('CHROs')).toBeUndefined();
  });
});

describe('brief spec', () => {
  it('should merge a later spec over the earlier one, field by field', () => {
    const first = mergeSourcingBrief(
      undefined,
      normalizeSourcingBriefDraft({
        who: 'CHROs',
        spec: { hard: ['CHRO'], target: 20 },
      }) ?? {},
    );
    const second = mergeSourcingBrief(
      first,
      normalizeSourcingBriefDraft({ spec: { budgetUsd: 4 } }) ?? {},
    );

    expect(second.spec?.hard[0].userWords).toBe('CHRO');
    expect(second.spec?.target).toEqual({ count: 20 });
    expect(second.spec?.budgetUsd).toBe(4);
  });

  it('should resolve a spec from a brief written before spec existed', () => {
    const brief = mergeSourcingBrief(undefined, {
      who: 'Plant heads',
      target: 25,
      criteria: [
        { description: 'runs a plant', mustHave: true },
        { description: 'FMCG background', mustHave: false },
      ],
      exclusions: 'Nestle; current clients',
      capsUsd: { run: 6 },
      coverage: 'exhaustive',
      sources: ['bright-data'],
    });

    const spec = resolveSourcingSpec(brief);

    expect(spec.hard.map((constraint) => constraint.userWords)).toEqual([
      'runs a plant',
    ]);
    expect(spec.soft.map((constraint) => constraint.userWords)).toEqual([
      'FMCG background',
    ]);
    expect(spec.exclusions.map((constraint) => constraint.userWords)).toEqual([
      'Nestle',
      'current clients',
    ]);
    expect(spec.target).toEqual({ count: 25 });
    expect(spec.budgetUsd).toBe(6);
    expect(spec.coverage).toBe('exhaustive');
    expect(spec.sources).toEqual(['bright-data']);
  });
});

describe('splitExclusionsText', () => {
  it('should split a list but keep a bracketed list whole', () => {
    expect(
      splitExclusionsText(
        'currently works at Modern Insulators, trading companies (dealers, distributors); and HR',
      ),
    ).toEqual([
      'currently works at Modern Insulators',
      'trading companies (dealers, distributors)',
      'HR',
    ]);
  });
});

describe('the project mandate', () => {
  const brief = {
    requestType: 'population' as const,
    target: 200,
    who: 'Plant heads in insulators',
    briefText: 'Run three Resdex searches one after the other with 0 credits',
    criteria: [{ description: '15+ years', mustHave: true }],
    exclusions: 'sales, HR',
    assumptions: [],
  };

  it('should judge against who is wanted, never the run instructions', () => {
    expect(resolveJudgeRequest(brief as never, null)).toBe(
      'Plant heads in insulators',
    );
  });

  it('should take the requirement from the mandate and the run settings from the brief', () => {
    const mandate = mandateFromBrief(
      {
        ...brief,
        criteria: [{ description: '20+ years', mustHave: true }],
      } as never,
      { version: 3, nowIso: 'now' },
    );
    const spec = resolveSourcingSpec(brief as never, mandate);

    expect(spec.hard.map((constraint) => constraint.userWords)).toEqual([
      '20+ years',
    ]);
    expect(spec.exclusions).toHaveLength(2);
    expect(spec.target).toEqual({ count: 200 });
    expect(mandate.version).toBe(3);
  });
});
