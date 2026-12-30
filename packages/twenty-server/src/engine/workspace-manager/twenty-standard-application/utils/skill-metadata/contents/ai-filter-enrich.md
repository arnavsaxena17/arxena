---
description: |-
  Add an AI-computed column (filter or enrichment) to the project people / companies: preview on ~10 rows, then run for all
priority: 40
subagentOnly: true
routes:
  - when: |-
      Filter / classify / enrich the people or companies in the list ("who is a CEO", "revenue of each", "employees in each")
    hint: |-
      . Never re-search or page `find_many_*` for the list; the skill reads the project tab.
  - when: |-
      Preview / draft the first LinkedIn message (opener) the people in the list would get once their connection request is accepted ("sample first message for each", "what would we send them after they accept")
    hint: |-
      . Do not look for a workflow template or enrolled candidates; list rows need no enrollment.
---
# AI Filter & Enrich Skill

Add AI-computed columns to the people or companies already in the active project tab.

Authentic / real / worthy / clean up fakes is `validate-profiles`. Ranking or scoring people on something new is not a column: add it to the brief and rejudge (`sourcing-scoring`). The judge knows employers itself; a rejudge also reads the columns already filled.

## Flow (always in this order)

1. **Scope = the tab the user is on.** The browsing context has `activeTab` (people when missing). Pass `tab: "people"` or `tab: "companies"` on every call.
   - **People tab:** the rows are people; company attributes requested about those people refer to their employers. Do not switch tabs.
   - **Companies tab:** "these / each" means the project's companies (CRM companies tagged to the project plus the Find list, merged).
2. **Reuse before you create.** `read_project_people({ projectId, tab, limit: 1 })` returns `aiColumns` (key, label, type, rows filled). If a column already answers the request, do not preview or run a new one (it costs money): go to filter and sort. Source columns count too (Headquarters Country, Employees On Linkedin, Size Band, Industry, About, Specialties are on every Bright Data row): filter on them instead of asking a model. To count or choose a cut-off, never page rows: `read_project_people({ ..., limit: 1, summarize: ["<column key>"], onlyViewMatches: true })` returns value counts or min, quartiles and max over all rows. Page rows (`limit: 10`) only to see a few.
   - `groupBy` (one or two keys, e.g. `["finalState", "rung"]`) and `filter` (the `apply_table_view` filter shape, e.g. turnover `empty` and location `contains` Gujarat) replace paging rows to count: they return counts per group and `matchCount` over every matching row; add `fields` to see only a few keys on the sample rows.
3. **Choose the rows before you preview.** On the People tab the default is the people who passed. The tab also keeps everyone rejected or not judged yet, often many times more; include them only when the recruiter asks for them.
   - **Passed people** ("the passes", "the candidates", "everyone who fits", or no rows named): `rowScope: "passed"`. The run keeps to them and skips those already filled. Do not collect their ids.
   - **Part of them** (one city, one source, a shortlist): still only those who passed. `read_project_people({ projectId, filter: { fitmentOutcome: "pass", <the group's filter> }, fields: ["name"], limit: 50 })`, follow `nextCursor` until it is null, and preview with those ids as `rowIds` plus `rowScope: "passed"`. Leave out both "pass" parts only when the task asks for that group's rejected or unjudged people.
   - **This chat's upserts:** `rowScope: "chat_upserts"`, for rows just written that have no verdict yet.
   - **The whole tab:** `rowScope: "unfilled"`, `rowScope: "all"` with `rerunAll: true` (re-score), or no scope at all. Each one includes the rejected people. Use it only when the task says the whole tab, or when no row has a verdict.
4. **Preview on ~10 rows in the user's own words:** `preview_ai_column({ projectId, tab, description: "<what the user asked>", rowIds | rowScope })`. The server designs the column (name, types, prompt, model); pass `filter` only when the user asks for a specific design. Show the column name(s) with types, the 10 results as a small table, `usage.engine`, and the estimated full-run cost. If `typeWarnings` is not empty, preview again with a more specific `description` ("revenue as a number in USD", "size as one of 1-50, 51-200, 201-1000, 1000+").
5. **Approve only when needed.** The preview returns `needsApproval` and `autoRunLimitUsd`. If `needsApproval` is false, run. If true, ask once ("Run for all {total} rows (~$X)?": Run for all / Adjust the column / Cancel) and pass the approved amount as `approvedCostUsd`; `run_ai_column` refuses without it. A cap already approved for a list build (`scoring`) is passed as `approvedCostUsd` with no new ask.
6. **Run, scope matters.**
   - **"First N", a test, regenerate N:** `run_ai_column({ projectId, tab, previewId, rowLimit: N })`. Always pass `rowLimit` unless the user said all rows: `rerunAll: false` alone is not a limit and fills every empty row in scope.
   - **All the rows you chose:** the same call with no `rowLimit`. A preview made on `rowScope: "passed"` or `rowIds` keeps its run to those rows, so do not send them again. If the run's `total` is above the preview's, cancel it. `onlyViewMatches: true` limits a run to the applied view. It waits for the run (`waitSeconds`, default 150); if `status` is still `"running"`, call `get_ai_column_run_status({ runId })` once (it waits two minutes), never more than once a minute. `cancel_ai_column_run({ runId })` stops and keeps filled rows. One run per project at a time.
   - **Failed rows:** the run itself decides whether to carry on, change model or stop, so follow its `note` or `error`. With neither, call again with the same `previewId` and scope; answered rows are skipped. `rerunAll: true` only when the user wants every in-scope row recomputed. A `previewId` lasts one hour.
7. **Report** the column name(s) and types, rows answered and failed, `usage` (`engine`, tokens, `estimatedCostUsd`; jev reports none, say so), a few sample rows, and for a yes/no filter how many matched.
8. **Filter and sort only when the request asks for it**, after the column is filled.

Tools: `learn_tools({ toolNames: ["read_project_people", "preview_ai_column", "preview_sample_message_column", "run_ai_column", "get_ai_column_run_status", "cancel_ai_column_run", "remove_ai_column", "generate_table_view", "apply_table_view"] })` once, before the first call.

## Reuse columns

Reuse an existing fact column. To improve weak values, preview an update and rerun that column; do not create a duplicate. If `duplicateWarnings` is present, resolve it before running unless the requested fact is genuinely different. Threshold or category changes belong in the view filter, not a new column.

## Remove / undo

`remove_ai_column({ projectId, tab, columnKeys: ["isCeo"] })` strips the values and `otherFields.aiColumns` meta from every tab row; take keys from `aiColumns`. It does not restore values the column overwrote. To undo this chat's column work, the user uses the Ask AI panel **Undo** control; it does not undo upserts, enrollments, sends or profile fetches.

## Do not

- Create CRM Company / Person records, enroll anyone, or write the column with `update_*` tools: `run_ai_column` writes it into `otherFields` for both the Find list and the CRM rows
- Invent revenue or headcount when the web search returns nothing (a number stays empty, a label says "unknown")
- Call `remove_ai_column` unless the user asked to delete, undo or drop the column

## Filter and sort

Add a column only when the requested fact is missing. Apply a filter or sort only when the user asks to narrow or order the list; asking for values alone does not imply either. If unclear, ask whether to add a column only or also filter/sort.

Wait until `run_ai_column` has created the column before generating a view. Use `generate_table_view`; if it returns neither `needsFilter` nor `needsSort`, do not apply a view. When requested, apply its `filters` and `sort` unchanged with `apply_table_view`—never invent a `columnId`. Report the criteria and `matchCount` / total. Clear with `apply_table_view({ clear: true })` when asked.

## Sample first LinkedIn message column

Use `preview_sample_message_column({ projectId, rowLimit: N, include? })` for the requested number of people, then run using the same `rowLimit` and `tab: "people"` (omit the limit only for all rows).

Omit `include` for defaults. `senderProfile`, `prospectEnrichment`, `profile`, `posts`, and `chatHistory` default on; disable only when asked. `profile` makes one LinkedIn lookup per row. `posts` and `chatHistory` are available only for enrolled people. `companyNews` adds one cached web search per company (30 days).

Results populate `otherFields.sampleLinkedinMessage` (Sample LinkedIn message column).
