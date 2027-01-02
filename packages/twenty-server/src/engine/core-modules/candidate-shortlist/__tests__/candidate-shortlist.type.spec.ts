import { candidateShortlistSchema } from 'src/engine/core-modules/candidate-shortlist/types/candidate-shortlist.type';

const buildInput = (evidenceCount: number) => ({
  role: 'Plant Head',
  summary: 'One person.',
  criteria: ['Plant P&L', 'Lean results'],
  candidates: [
    {
      name: 'Asha Sample',
      title: 'Plant Head',
      company: 'Sample Ltd',
      recommendation: 'Worth meeting.',
      strengths: ['Runs 400 people'],
      openQuestions: [],
      evidence: Array.from({ length: evidenceCount }, () => ({
        assessment: 'meets',
        evidence: 'Stated in the CV',
      })),
      career: [
        { period: '2019 to now', title: 'Plant Head', company: 'Sample Ltd' },
      ],
    },
  ],
});

describe('candidateShortlistSchema', () => {
  it('should accept one evidence entry per criterion', () => {
    expect(candidateShortlistSchema.safeParse(buildInput(2)).success).toBe(
      true,
    );
  });

  // The template pairs them by position, so a missing entry would show one
  // requirement's evidence under another
  it('should name the candidate whose evidence does not match the criteria', () => {
    const parsed = candidateShortlistSchema.safeParse(buildInput(1));

    expect(parsed.error?.issues[0].message).toContain('Asha Sample needs 2');
  });
});
