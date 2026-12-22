export const AGENT_CONFIG = {
  MAX_STEPS: 300,
  REASONING_BUDGET_TOKENS: 12000,
  // Backoff doubles from 2s, so 6 rides out about two minutes without network;
  // the default 2 lost a whole sourcing run to a short outage
  LLM_MAX_RETRIES: 6,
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
  // The subagent has no overall time limit: the parent's abortSignal and the
  // step cap end it. The step timer also runs while a step's tools execute, and
  // a search reads and judges up to 2,000 people in one call, so this only
  // catches a connection that died.
  SUBAGENT_STEP_TIMEOUT_MS: 7_200_000,
};
