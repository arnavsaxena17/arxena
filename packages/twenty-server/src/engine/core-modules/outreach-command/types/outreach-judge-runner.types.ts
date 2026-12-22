// Judging runs as a mode of the AI column run, so it shares its queue,
// progress bar, Stop and stall recovery. The judge itself lives in the
// sourcing module, which imports this one, so the run resolves it by this
// token instead of importing it.

export type OutreachJudgeChunkInput = {
  workspaceId: string;
  projectId: string;
  rowIds: string[];
  // false skips the decision-model screen
  screen?: boolean;
  savePassesToCrm: boolean;
  threadId?: string;
  workspaceMemberId?: string;
  userId?: string;
};

export type OutreachJudgeChunkResult = {
  judged: number;
  // Judgeable rows the model gave no verdict for
  notJudged: number;
  newlyPassed: number;
  lostPass: number;
  // "name | title | company" of each new pass
  newlyPassedPeople: string[];
};

export type OutreachJudgeRunner = {
  // undefined when the project has no requirement to judge against
  judgeChunk(
    input: OutreachJudgeChunkInput,
  ): Promise<OutreachJudgeChunkResult | undefined>;
};

export const OUTREACH_JUDGE_RUNNER = 'OUTREACH_JUDGE_RUNNER';
