import { withTabVerdict } from 'src/engine/core-modules/outreach-command/utils/with-tab-verdict.util';

describe('withTabVerdict', () => {
  it('should show the tab verdict when the saved record has none or an older one', () => {
    const tab = { fitmentOutcome: 'fail', fitmentStage: 'snapshot' };

    expect(withTabVerdict({ note: 'kept' }, tab)).toEqual({
      note: 'kept',
      ...tab,
    });
    expect(
      withTabVerdict(
        {
          fitmentOutcome: 'pass',
          fitmentStage: 'snapshot',
          fitmentScore: 90,
        },
        tab,
      ),
    ).toEqual(tab);
  });

  it('should keep a verdict that rests on later evidence', () => {
    const crm = { fitmentOutcome: 'pass', fitmentStage: 'conversation' };

    expect(
      withTabVerdict(crm, { fitmentOutcome: 'fail', fitmentStage: 'profile' }),
    ).toEqual(crm);
  });

  it('should leave the record alone when the tab row was never judged', () => {
    const crm = { fitmentOutcome: 'pass', fitmentStage: 'snapshot' };

    expect(withTabVerdict(crm, {})).toEqual(crm);
  });

  it('should show the current Resdex link and its age even when the saved verdict stays', () => {
    const crm = {
      fitmentOutcome: 'pass',
      fitmentStage: 'cv',
      profileUrl: 'old-link',
    };
    const link = {
      profileUrl: 'new-link',
      profileLinkReadAt: '2026-01-01T00:00:00.000Z',
    };

    expect(
      withTabVerdict(crm, {
        ...link,
        fitmentOutcome: 'fail',
        fitmentStage: 'snapshot',
      }),
    ).toEqual({ ...crm, ...link });
  });
});
