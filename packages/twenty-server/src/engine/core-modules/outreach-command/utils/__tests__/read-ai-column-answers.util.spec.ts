import { readAiColumnAnswers } from 'src/engine/core-modules/outreach-command/utils/read-ai-column-answers.util';

describe('readAiColumnAnswers', () => {
  it('should keep answered facts and leave out failures, verdicts and drafts', () => {
    const ok = { status: 'ok' };

    expect(
      readAiColumnAnswers({
        bedCount: 400,
        teamSize: null,
        turnover: 12,
        fitmentScore: 90,
        hard_0_title: 'pass',
        sampleLinkedinMessage: 'Hi',
        keySkills: 'not an AI column',
        aiColumns: {
          bedCount: ok,
          teamSize: ok,
          turnover: { status: 'failed' },
          fitmentScore: ok,
          hard_0_title: { ...ok, fitmentCriterion: true },
          sampleLinkedinMessage: ok,
        },
      }),
    ).toEqual({ bedCount: 400 });
    expect(readAiColumnAnswers(undefined)).toEqual({});
  });
});
