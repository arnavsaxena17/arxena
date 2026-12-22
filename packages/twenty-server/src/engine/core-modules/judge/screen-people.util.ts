import { type FitmentCriterion } from 'src/engine/core-modules/judge/fitment-score.util';
import { type DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import {
  type DecisionAnswers,
  type DecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

// The cheap first read of a search. It may only turn away people it is this
// sure about; everybody else goes to the judge model, so it never passes
// anybody. The second model answers when the first cannot.
// Measured on 618 real Resdex people (21 Dec 2026), 282 of them known passes:
// Gemini Decision at 0.8 turned away none and left 26% for the judge model;
// at 0.7 it lost 2. Jev at 0.95 lost 2 to 3 at the same 26%.
export const SCREEN_MODELS = [
  { model: 'google/gemini-decision-2', minSure: 0.8 },
  { model: 'typesafe/jev-1.14', minSure: 0.95 },
];
const CONCURRENT_CALLS = 16;
// After this many failures in one search the first model counts as down
const MAX_MODEL_FAILURES = 5;
// An answer takes about a second. One stalled call would otherwise hold a
// whole page until the client's 60 second timeout
const ANSWER_TIMEOUT_MS = 10_000;

type ScreenedRecord = { id: string } & Record<string, unknown>;

// Asked next to the must-haves. A person the model is sure shows too little to
// judge is not sent to the judge model: it would only guess from a name
export const SCREEN_DATA_KEY = 'enough_data';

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

export type ScreenResult = {
  // Must-have verdicts of the people who surely fail one, by record id
  sureFails: Map<string, Record<string, string>>;
  // People the model is sure show too little to judge, by record id
  tooLittleData: Set<string>;
  // People no model could answer for; the judge model reads them
  unanswered: number;
  inputTokens: number;
  costUsd: number;
};

// One short question per must-have. Repeating the whole brief in every
// question cost 10 times the tokens and judged worse. Exclusions are left to
// the judge model: they alone ruled out 0.3% of a search.
export const buildScreenQuestions = (
  mustHaves: FitmentCriterion[],
): DecisionQuestions => ({
  ...Object.fromEntries(
    mustHaves.map((criterion) => [
      criterion.key,
      {
        type: 'choice',
        instructions: `Judge only this one requirement: "${criterion.description}". Use what is shown, the employer facts given and what you know about the employers.`,
        criteria: {
          met: 'clearly meets it',
          maybe: 'could meet it; not certain',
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
});

const toVerdicts = (
  answers: DecisionAnswers,
  minSure: number,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(answers)
      .filter(([key]) => key !== SCREEN_DATA_KEY)
      .map(([key, answer]) => {
        if (answer.type !== 'choice') {
          return [key, 'unknown'];
        }

        if ((answer.probabilities.missed ?? 0) >= minSure) {
          return [key, 'fail'];
        }

        return [key, answer.choice === 'met' ? 'pass' : 'unknown'];
      }),
  );

const isSureTooLittleData = (
  answers: DecisionAnswers,
  minSure: number,
): boolean => {
  const answer = answers[SCREEN_DATA_KEY];

  return (
    answer?.type === 'choice' && (answer.probabilities.thin ?? 0) >= minSure
  );
};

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
  mustHaves,
  employersById,
  employerFacts,
}: {
  decisionsService: Pick<DecisionsService, 'evaluate'>;
  records: ScreenedRecord[];
  mustHaves: FitmentCriterion[];
  // What each employer makes, looked up once per employer by a chat model:
  // decision models do not know most Indian employers
  employersById?: Map<string, string[]>;
  employerFacts?: Map<string, string>;
}): Promise<ScreenResult> => {
  const result: ScreenResult = {
    sureFails: new Map(),
    tooLittleData: new Set(),
    unanswered: 0,
    inputTokens: 0,
    costUsd: 0,
  };

  if (mustHaves.length === 0) {
    return { ...result, unanswered: records.length };
  }

  const questions = buildScreenQuestions(mustHaves);
  const failures = new Map<string, number>();

  const stateOf = (id: string, person: Record<string, unknown>) => {
    const facts = Object.fromEntries(
      (employersById?.get(id) ?? []).flatMap((employer) => {
        const fact = employerFacts?.get(employer);

        return fact === undefined ? [] : [[employer, fact]];
      }),
    );

    return Object.keys(facts).length > 0
      ? { person, employerFacts: facts }
      : { person };
  };

  const screenOne = async ({ id, name: _name, ...person }: ScreenedRecord) => {
    const state = stateOf(id, person);

    for (const { model, minSure } of SCREEN_MODELS) {
      if ((failures.get(model) ?? 0) >= MAX_MODEL_FAILURES) {
        continue;
      }

      try {
        const { answers, usage } = await withTimeout(
          decisionsService.evaluate({ model, state, questions }),
        );
        const verdicts = toVerdicts(answers, minSure);

        result.inputTokens += usage?.inputTokens ?? 0;
        result.costUsd += usage?.costUsd ?? 0;

        // A clear miss is a real fail; only otherwise does thin data count
        if (Object.values(verdicts).includes('fail')) {
          result.sureFails.set(id, verdicts);
        } else if (isSureTooLittleData(answers, minSure)) {
          result.tooLittleData.add(id);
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
