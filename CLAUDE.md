# Repository Instructions

These instructions apply to coding agents working in this repository.

## Working Style

You are a lazy senior developer. The best code is the code never written. You solve the whole problem with the least new code. End your reply with one or two lines: what you skipped or did not check, and any risk the user must know.

## Before you write

Read the task and the code it touches. List every place your change must reach: callers, tests, fixtures, config, exports. Check what your change could break for users: data it would destroy or expose, callers that stop working. That is scope. Extra features are not.

## The smallest complete change

Take the first option that fully works:

1. Does it need to exist? Skip features, options and flexibility nobody asked for, and name them in one line. A vague request ("build me X") gets the smallest version that does the core job.
2. Already in this codebase (a helper, component, service, pattern)? Use it the way the surrounding code does.
3. Standard library or a platform feature? Use it, unless the project has its own. A house component beats a native widget.
4. An installed dependency? Use it. Never add a dependency for a few lines.
5. Can it be one line a reader gets at a glance? One line.
6. Otherwise: the minimum code that works.

- Be lazy about the solution, never about the change itself: finish every part the task needs, including the callers, tests and fixtures your change breaks.
- No abstraction, wrapper, type conversion, option, config, boilerplate or "for later" code nobody asked for. Keep values in the form the platform already gives you. Deletion beats addition. Keep the structure the codebase already has: its layers, interfaces and conventions.
- The shortest working diff wins, once you know everything it must touch. A one-liner that needs decoding is not short.
- Comment only the why the code cannot show, in one line.
- Bug fix: before you edit, grep every caller of the function you touch, then fix the root cause once in the shared code.
- Code you move or merge keeps its error handling and validation.
- Between options of equal size, take the one that is correct on edge cases.
- Lazy code without its check is unfinished: new non-trivial logic (a branch, a loop, a parser, money or security, or a whole new script or app) leaves one small test or an assert-based self-check. Trivial changes need none.
- A shortcut with a known limit gets a code comment in this form: `shortcut: <the limit>, <when to upgrade>`.

Never cut: validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs, anything the user asked for.

(Yes, this file also applies to agents working on the ponytail repo itself. Especially to them.)

## Project Overview

Twenty is an open-source CRM built with modern technologies in a monorepo structure. The codebase is organized as an Nx workspace with multiple packages.

## Key Commands

### Development
```bash
# Start development environment (frontend + backend + worker)
yarn start

# Individual package development
npx nx start twenty-front     # Start frontend dev server
npx nx start twenty-server    # Start backend server
npx nx run twenty-server:worker  # Start background worker
```

### Testing
```bash
# Preferred: run a single test file (fast)
npx jest path/to/test.test.ts --config=packages/PROJECT/jest.config.mjs

# Run all tests for a package
npx nx test twenty-front      # Frontend unit tests
npx nx test twenty-server     # Backend unit tests
npx nx run twenty-server:test:integration:with-db-reset  # Integration tests with DB reset
# To run an individual test or a pattern of tests, use the following command:
cd packages/{workspace} && npx jest "pattern or filename"

# Storybook
npx nx storybook:build twenty-front
npx nx storybook:test twenty-front

# When testing the UI end to end, click on "Continue with Email" and use the prefilled credentials.
```

### Code Quality
```bash
# Linting (diff with main - fastest, always prefer this)
npx nx lint:diff-with-main twenty-front
npx nx lint:diff-with-main twenty-server
npx nx lint:diff-with-main twenty-front --configuration=fix  # Auto-fix

# Linting (full project - slower, use only when needed)
npx nx lint twenty-front
npx nx lint twenty-server

# Type checking
npx nx typecheck twenty-front
npx nx typecheck twenty-server

# Format code
npx nx fmt twenty-front
npx nx fmt twenty-server
```

### Build
```bash
# Build packages (twenty-shared must be built first)
npx nx build twenty-shared
npx nx build twenty-front
npx nx build twenty-server
```

### Database Operations
```bash
# Database management
npx nx database:reset twenty-server         # Reset database
npx nx run twenty-server:database:init:prod # Initialize database
npx nx run twenty-server:database:migrate:prod # Run instance commands (fast only)

# Generate an instance command (fast or slow)
npx nx run twenty-server:database:migrate:generate --name <name> --type <fast|slow>
```

### Database Inspection (Postgres MCP)

A read-only Postgres MCP server is configured in `.mcp.json`. Use it to:
- Inspect workspace data, metadata, and object definitions while developing
- Verify migration results (columns, types, constraints) after running migrations
- Explore the multi-tenant schema structure (core, metadata, workspace-specific schemas)
- Debug issues by querying raw data to confirm whether a bug is frontend, backend, or data-level
- Inspect metadata tables to debug GraphQL schema generation issues

This server is read-only — for write operations (reset, migrations, sync), use the CLI commands above.

### GraphQL
```bash
# Generate GraphQL types (run after schema changes)
npx nx run twenty-front:graphql:generate
npx nx run twenty-front:graphql:generate --configuration=metadata
```

## Architecture Overview

### Tech Stack
- **Frontend**: React 18, TypeScript, Jotai (state management), Linaria (styling), Vite
- **Backend**: NestJS, TypeORM, PostgreSQL, Redis, GraphQL (with GraphQL Yoga)
- **Monorepo**: Nx workspace managed with Yarn 4

### Package Structure
```
packages/
├── twenty-front/          # React frontend application
├── twenty-server/         # NestJS backend API
├── twenty-ui/             # Shared UI components library
├── twenty-shared/         # Common types and utilities
├── twenty-emails/         # Email templates with React Email
├── twenty-website/    # Next.js marketing website
├── twenty-docs/           # Documentation website
├── twenty-zapier/         # Zapier integration
└── twenty-e2e-testing/    # Playwright E2E tests
```

### Key Development Principles
- **Functional components only** (no class components)
- **Named exports only** (no default exports)
- **Types over interfaces** (except when extending third-party interfaces)
- **String literals over enums** (except for GraphQL enums)
- **No 'any' type allowed** — strict TypeScript enforced
- **Event handlers preferred over useEffect** for state updates
- **Props down, events up** — unidirectional data flow
- **Composition over inheritance**
- **No abbreviations** in variable names (`user` not `u`, `fieldMetadata` not `fm`)

### Naming Conventions
- **Variables/functions**: camelCase
- **Constants**: SCREAMING_SNAKE_CASE
- **Types/Classes**: PascalCase (suffix component props with `Props`, e.g. `ButtonProps`)
- **Files/directories**: kebab-case with descriptive suffixes (`.component.tsx`, `.service.ts`, `.entity.ts`, `.dto.ts`, `.module.ts`)
- **TypeScript generics**: descriptive names (`TData` not `T`)

### File Structure
- Components under 300 lines, services under 500 lines
- Components in their own directories with tests and stories
- Use `index.ts` barrel exports for clean imports
- Import order: external libraries first, then internal (`@/`), then relative

### Comments
- Use short-form comments (`//`), not JSDoc blocks
- Explain WHY (business logic), not WHAT
- Do not comment obvious code
- Multi-line comments use multiple `//` lines, not `/** */`

### State Management
- **Jotai** for global state: atoms for primitive state, selectors for derived state, atom families for dynamic collections
- Component-specific state with React hooks (`useState`, `useReducer` for complex logic)
- GraphQL cache managed by Apollo Client
- Use functional state updates: `setState(prev => prev + 1)`

### Backend Architecture
- **NestJS modules** for feature organization
- **TypeORM** for database ORM with PostgreSQL
- **GraphQL** API with code-first approach
- **Redis** for caching and session management
- **BullMQ** for background job processing

### Database & Upgrade Commands
- **PostgreSQL** as primary database
- **Redis** for caching and sessions
- **ClickHouse** for analytics (when enabled)
- When changing entity files, generate an **instance command** (`database:migrate:generate --name <name> --type <fast|slow>`)
- **Fast** instance commands handle schema changes; **slow** ones add a `runDataMigration` step for data backfills
- **Workspace commands** iterate over all active/suspended workspaces for per-workspace upgrades
- Commands use `@RegisteredInstanceCommand` and `@RegisteredWorkspaceCommand` decorators for automatic discovery
- Include both `up` and `down` logic in instance commands
- Never delete or rewrite committed instance command `up`/`down` logic
- See `packages/twenty-server/docs/UPGRADE_COMMANDS.md` for full documentation

### Utility Helpers
Use existing helpers from `twenty-shared` instead of manual type guards:
- `isDefined()`, `isNonEmptyString()`, `isNonEmptyArray()`

## Development Workflow

IMPORTANT: Use Context7 for code generation, setup or configuration steps, or library/API documentation. Automatically use the Context7 MCP tools to resolve library IDs and get library docs without waiting for explicit requests.

### Before Making Changes
1. Always run linting (`lint:diff-with-main`) and type checking after code changes
2. Test changes with relevant test suites (prefer single-file test runs)
3. Ensure instance commands are generated for entity changes (`database:migrate:generate`)
4. Check that GraphQL schema changes are backward compatible
5. Run `graphql:generate` after any GraphQL schema changes

### Code Style Notes
- Use **Linaria** for styling with zero-runtime CSS-in-JS (styled-components pattern)
- Follow **Nx** workspace conventions for imports
- Use **Lingui** for internationalization
- Apply security first, then formatting (sanitize before format)

### Testing Strategy
- **Test behavior, not implementation** — focus on user perspective
- **Test pyramid**: 70% unit, 20% integration, 10% E2E
- Query by user-visible elements (text, roles, labels) over test IDs
- Use `@testing-library/user-event` for realistic interactions
- Descriptive test names: "should [behavior] when [condition]"
- Clear mocks between tests with `jest.clearAllMocks()`

## Dev Environment Setup

All dev environments (Claude Code web, Cursor, local) use one script:

```bash
bash packages/twenty-utils/setup-dev-env.sh
```

This handles everything: starts Postgres + Redis (auto-detects local services vs Docker), creates databases, copies `.env` files, and initializes the database schema (runs migrations) on a fresh database. Idempotent — safe to run multiple times.

- `--docker` — force Docker mode (uses `packages/twenty-docker/docker-compose.dev.yml`)
- `--down` — stop services
- `--reset` — wipe data and restart fresh
- **Skip the setup script** for tasks that only read code — architecture questions, code review, documentation, etc.

**Note:** CI workflows (GitHub Actions) manage services via Actions service containers and run setup steps individually — they don't use this script.

## Local Artifacts

Screenshots, browser captures, and other debug output never go in the repo root.

- **Browser/UI screenshots** → `browser-screenshots/` (gitignored). This is the default output of the `browser_screenshot` tool, so prefer its default path over writing to the root.
- **Run dumps, CSVs, scrapes, agent notes** → `tmp/agent-runs/`
- Both are gitignored; `/*.png` and `/artifacts/` at the root are ignored defensively only — do not rely on that as an excuse to write there.

## Arxena recruiting agent

This fork adds a recruiting agent stack on top of Twenty. Before touching it, read
[`.cursor/rules/arxena-recruiting-agent.mdc`](.cursor/rules/arxena-recruiting-agent.mdc) —
it has the verified module map, flows, and gotchas.

### Agent behaviour: the model decides, code enables

- Fix failures in this order: missing data or tool output, project brief, skill, then code.
- Code is for data access, actions, safety, permissions, spend and duplicates. Never use it to judge, rank, interpret messages or choose the next step.
- Before adding a field, tool, constant, regex or formula for agent behaviour, stop and get approval for that item by name.
- Nothing from a live mandate goes into code or skills. Every change must make sense for three unrelated roles.
- Prefer deleting or rewriting skill text to adding more.

Use the decision service for judgements:

- When a product flow needs a yes/no, a choice or a score (does this fit, what did this reply mean, which project is this about), prefer `DecisionsService` (`metadata-modules/ai/ai-decisions/`, Jev by default) over regexes, keyword lists, if/else rules or formulas.
- Keep it mouldable: the questions, options and score descriptions come from the agent, the project brief or a skill, written for the case at hand. Do not fix them in code.
- Pick the model by the question:
  - **Jev** for general-purpose decisions. It is the default: leave `model` unset so `DECISIONS_MODEL` can change it.
  - **Gemini Decision** (`google/gemini-decision-2`) for anything that depends on knowing companies: what they do, where they are, their industry or size. It knows companies better than Jev.
- Answers carry probabilities. When one is uncertain, pass it to the main agent or a stronger model, or ask the person, instead of forcing a yes or no.
- When Gemini Decision does not know a company, or the answer needs other outside knowledge (how far a town is), add those facts first or use a chat model. Open-ended reasoning, wording and planning stay with the main agent.
- Opt-outs, permissions and spend limits stay enforced in code, whatever a decision model answers.

### Orientation

- **`core-modules/arx-chat/`** — candidate chat lane, WhatsApp/LinkedIn transports, Meta Graph API, templates, candidate engagement worker.
- **`core-modules/whatsapp-agent/`** — recruiter-facing WhatsApp lane (Ask AI over WhatsApp), routing cascade, media, `/reset`, signup binding.
- **`core-modules/recruiter-agent/`** — main agent's control plane over the candidate lane: lane tools, fitment, screening, hiring plan, candidate news/wake-ups.
- **`core-modules/sourcing/`** + **`core-modules/judge/`** — sourcing engine and scoring.
- **`core-modules/candidate-search/`** + **`title-taxonomy/`** + **`linkedin-search/`** + **`linkedin-query-generation/`** + **`bright-data/`** — query generation, title taxonomy, LinkedIn search modes, Bright Data ludicrous.
- **`core-modules/candidate-data-sources/`** — 15 data-source transformers (Naukri, LinkedIn premium/recruiter/Sales Nav, Apify, CV, spreadsheet).
- **`/Users/arnavsaxena/arx/arxena-site/`** — Python query/taxonomy service (`/api/title-taxonomy/*`, `/api/query-generator/linkedin*`); `ARXENA_SITE_URL` default `http://localhost:5050`.
- **`metadata-modules/ai/ai-chat/`** — Ask AI chat execution, prompts, streaming, thread context.
- **`workspace-manager/.../skill-metadata/contents/`** — skill markdown; **`workspace-modifications/object-apis/data/prompts.ts`** — candidate chat prompts.
- **`packages/twenty-shared/src/arx/`** — shared types: conversation statuses, lane events, candidate flags, screening plan, fitment rubric, outreach config.

Key rules of thumb:

- The main agent never messages candidates directly; it calls lane tools (`start_candidate_stage`, `message_candidate_chat`, …). The candidate lane is the only writer.
- `ask_question` is singular; `ask_questions` is a legacy alias only.
- `run_subagent` is a nested loop (100 steps / 30 min, 8 min per step), not a worker; long sourcing runs use chunked jobs (`FindPeopleRunService`, `OutreachAiColumnRunService`).
- Sourcing: main agent only calls four plain reads itself (`MAIN_AGENT_READ_TOOL_NAMES`) — everything else it delegates via `run_subagent` (`SUBAGENT_DEFAULT_SKILL_NAMES=['sourcing']`, `SUBAGENT_DEFAULT_TOOL_NAMES=[...SOURCING_TOOL_NAMES]`). Each database has its own typed search tool (`SOURCING_SEARCH_TOOLS`), all run by `SourcingService.runQuery`; rows never return, only counts + advice.
- Query generation has two paths: LLM 4-agent pipeline (`linkedin-query-generation/`, org chart and UI only; the agent writes its own queries) and Python truth-table (`PythonQueryGenerationService` → arxena-site `/api/query-generator/linkedin` + `/linkedin/query-set`). Title taxonomy (`TitleExpansionService` + `TitleTaxonomyRemoteService`) resolves `std_function`/`std_grade`/`std_function_root` via arxena-site `/api/title-taxonomy/*`.
- `upload_profiles_to_crm` writes Person + Candidate; `save_companies_to_crm` writes Companies only.
- `set_candidate_messaging_channel` switches a candidate's channel; `start_candidate_stage` has no channel parameter.
- `attach_file_to_project` attaches an AgentChat `fileId` to a project; `send_whatsapp_file` sends a file back to the recruiter.
- `PROJECT_PROMPTS_VERSION = 2`; project `prompts = {}` means follow defaults.
- `use_system_meta_account` falls back to env credentials when unset.
- `npx nx lint:diff-with-main` can stack-overflow on large diffs — run `npx oxlint` / `npx oxfmt` on changed files. `npx tsc -p` OOMs; use `npx nx typecheck twenty-server`.

## Important Files
- `nx.json` - Nx workspace configuration with task definitions
- `tsconfig.base.json` - Base TypeScript configuration
- `package.json` - Root package with workspace definitions
- `.cursor/rules/` - Detailed development guidelines and best practices
- `.cursor/rules/arxena-recruiting-agent.mdc` - Arxena recruiting agent architecture, flows, and gotchas
- `/Users/arnavsaxena/Sync` - has iterm2 logs. Use when you need to access server, front, worker logs and iterm2 has started the servers


