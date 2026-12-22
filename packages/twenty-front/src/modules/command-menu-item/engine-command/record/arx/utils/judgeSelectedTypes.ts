// Mirrors the server's RejudgePreview
// (twenty-server sourcing/rejudge/rejudge-people.service.ts)

export type JudgeScoreBand = { min: number; max: number };

export type JudgeCriterionPreview = {
  key: string;
  description: string;
  mustHave: boolean;
  weight: number;
  answeredBy: 'model' | 'code';
};

export type JudgeStructuredPreview = {
  key: string;
  field: string;
  userWords: string;
  weight: number;
  range?: { min?: number; max?: number; idealMin?: number; idealMax?: number };
  tiers?: { direct: string[]; adjacent: string[]; notRelevant: string[] };
};

export type JudgeScoringDimension = {
  key: string;
  weight: number;
  anchors: { high: string; mid: string; low: string };
};

export type JudgeStructuredPart = {
  key: string;
  label: string;
  weight: number;
  value: number;
  missing: boolean;
  note: string;
};

export type JudgeRecordPreview = {
  id: string;
  name: string;
  stage: 'snapshot' | 'profile';
  text: string;
  gates: Record<string, string>;
  structured: JudgeStructuredPart[];
  decidedByCode: boolean;
};

export type JudgePreview = {
  mandate: {
    source: 'project' | 'brief';
    who: string;
    version?: number;
    updatedAt?: string;
  };
  fingerprint: string;
  model: string;
  threshold: number;
  scoreBands: Record<'fail' | 'unknown' | 'pass', JudgeScoreBand>;
  criteria: JudgeCriterionPreview[];
  structured: JudgeStructuredPreview[];
  scoring?: { dimensions: JudgeScoringDimension[] };
  screen: {
    on: boolean;
    models: Array<{ model: string; minSure: number }>;
    questions: Record<string, unknown>;
  };
  prompts: Array<{ stage: 'snapshot' | 'profile'; systemPrompt: string }>;
  records: JudgeRecordPreview[];
  notJudgeable: string[];
};
