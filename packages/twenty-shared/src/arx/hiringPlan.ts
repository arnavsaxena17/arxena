import { getCandidateConversationStatusDefinition } from './candidateConversationStatus';

// How many candidates each stage needs to close a role, worked back from the
// hires wanted. Stored on project.outreachConfig.hiringPlan; the recruiter
// agent builds it with the hiring-funnel skill and checks progress against it.

export const HIRING_PLAN_STAGE_KEYS = [
  'mapped',
  'approached',
  'interested',
  'shortlisted',
  'presented',
  'final_rounds',
  'offers',
  'joined',
] as const;

export type HiringPlanStageKey = (typeof HIRING_PLAN_STAGE_KEYS)[number];

export const HIRING_PLAN_STAGE_LABELS: Record<HiringPlanStageKey, string> = {
  mapped: 'Profiles mapped (longlist)',
  approached: 'Approached directly',
  interested: 'Interested and open to the location',
  shortlisted: 'Screened, shortlist quality',
  presented: 'Presented to the client',
  final_rounds: 'Final rounds',
  offers: 'Offers made',
  joined: 'Joins',
};

export type HiringPlanStage = {
  key: HiringPlanStageKey;
  targetMin: number;
  targetMax: number;
  // Share of the previous stage expected to reach this one (0–1). Null for
  // the first stage.
  conversionMin: number | null;
  conversionMax: number | null;
  note?: string | null;
};

export type HiringPlan = {
  v: 1;
  hires: number;
  targetDate?: string | null;
  stages: HiringPlanStage[];
  // Why the rates are what they are: location, seniority, niche, relocation
  assumptions: string[];
  // Approved by the recruiter, or still a proposal
  status: 'proposed' | 'agreed';
  createdAt: string;
  updatedAt: string;
};

export type HiringPlanConversionRates = Partial<
  Record<Exclude<HiringPlanStageKey, 'mapped'>, { min: number; max: number }>
>;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clampRate = (rate: number): number => Math.min(1, Math.max(0.001, rate));

// Works back from the hires: each stage needs hires ÷ (product of the rates
// after it). The low conversion gives the high count. Stages are rounded up.
export const computeHiringPlanStages = ({
  hires,
  rates,
}: {
  hires: number;
  rates: HiringPlanConversionRates;
}): HiringPlanStage[] => {
  const stages: HiringPlanStage[] = [];
  let neededMin = hires;
  let neededMax = hires;

  for (let index = HIRING_PLAN_STAGE_KEYS.length - 1; index >= 0; index--) {
    const key = HIRING_PLAN_STAGE_KEYS[index];
    const rate = key === 'mapped' ? undefined : rates[key];

    stages.unshift({
      key,
      targetMin: Math.ceil(neededMin),
      targetMax: Math.ceil(neededMax),
      conversionMin: rate ? clampRate(rate.min) : null,
      conversionMax: rate ? clampRate(rate.max) : null,
      note: null,
    });

    if (rate) {
      // A stage's count before rounding feeds the stage above it
      neededMin = neededMin / clampRate(rate.max);
      neededMax = neededMax / clampRate(rate.min);
    }
  }

  return stages;
};

const parseStage = (value: unknown): HiringPlanStage | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (
    typeof record.key !== 'string' ||
    !(HIRING_PLAN_STAGE_KEYS as readonly string[]).includes(record.key) ||
    !isFiniteNumber(record.targetMin) ||
    !isFiniteNumber(record.targetMax)
  ) {
    return null;
  }

  return {
    key: record.key as HiringPlanStageKey,
    targetMin: record.targetMin,
    targetMax: record.targetMax,
    conversionMin: isFiniteNumber(record.conversionMin)
      ? record.conversionMin
      : null,
    conversionMax: isFiniteNumber(record.conversionMax)
      ? record.conversionMax
      : null,
    note: typeof record.note === 'string' ? record.note : null,
  };
};

export const parseHiringPlan = (value: unknown): HiringPlan | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const stages = Array.isArray(record.stages)
    ? record.stages
        .map(parseStage)
        .filter((stage): stage is HiringPlanStage => stage !== null)
    : [];

  if (!isFiniteNumber(record.hires) || stages.length === 0) {
    return null;
  }

  return {
    v: 1,
    hires: record.hires,
    targetDate:
      typeof record.targetDate === 'string' ? record.targetDate : null,
    stages,
    assumptions: Array.isArray(record.assumptions)
      ? record.assumptions.filter(
          (item): item is string => typeof item === 'string',
        )
      : [],
    status: record.status === 'agreed' ? 'agreed' : 'proposed',
    createdAt:
      typeof record.createdAt === 'string'
        ? record.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof record.updatedAt === 'string'
        ? record.updatedAt
        : new Date(0).toISOString(),
  };
};

export type HiringFunnelCandidate = {
  candConversationStatus?: string | null;
  // When the candidate was shared with the client
  sharedAt?: string | Date | null;
  clientDecision?: string | null;
  // candidate.joining.joined
  hasJoined?: boolean | null;
};

const SHORTLIST_MIN_RANK =
  getCandidateConversationStatusDefinition('SCREENING_COMPLETE')?.rank ?? 60;

// How many candidates have reached each stage: the conversation status up to
// the shortlist, then what was shared with the client and what they decided.
// A later stage counts in every earlier one.
export const countHiringFunnelActuals = (
  candidates: HiringFunnelCandidate[],
): Record<HiringPlanStageKey, number> => {
  const counts: Record<HiringPlanStageKey, number> = {
    mapped: candidates.length,
    approached: 0,
    interested: 0,
    shortlisted: 0,
    presented: 0,
    final_rounds: 0,
    offers: 0,
    joined: 0,
  };

  for (const candidate of candidates) {
    const definition = getCandidateConversationStatusDefinition(
      candidate.candConversationStatus,
    );
    const hasJoined = candidate.hasJoined === true;
    const hasOffer = hasJoined || candidate.clientDecision === 'OFFER';
    const isInFinalRound = hasOffer || candidate.clientDecision === 'INTERVIEW';
    const isPresented = isInFinalRound || !!candidate.sharedAt;
    const isShortlisted =
      isPresented ||
      (!!definition &&
        !definition.isTerminal &&
        definition.rank >= SHORTLIST_MIN_RANK);
    const isInterested =
      isShortlisted ||
      (!!definition &&
        !definition.isTerminal &&
        ['in_progress', 'needs_recruiter', 'interview'].includes(
          definition.group,
        ));
    const isApproached =
      isInterested ||
      (!!definition && definition.value !== 'ONLY_ADDED_NO_CONVERSATION');

    if (isApproached) counts.approached += 1;
    if (isInterested) counts.interested += 1;
    if (isShortlisted) counts.shortlisted += 1;
    if (isPresented) counts.presented += 1;
    if (isInFinalRound) counts.final_rounds += 1;
    if (hasOffer) counts.offers += 1;
    if (hasJoined) counts.joined += 1;
  }

  return counts;
};
