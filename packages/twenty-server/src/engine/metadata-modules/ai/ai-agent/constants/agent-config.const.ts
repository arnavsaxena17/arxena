export const AGENT_CONFIG = {
  MAX_STEPS: 300,
  REASONING_BUDGET_TOKENS: 12000,
  // The workflow queue runs one job at a time, so a provider call that never
  // answers freezes every other run behind it. Fail fast instead.
  LLM_STEP_TIMEOUT_MS: 120_000,
  LLM_TOOL_LOOP_TIMEOUT_MS: 600_000,
  LLM_STRUCTURED_OUTPUT_TIMEOUT_MS: 120_000,
  // A subagent is a delegated subtask, not a second main run, so it is capped
  // below MAX_STEPS. The cap still has to fit a real sourcing funnel (search,
  // fetch, score, save), which runs well past 40 steps: a 40-step / 5-minute
  // budget aborted mid-funnel and threw away every row it had already found.
  SUBAGENT_MAX_STEPS: 100,
  // Matches the parent loop: the parent is blocked on the subagent anyway, so
  // the parent's own abortSignal is the real ceiling.
  SUBAGENT_TOOL_LOOP_TIMEOUT_MS: 1_800_000,
  // The step timer also runs while a step's tools execute, so it must exceed
  // the longest subagent tool call (run_sourcing_query pages for ~6 minutes)
  SUBAGENT_STEP_TIMEOUT_MS: 480_000,
};
