import { type FitmentRubric, parseFitmentRubric } from './fitmentRubric';
import { type HiringPlan, parseHiringPlan } from './hiringPlan';
import {
  type ScreeningPlan,
  type ScreeningPlanMode,
  parseScreeningPlan,
  resolveScreeningPlanMode,
} from './screeningPlan';
import { type SourcingMandate, parseSourcingMandate } from './sourcingMandate';
export type OutreachProjectIcpSpec = {
  targetTitles: string[];
  locations: string[];
};

export type OutreachConfigExperiment = {
  status: 'running' | 'paused' | 'completed';
  split: number;
  name?: string;
  workflows?: Record<string, unknown>;
};

export type OutreachConfig = {
  v: 1;
  maxPersonasPerCompany?: number | null;
  inMailFallbackEnabled?: boolean | null;
  sendTimezone?: string | null;
  sendWindowStart?: string | null;
  sendWindowEnd?: string | null;
  sendWindowDays?: string | null;
  icpSpec?: OutreachProjectIcpSpec | null;
  experimentConfig?: OutreachConfigExperiment | null;
  // Free text: which personas the client targets and how each should be
  // messaged. Fed into the sequencer qualify and draft prompts.
  personaGuidance?: string | null;
  // Recruiting: candidates needed per stage to close the role (hiring-funnel
  // skill). Lives here because outreachConfig is the project's JSON settings.
  hiringPlan?: HiringPlan | null;
  // Recruiting: the screening questions the candidate chat asks, with their
  // rubric and scoring. See screeningPlan.ts.
  screeningPlan?: ScreeningPlan | null;
  // The mode chosen before a plan exists, so the recruiter's choice survives
  // until the first generation
  screeningPlanMode?: ScreeningPlanMode | null;
  // Recruiting: the criteria a candidate is scored against, kept on the project
  // so a re-score at the CV or conversation stage uses the same rubric that
  // scored the snapshot. See fitmentRubric.ts.
  fitmentRubric?: FitmentRubric | null;
  // Who the project is sourcing for, typed with the scoring ranges and
  // anchors. See sourcingMandate.ts.
  sourcingMandate?: SourcingMandate | null;
  // Recruiting: which conversation status closes which chat stage. A project
  // that does not set it uses the default table.
  stageTransitions?: unknown[] | null;
  // The default prompt version this project was seeded from. A project that
  // stores no prompt overrides follows the defaults; the stamp makes a stale
  // copy visible instead of silently winning.
  promptsVersion?: number | null;
  updatedAt?: string | null;
};

export const DEFAULT_OUTREACH_CONFIG_VALUES: Omit<OutreachConfig, 'v'> = {
  maxPersonasPerCompany: 2,
  inMailFallbackEnabled: false,
  sendTimezone: 'Asia/Kolkata',
  sendWindowStart: '00:00',
  sendWindowEnd: '23:59',
  sendWindowDays: '0,1,2,3,4,5,6',
  icpSpec: null,
  experimentConfig: null,
  personaGuidance: null,
};

const readString = (
  record: Record<string, unknown>,
  key: keyof OutreachConfig,
): string | null => {
  const fieldValue = record[key as string];

  return typeof fieldValue === 'string' && fieldValue.length > 0
    ? fieldValue
    : null;
};

const readNumber = (
  record: Record<string, unknown>,
  key: keyof OutreachConfig,
): number | null => {
  const fieldValue = record[key as string];

  return typeof fieldValue === 'number' && Number.isFinite(fieldValue)
    ? fieldValue
    : null;
};

const readBoolean = (
  record: Record<string, unknown>,
  key: keyof OutreachConfig,
): boolean | null => {
  const fieldValue = record[key as string];

  return typeof fieldValue === 'boolean' ? fieldValue : null;
};

const parseIcpSpecObject = (value: unknown): OutreachProjectIcpSpec | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    if (typeof value === 'string' && value.trim().length > 0) {
      try {
        return parseIcpSpecObject(JSON.parse(value));
      } catch {
        return null;
      }
    }

    return null;
  }

  const record = value as Record<string, unknown>;
  const toStringList = (items: unknown): string[] =>
    Array.isArray(items)
      ? items.filter(
          (item): item is string =>
            typeof item === 'string' && item.trim().length > 0,
        )
      : [];

  const targetTitles = [
    ...toStringList(record.targetTitles),
    ...toStringList(record.buyerTitles),
  ];
  const locations = [
    ...toStringList(record.locations),
    ...toStringList(record.geos),
  ];

  return {
    targetTitles: [...new Set(targetTitles)],
    locations: [...new Set(locations)],
  };
};

const parseExperimentConfigObject = (
  value: unknown,
): OutreachConfigExperiment | null => {
  if (typeof value === 'string' && value.trim().length > 0) {
    try {
      return parseExperimentConfigObject(JSON.parse(value));
    } catch {
      return null;
    }
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const status = record.status;

  if (status !== 'running' && status !== 'paused' && status !== 'completed') {
    return null;
  }

  const splitRaw = record.split;
  const split =
    typeof splitRaw === 'number' && Number.isFinite(splitRaw)
      ? Math.min(1, Math.max(0, splitRaw))
      : 0.5;

  return {
    status,
    split,
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
    ...(typeof record.workflows === 'object' && record.workflows !== null
      ? { workflows: record.workflows as Record<string, unknown> }
      : {}),
  };
};

export const parseOutreachConfig = (value: unknown): OutreachConfig | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;

  return {
    v: 1,
    maxPersonasPerCompany: readNumber(record, 'maxPersonasPerCompany'),
    inMailFallbackEnabled: readBoolean(record, 'inMailFallbackEnabled'),
    sendTimezone: readString(record, 'sendTimezone'),
    sendWindowStart: readString(record, 'sendWindowStart'),
    sendWindowEnd: readString(record, 'sendWindowEnd'),
    sendWindowDays: readString(record, 'sendWindowDays'),
    icpSpec: parseIcpSpecObject(record.icpSpec),
    experimentConfig: parseExperimentConfigObject(record.experimentConfig),
    personaGuidance: readString(record, 'personaGuidance'),
    hiringPlan: parseHiringPlan(record.hiringPlan),
    screeningPlan: parseScreeningPlan(record.screeningPlan),
    screeningPlanMode:
      record.screeningPlanMode === undefined
        ? null
        : resolveScreeningPlanMode(record.screeningPlanMode),
    fitmentRubric: parseFitmentRubric(record.fitmentRubric),
    sourcingMandate: parseSourcingMandate(record.sourcingMandate),
    stageTransitions: Array.isArray(record.stageTransitions)
      ? record.stageTransitions
      : null,
    promptsVersion:
      typeof record.promptsVersion === 'number' &&
      Number.isFinite(record.promptsVersion)
        ? record.promptsVersion
        : null,
    updatedAt: readString(record, 'updatedAt'),
  };
};

export const stringifyOutreachProjectIcpSpec = (
  icpSpec: OutreachProjectIcpSpec,
): string => JSON.stringify(icpSpec);

export const resolveOutreachConfigMaxPersonasPerCompany = (
  config: unknown,
  flatFallback?: number | null,
): number =>
  parseOutreachConfig(config)?.maxPersonasPerCompany ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.maxPersonasPerCompany ??
  2;

export const resolveOutreachConfigInMailFallbackEnabled = (
  config: unknown,
  flatFallback?: boolean | null,
): boolean =>
  parseOutreachConfig(config)?.inMailFallbackEnabled ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.inMailFallbackEnabled ??
  false;

export const resolveOutreachConfigSendTimezone = (
  config: unknown,
  flatFallback?: string | null,
): string =>
  parseOutreachConfig(config)?.sendTimezone ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.sendTimezone ??
  'Asia/Kolkata';

export const resolveOutreachConfigSendWindowStart = (
  config: unknown,
  flatFallback?: string | null,
): string =>
  parseOutreachConfig(config)?.sendWindowStart ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowStart ??
  '00:00';

export const resolveOutreachConfigSendWindowEnd = (
  config: unknown,
  flatFallback?: string | null,
): string =>
  parseOutreachConfig(config)?.sendWindowEnd ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowEnd ??
  '23:59';

export const resolveOutreachConfigSendWindowDays = (
  config: unknown,
  flatFallback?: string | null,
): string =>
  parseOutreachConfig(config)?.sendWindowDays ??
  flatFallback ??
  DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowDays ??
  '0,1,2,3,4,5,6';

export const resolveOutreachConfigIcpSpecString = (
  config: unknown,
  flatFallback?: string | null,
): string | null => {
  const parsedIcpSpec = parseOutreachConfig(config)?.icpSpec;

  if (parsedIcpSpec) {
    return stringifyOutreachProjectIcpSpec(parsedIcpSpec);
  }

  return flatFallback ?? null;
};

export const resolveOutreachConfigExperimentConfigString = (
  config: unknown,
  flatFallback?: string | null,
): string | null => {
  const experimentConfig = parseOutreachConfig(config)?.experimentConfig;

  if (experimentConfig) {
    return JSON.stringify(experimentConfig);
  }

  return flatFallback ?? null;
};

export const resolveOutreachConfigPersonaGuidance = (config: unknown): string =>
  parseOutreachConfig(config)?.personaGuidance?.trim() ?? '';

export const mergeLegacyProjectFieldsIntoConfig = ({
  existingConfig,
  maxPersonasPerCompany,
  inMailFallbackEnabled,
  sendTimezone,
  sendWindowStart,
  sendWindowEnd,
  sendWindowDays,
  icpSpec,
  experimentConfig,
}: {
  existingConfig?: unknown;
  maxPersonasPerCompany?: number | null;
  inMailFallbackEnabled?: boolean | null;
  sendTimezone?: string | null;
  sendWindowStart?: string | null;
  sendWindowEnd?: string | null;
  sendWindowDays?: string | null;
  icpSpec?: string | null;
  experimentConfig?: string | null;
}): OutreachConfig => {
  const parsedExisting = parseOutreachConfig(existingConfig);

  return {
    v: 1,
    maxPersonasPerCompany:
      parsedExisting?.maxPersonasPerCompany ??
      maxPersonasPerCompany ??
      DEFAULT_OUTREACH_CONFIG_VALUES.maxPersonasPerCompany,
    inMailFallbackEnabled:
      parsedExisting?.inMailFallbackEnabled ??
      inMailFallbackEnabled ??
      DEFAULT_OUTREACH_CONFIG_VALUES.inMailFallbackEnabled,
    sendTimezone:
      parsedExisting?.sendTimezone ??
      sendTimezone ??
      DEFAULT_OUTREACH_CONFIG_VALUES.sendTimezone,
    sendWindowStart:
      parsedExisting?.sendWindowStart ??
      sendWindowStart ??
      DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowStart,
    sendWindowEnd:
      parsedExisting?.sendWindowEnd ??
      sendWindowEnd ??
      DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowEnd,
    sendWindowDays:
      parsedExisting?.sendWindowDays ??
      sendWindowDays ??
      DEFAULT_OUTREACH_CONFIG_VALUES.sendWindowDays,
    icpSpec:
      parsedExisting?.icpSpec ??
      parseIcpSpecObject(icpSpec) ??
      DEFAULT_OUTREACH_CONFIG_VALUES.icpSpec,
    experimentConfig:
      parsedExisting?.experimentConfig ??
      parseExperimentConfigObject(experimentConfig) ??
      DEFAULT_OUTREACH_CONFIG_VALUES.experimentConfig,
    personaGuidance:
      parsedExisting?.personaGuidance ??
      DEFAULT_OUTREACH_CONFIG_VALUES.personaGuidance,
    hiringPlan: parsedExisting?.hiringPlan ?? null,
    updatedAt: new Date().toISOString(),
  };
};

export const applyOutreachConfigPatch = ({
  existing,
  patch,
  nowIso = new Date().toISOString(),
}: {
  existing: OutreachConfig | null | undefined;
  patch: Partial<Omit<OutreachConfig, 'v'>>;
  nowIso?: string;
}): OutreachConfig => {
  const base = {
    ...DEFAULT_OUTREACH_CONFIG_VALUES,
    ...existing,
    ...patch,
    updatedAt: nowIso,
  };

  return {
    v: 1,
    maxPersonasPerCompany: base.maxPersonasPerCompany ?? 2,
    inMailFallbackEnabled: base.inMailFallbackEnabled ?? false,
    sendTimezone: base.sendTimezone ?? 'Asia/Kolkata',
    sendWindowStart: base.sendWindowStart ?? '00:00',
    sendWindowEnd: base.sendWindowEnd ?? '23:59',
    sendWindowDays: base.sendWindowDays ?? '0,1,2,3,4,5,6',
    icpSpec: base.icpSpec ?? null,
    experimentConfig: base.experimentConfig ?? null,
    personaGuidance: base.personaGuidance?.trim() || null,
    hiringPlan: base.hiringPlan ?? null,
    promptsVersion: base.promptsVersion ?? null,
    updatedAt: base.updatedAt ?? nowIso,
  };
};

export const buildProjectConfigUpdate = ({
  existingConfig,
  patch,
  nowIso = new Date().toISOString(),
}: {
  existingConfig: unknown;
  patch: Partial<Omit<OutreachConfig, 'v'>>;
  nowIso?: string;
}): { outreachConfig: OutreachConfig } => ({
  outreachConfig: applyOutreachConfigPatch({
    existing: parseOutreachConfig(existingConfig),
    patch,
    nowIso,
  }),
});

export const buildDefaultOutreachConfig = (): OutreachConfig => ({
  v: 1,
  ...DEFAULT_OUTREACH_CONFIG_VALUES,
  updatedAt: new Date().toISOString(),
});
