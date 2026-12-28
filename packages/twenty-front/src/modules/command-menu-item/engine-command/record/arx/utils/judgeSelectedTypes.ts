// Mirrors the server's RejudgePreview
// (twenty-server sourcing/rejudge/rejudge-people.service.ts)

export type JudgeScoreBand = { min: number; max: number };

export type JudgeCriterionPreview = {
  key: string;
  description: string;
  mustHave: boolean;
  weight: number;
};

export type JudgeScoringDimension = {
  key: string;
  weight: number;
  anchors: { high: string; mid: string; low: string };
};

export type JudgeRecordPreview = {
  id: string;
  name: string;
  stage: 'snapshot' | 'profile';
  text: string;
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
