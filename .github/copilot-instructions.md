# Copilot instructions — Arxena (Twenty fork)

This repo is a fork of Twenty CRM with an Arxena recruiting agent stack. Read
`.cursor/rules/arxena-recruiting-agent.mdc` for the full verified module map,
flows, and gotchas. `CLAUDE.md` has the project overview and commands.

## Arxena recruiting agent — quick orientation

- `packages/twenty-server/src/engine/core-modules/arx-chat/` — candidate chat lane, WhatsApp/LinkedIn transports, Meta Graph API, templates, candidate engagement worker, simulator.
- `packages/twenty-server/src/engine/core-modules/whatsapp-agent/` — recruiter-facing WhatsApp lane (Ask AI over WhatsApp): routing cascade, media, `/reset`, signup binding.
- `packages/twenty-server/src/engine/core-modules/recruiter-agent/` — main agent's control plane over the candidate lane: lane tools, fitment, screening, hiring plan, candidate news/wake-ups.
- `packages/twenty-server/src/engine/core-modules/sourcing/` + `judge/` — sourcing engine and scoring.
- `packages/twenty-server/src/engine/core-modules/candidate-search/` + `title-taxonomy/` + `linkedin-search/` + `linkedin-query-generation/` + `bright-data/` — query generation, title taxonomy, LinkedIn search modes, Bright Data ludicrous.
- `packages/twenty-server/src/engine/core-modules/candidate-data-sources/` — 15 data-source transformers (Naukri, LinkedIn premium/recruiter/Sales Nav, Apify, CV, spreadsheet).
- `/Users/arnavsaxena/arx/arxena-site/` — Python query/taxonomy service (`/api/title-taxonomy/*`, `/api/query-generator/linkedin*`); `ARXENA_SITE_URL` default `http://localhost:5050`.
- `packages/twenty-server/src/engine/metadata-modules/ai/ai-chat/` — Ask AI chat execution, prompts, streaming, thread context.
- `packages/twenty-server/src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/contents/` — skill markdown.
- `packages/twenty-server/src/engine/core-modules/workspace-modifications/object-apis/data/prompts.ts` — candidate chat prompts.
- `packages/twenty-shared/src/arx/` — shared types: conversation statuses, lane events, candidate flags, screening plan, fitment rubric, outreach config.

## Rules of thumb

- The main agent never messages candidates directly; it calls lane tools (`start_candidate_stage`, `answer_candidate_question`, …). The candidate lane is the only writer.
- `ask_question` is singular; `ask_questions` is a legacy alias only.
- `run_subagent` is a nested loop (100 steps / 10 min), not a worker; long sourcing runs use chunked jobs (`FindPeopleRunService`, `OutreachAiColumnRunService`).
- Sourcing: main agent never calls sourcing tools directly — it delegates via `run_subagent` (`SUBAGENT_DEFAULT_SKILL_NAMES=['sourcing']`, `SUBAGENT_DEFAULT_TOOL_NAMES=[...SOURCING_TOOL_NAMES]`). `run_sourcing_query` is the single search tool (5 adapters: linkedin, harvest, bright-data, serp, web-llm); rows never return, only counts + advice.
- Query generation has two paths: LLM 4-agent pipeline (`linkedin-query-generation/`, Agent1 only for spec parsing) and Python truth-table (`PythonQueryGenerationService` → arxena-site `/api/query-generator/linkedin` + `/linkedin/query-set`). Title taxonomy (`TitleExpansionService` + `TitleTaxonomyRemoteService`) resolves `std_function`/`std_grade`/`std_function_root` via arxena-site `/api/title-taxonomy/*`.
- `upload_profiles_to_crm` writes Person + Candidate; `save_companies_to_crm` writes Companies only.
- `set_candidate_messaging_channel` switches a candidate's channel; `start_candidate_stage` has no channel parameter.
- `attach_file_to_project` attaches an AgentChat `fileId` to a project; `send_whatsapp_file` sends a file back to the recruiter.
- `PROJECT_PROMPTS_VERSION = 2`; project `prompts = {}` means follow defaults.
- `use_system_meta_account` falls back to env credentials when unset.
- `ext-sock-whatsapp` was removed; `WHATSAPP_WEB` is unsupported.
- `DEFAULT_WHATSAPP_GRAPH_VERSION = 'v27.0'`.
- `z.record(...)` rejects arrays — RAW_JSON fields cannot take arrays via CRUD tools.
- `mergeOtherFields` snake_cases keys; read both spellings.
- `execute_tool` serializes non-`ToolOutput` values (metadata/view tools) as JSON.
- `get_field_metadata` accepts `fieldName`; never guess SELECT/enum values — read `options[].value` first.
- `RecruiterAgentModule` and `AiModelsModule` are `@Global()`.
- `CandidateEngagementDataUpdateService` is constructed with `new`; use `candidate-lane-registry.util.ts`.
- `docs/` was deleted in commit `d673e1e6e1` — do not recreate unless asked.

## Commands

- Typecheck: `npx nx typecheck twenty-server`.
- `npx tsc --noEmit -p packages/twenty-server/tsconfig.json` fails with TS5103; `npx tsc -p` OOMs.
- `npx nx lint:diff-with-main` can stack-overflow on large diffs — run `npx oxlint` / `npx oxfmt` on changed files.
- Pre-existing failures to verify by stashing: `unipile-webhook-enqueue.spec.ts`, `load-skill.tool.spec.ts`, `outreach-workflow-graphs.spec.ts`, `chat-system-prompts.const.spec.ts`, `system-prompt-builder.service.spec.ts`.
- Server logs: `/Users/arnavsaxena/Sync/*.log` (iterm2); `tmp/agent-runs/tserv.log`.
- Prod: `ssh app.arxena.com`, `/home/ubuntu/twenty`, pm2 `twenty-server`, `twenty-worker`, `twenty-website`.
