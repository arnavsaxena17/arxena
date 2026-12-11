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
  // The pipeline status (SOURCED, SCREENING, CV_SENT, …)
  status?: string | null;
};

const PRESENTED_PIPELINE_STATUSES = new Set([
  'CV_SENT',
  'CLIENT_INTERVIEW',
  'NEGOTIATION',
]);
const FINAL_ROUND_PIPELINE_STATUSES = new Set([
  'CLIENT_INTERVIEW',
  'NEGOTIATION',
]);
const OFFER_PIPELINE_STATUSES = new Set(['NEGOTIATION']);
const INTERESTED_PIPELINE_STATUSES = new Set([
  'INTERESTED',
  'CV_RECEIVED',
  'SCREENING',
  'RECRUITER_INTERVIEW',
  ...PRESENTED_PIPELINE_STATUSES,
]);

const SHORTLIST_MIN_RANK =
  getCandidateConversationStatusDefinition(
    'CONVERSATION_CLOSED_TO_BE_CONTACTED',
  )?.rank ?? 60;

// How many candidates have reached each stage, counted from the conversation
// and pipeline statuses. A later stage counts in every earlier one. Joins are
// not tracked by any status yet, so they come back null.
export const countHiringFunnelActuals = (
  candidates: HiringFunnelCandidate[],
): Record<HiringPlanStageKey, number | null> => {
  const counts: Record<HiringPlanStageKey, number | null> = {
    mapped: candidates.length,
    approached: 0,
    interested: 0,
    shortlisted: 0,
    presented: 0,
    final_rounds: 0,
    offers: 0,
    joined: null,
  };

  for (const candidate of candidates) {
    const definition = getCandidateConversationStatusDefinition(
      candidate.candConversationStatus,
    );
    const pipelineStatus = candidate.status ?? '';
    const isPresented = PRESENTED_PIPELINE_STATUSES.has(pipelineStatus);
    const isOpenAndInterested =
      !!definition &&
      !definition.isTerminal &&
      ['in_progress', 'needs_recruiter', 'interview'].includes(
        definition.group,
      );
    const isShortlisted =
      isPresented ||
      (!!definition &&
        !definition.isTerminal &&
        definition.rank >= SHORTLIST_MIN_RANK &&
        definition.value !== 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER');

    const isApproached =
      isPresented ||
      INTERESTED_PIPELINE_STATUSES.has(pipelineStatus) ||
      (!!definition && definition.value !== 'ONLY_ADDED_NO_CONVERSATION');

    if (isApproached) counts.approached = (counts.approached ?? 0) + 1;
    if (
      isShortlisted ||
      isOpenAndInterested ||
      INTERESTED_PIPELINE_STATUSES.has(pipelineStatus)
    ) {
      counts.interested = (counts.interested ?? 0) + 1;
    }
    if (isShortlisted) counts.shortlisted = (counts.shortlisted ?? 0) + 1;
    if (isPresented) counts.presented = (counts.presented ?? 0) + 1;
    if (FINAL_ROUND_PIPELINE_STATUSES.has(pipelineStatus)) {
      counts.final_rounds = (counts.final_rounds ?? 0) + 1;
    }
    if (OFFER_PIPELINE_STATUSES.has(pipelineStatus)) {
      counts.offers = (counts.offers ?? 0) + 1;
    }
  }

  return counts;
};
