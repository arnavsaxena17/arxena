import { z } from 'zod';

// These four print as large headline figures
const HEADLINE_LENGTH = 50;

const optionalFact = (description: string, maxLength = 160) =>
  z.string().trim().min(1).max(maxLength).optional().describe(description);

const shortlistCandidateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120).describe('Current job title'),
  company: z.string().trim().min(1).max(120).describe('Current company'),
  recommendation: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .describe('One or two sentences: why meet this person for this role'),
  strengths: z.array(z.string().trim().min(1).max(240)).min(1).max(5),
  openQuestions: z
    .array(z.string().trim().min(1).max(240))
    .max(5)
    .describe('Doubts, gaps and facts still to check. Empty only if none'),
  evidence: z
    .array(
      z.object({
        assessment: z
          .enum(['meets', 'partly', 'gap', 'to_confirm'])
          .describe('to_confirm when nothing on record settles it'),
        evidence: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .describe('The fact from the CV or chat that shows it'),
      }),
    )
    .describe('One entry per criterion, in the same order as criteria'),
  career: z
    .array(
      z.object({
        period: z.string().trim().min(1).max(40),
        title: z.string().trim().min(1).max(120),
        company: z.string().trim().min(1).max(120),
        scope: z
          .string()
          .trim()
          .min(1)
          .max(400)
          .optional()
          .describe('Scale: people, budget, sites, revenue'),
      }),
    )
    .min(1)
    .max(12)
    .describe('Newest first'),
  experience: optionalFact('e.g. "18 years"', HEADLINE_LENGTH),
  location: optionalFact('Where they live now', HEADLINE_LENGTH),
  education: optionalFact('Degrees and institutes'),
  currentPay: optionalFact('Current pay with currency and period'),
  expectedPay: optionalFact(
    'Expected pay with currency and period',
    HEADLINE_LENGTH,
  ),
  noticePeriod: optionalFact('e.g. "60 days"', HEADLINE_LENGTH),
  reasonForMove: optionalFact('Why they would consider a move'),
  relocation: optionalFact('Whether they would relocate'),
  otherOffers: optionalFact('Other offers or processes'),
});

export const candidateShortlistSchema = z
  .object({
    role: z.string().trim().min(1).max(90).describe('The role being filled'),
    client: z
      .string()
      .trim()
      .min(1)
      .max(90)
      .optional()
      .describe('The client company. Leave out if it is confidential'),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .describe('Two or three sentences introducing the shortlist'),
    criteria: z
      .array(z.string().trim().min(1).max(60))
      .min(1)
      .max(6)
      .describe("The brief's main requirements, each in a few words"),
    candidates: z
      .array(shortlistCandidateSchema)
      .min(1)
      .max(20)
      .describe(
        'In the order to present them. Leave out any fact that is not on record: it prints as "To be confirmed"',
      ),
  })
  .superRefine(({ criteria, candidates }, context) => {
    candidates.forEach(({ name, evidence }, index) => {
      if (evidence.length !== criteria.length) {
        context.addIssue({
          code: 'custom',
          path: ['candidates', index, 'evidence'],
          message: `${name} needs ${criteria.length} evidence entries, one per criterion, and has ${evidence.length}`,
        });
      }
    });
  });

export type CandidateShortlist = z.infer<typeof candidateShortlistSchema>;
