import { type SourcingScoring } from 'twenty-shared/arx';

import { scoreFieldOf } from 'src/engine/core-modules/judge/fitment-ranking.util';
import { type FitmentCriterion } from 'src/engine/core-modules/judge/fitment-score.util';
import { type DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import {
  type DecisionAnswers,
  type DecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

// The cheap first read of a search. It turns away the people it is sure fail
// a must-have and, when it is asked every requirement, settles the people it
// is sure meet them all; everybody else goes to the judge model. The second
// model answers when the first cannot.
// Measured on 618 real Resdex people (21 Dec 2026), 282 of them known passes:
// Gemini Decision at 0.8 turned away none and left 26% for the judge model;
// at 0.7 it lost 2. Jev at 0.95 lost 2 to 3 at the same 26%.
// Passing (22 Dec 2026, 741 people Gemini had judged): every must-have "met"
// at 0.6 or more settled 60% at 98% agreement with Gemini on Gemini Decision
// 2, and 46% at 97.6% with no wrong pass on Jev 1.14.
export const SCREEN_MODELS = [
  { model: 'google/gemini-decision-2', minSure: 0.8, minPass: 0.6 },
  { model: 'typesafe/jev-1.14', minSure: 0.95, minPass: 0.6 },
];
const CONCURRENT_CALLS = 16;
// After this many failures in one search the first model counts as down
const MAX_MODEL_FAILURES = 5;
// An answer takes about a second. One stalled call would otherwise hold a
// whole page until the client's 60 second timeout
const ANSWER_TIMEOUT_MS = 10_000;
const GRADES = ['1', '2', '3', '4', '5'];

type ScreenedRecord = { id: string } & Record<string, unknown>;

// Asked next to the must-haves. A person the model is sure shows too little to
// judge is not sent to the judge model: it would only guess from a name
export const SCREEN_DATA_KEY = 'enough_data';

const gradeKeyOf = (dimensionKey: string): string => `grade_${dimensionKey}`;

const PLACEHOLDER =
  /^(n\/?a|none|null|nil|-+|unknown|not (available|mentioned|specified))?$/i;

const isBlank = (value: unknown): boolean =>
  typeof value !== 'string' || PLACEHOLDER.test(value.trim());

// The free check, run before any model: no role, no employer, no evidence and
// no profile leaves nothing to judge
export const hasTooLittleData = (record: Record<string, unknown>): boolean =>
  isBlank(record.title) &&
  isBlank(record.company) &&
  isBlank(record.evidence) &&
  (record.profile === undefined || record.profile === null);

export type ScreenPass = {
  // A verdict per requirement asked
  verdicts: Record<string, string>;
  // The ranking grades, under the judge model's own answer keys
  answers: Record<string, number>;
  model: string;
};

export type ScreenResult = {
  // Must-have verdicts of the people who surely fail one, by record id
  sureFails: Map<string, Record<string, string>>;
  // People the model is sure meet every must-have, by record id. Empty unless
  // the screen was allowed to pass people.
  surePasses: Map<string, ScreenPass>;
  // People the model is sure show too little to judge, by record id
  tooLittleData: Set<string>;
  // People no model could answer for; the judge model reads them
  unanswered: number;
  inputTokens: number;
  costUsd: number;
};

// One short question per requirement. Repeating the whole brief in every
// question cost 10 times the tokens and judged worse. With scoring, one grade
// question per dimension, so a person it passes can be ranked.
export const buildScreenQuestions = (
  criteria: FitmentCriterion[],
  scoring?: SourcingScoring,
): DecisionQuestions => ({
  ...Object.fromEntries(
    criteria.map((criterion) => [
      criterion.key,
      {
        type: 'choice',
        instructions: `Judge only this one requirement: "${criterion.description}". Use what is shown, the employer facts given and what you know about the employers.`,
        criteria: {
          met: 'clearly meets it',
          maybe:
            'could meet it; not certain, or the employer is not known to you',
          missed: 'clearly does not meet it',
        },
      },
    ]),
  ),
  [SCREEN_DATA_KEY]: {
    type: 'choice',
    instructions:
      'Is enough shown to judge the requirements? A current job title with its employer, or a work history, is enough.',
    criteria: {
      enough: 'enough is shown to judge',
      thin: 'too little is shown: no real title, employer or work history',
    },
  },
  ...Object.fromEntries(
    (scoring?.dimensions ?? []).map((dimension) => [
      gradeKeyOf(dimension.key),
      {
        type: 'score',
        instructions: `Grade ${dimension.key.replace(/_/g, ' ')} 1 to 5 from what is shown. 5 = ${dimension.anchors.high}; 3 = ${dimension.anchors.mid}; 1 = ${dimension.anchors.low}. 5 is rare and 3 is ordinary. If it cannot be told, 2, unless the 3 allows for it not being shown.`,
        criteria: GRADES,
      },
    ]),
  ),
});

const toVerdicts = (
  answers: DecisionAnswers,
  criteria: FitmentCriterion[],
  minSure: number,
): Record<string, string> =>
  Object.fromEntries(
    criteria.map(({ key }) => {
      const answer = answers[key];

      if (answer?.type !== 'choice') {
        return [key, 'unknown'];
      }

      if ((answer.probabilities.missed ?? 0) >= minSure) {
        return [key, 'fail'];
      }

      return [key, answer.choice === 'met' ? 'pass' : 'unknown'];
    }),
  );

const isSurelyMet = (
  answers: DecisionAnswers,
  key: string,
  minPass: number,
): boolean => {
  const answer = answers[key];

  return (
    answer?.type === 'choice' &&
    answer.choice === 'met' &&
    (answer.probabilities.met ?? 0) >= minPass
  );
};

const isSureTooLittleData = (
  answers: DecisionAnswers,
  minSure: number,
): boolean => {
  const answer = answers[SCREEN_DATA_KEY];

  return (
    answer?.type === 'choice' && (answer.probabilities.thin ?? 0) >= minSure
  );
};

// A score answer is the expected index over the five grades
const gradesOf = (
  answers: DecisionAnswers,
  scoring: SourcingScoring | undefined,
): Record<string, number> =>
  Object.fromEntries(
    (scoring?.dimensions ?? []).flatMap((dimension) => {
      const answer = answers[gradeKeyOf(dimension.key)];

      return answer?.type === 'score' && Number.isFinite(answer.score)
        ? [[scoreFieldOf(dimension.key), answer.score + 1]]
        : [];
    }),
  );

const withTimeout = async <TValue>(call: Promise<TValue>): Promise<TValue> => {
  let timer: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('No answer in time')),
          ANSWER_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

export const screenPeople = async ({
  decisionsService,
  records,
  criteria,
  canPass = false,
  scoring,
  employersById,
  employerFacts,
}: {
  decisionsService: Pick<DecisionsService, 'evaluate'>;
  records: ScreenedRecord[];
  // The requirements asked. Must-haves among them can fail a person.
  criteria: FitmentCriterion[];
  // Only when criteria are every requirement the judge would be asked: a
  // person missing an answer cannot be passed
  canPass?: boolean;
  scoring?: SourcingScoring;
  // What each employer makes, looked up once per employer by a chat model:
  // decision models do not know most Indian employers
  employersById?: Map<string, string[]>;
  employerFacts?: Map<string, string>;
}): Promise<ScreenResult> => {
  const result: ScreenResult = {
    sureFails: new Map(),
    surePasses: new Map(),
    tooLittleData: new Set(),
    unanswered: 0,
    inputTokens: 0,
    costUsd: 0,
  };
  const mustHaves = criteria.filter(({ mustHave }) => mustHave);

  if (mustHaves.length === 0) {
    return { ...result, unanswered: records.length };
  }

  const questions = buildScreenQuestions(
    criteria,
    canPass ? scoring : undefined,
  );
  const failures = new Map<string, number>();

  const stateOf = (id: string, person: Record<string, unknown>) => {
    const facts = Object.fromEntries(
      (employersById?.get(id) ?? []).flatMap((employer) => {
        const fact = employerFacts?.get(employer);

        return fact === undefined ? [] : [[employer, fact]];
      }),
    );

    return {
      // "Last active on 12 December" means nothing without it
      today: new Date().toISOString().slice(0, 10),
      person,
      ...(Object.keys(facts).length > 0 && { employerFacts: facts }),
    };
  };

  const screenOne = async ({ id, name: _name, ...person }: ScreenedRecord) => {
    const state = stateOf(id, person);

    for (const { model, minSure, minPass } of SCREEN_MODELS) {
      if ((failures.get(model) ?? 0) >= MAX_MODEL_FAILURES) {
        continue;
      }

      try {
        const { answers, usage } = await withTimeout(
          decisionsService.evaluate({ model, state, questions }),
        );
        const verdicts = toVerdicts(answers, criteria, minSure);

        result.inputTokens += usage?.inputTokens ?? 0;
        result.costUsd += usage?.costUsd ?? 0;

        // A clear miss of a must-have is a real fail; only otherwise does
        // thin data count
        if (mustHaves.some(({ key }) => verdicts[key] === 'fail')) {
          result.sureFails.set(
            id,
            Object.fromEntries(
              mustHaves.map(({ key }) => [key, verdicts[key]]),
            ),
          );
        } else if (isSureTooLittleData(answers, minSure)) {
          result.tooLittleData.add(id);
        } else if (
          canPass &&
          mustHaves.every(({ key }) => isSurelyMet(answers, key, minPass))
        ) {
          result.surePasses.set(id, {
            verdicts,
            answers: gradesOf(answers, scoring),
            model,
          });
        }

        return;
      } catch {
        // The next model answers
        failures.set(model, (failures.get(model) ?? 0) + 1);
      }
    }

    result.unanswered += 1;
  };

  const queue = [...records];

  await Promise.all(
    Array.from({ length: CONCURRENT_CALLS }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await screenOne(next);
      }
    }),
  );

  return result;
};
