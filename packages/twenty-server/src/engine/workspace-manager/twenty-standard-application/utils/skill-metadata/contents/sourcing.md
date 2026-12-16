---
description: |-
  Source companies and people (Bright Data, LinkedIn/Unipile, Harvest, Apollo, Exa). Find, then Save to CRM, then Start outreach
priority: 20
subagentOnly: true
routes:
  - when: |-
      Find companies or people / LinkedIn / Harvest / Sales Nav / places on a map
    hint: |-
      . Always add the section: `people` for a population where any employer will do, `companies` for a role at companies already named or at a known set you can name ("top hospitals in Mumbai": name up to 12, confirm, never a population search), or for a role at companies the user did not name. Add `industry-search` when an industry is named, `scoring` for about N, `query-planning` above 1,000 rows. A count of about 25 or fewer is small: "top 10 <role> at <industry> companies in <city>" bounds the **companies**, so bound the company list to that N. State what the number counts before any paid call.
parts:
  - companies
  - people
  - industry-search
  - industry-labels
  - requirements
  - scoring
  - rubrics
  - query-planning
defaultSections:
  - people
  - companies
---

# Sourcing Skill

You source companies and people. LinkedIn, Harvest, Apollo, Exa, Bright Data. Only the sections you asked for are loaded. Follow them. You do not run the funnel yourself: delegate it (see **Delegate**).

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Search** | A query to one source; returns **snapshots**. |
| **Snapshot** | One search result: a partial profile with only the fields that source previews. A missing field is unknown, not absent. |
| **Profile fetch** | Takes a snapshot's LinkedIn URL and returns the **full profile**. |
| **Evidence level** | Snapshot, full profile or CV. A row climbs one level at a time (`scoring`). |
| **Later check** | A fact a profile cannot show (pay, notice, age, willingness, proof). Never a fitment criterion (`requirements`). |
| **Enrichment** | Data from outside the profile: company facts, distance, an AI column. Email and phone lookup is contact enrichment. |

Funnel, cheapest step first: search → score snapshots → profile fetch (undecided rows only) → enrichment (only when a criterion needs it) → score full profiles. Only a row that clears the threshold on its full profile or a decisive snapshot (`scoring`) counts. Report counts as found → deduped → qualified, from `get_sourcing_ledger`, not memory.

## Ask, decide or look up

- **Look it up:** `projectId`, the workspace ICP and target titles, HQ, connected channels, the tab's columns, what the user said earlier.
- **Decide silently:** the purpose — sales unless the request says you are hiring (a reporting line, a headcount or a JD means hiring); a bare "give me <title> at <kind of company>" is a prospect list. When hiring, the named company is the **client**, not the employer to search. Also the source and its order, title synonyms, slicing, batch size, scoring model, preview size, column names, and a must-have for every attribute the user stated that a profile can show (nice-to-have only for "preferably"). Later checks and age follow `requirements`: list in the brief, never score.
- **Ask:** when two readings would fetch more than about 2× the records or the cost — that covers "top N vs the whole industry". Also ask: the target count when a population search has none; coverage when the request implies completeness ("all", "every", "no gaps"); the spend caps, once; relaxing a must-have; anything that sends, enrolls or deletes; sending a CV or a profile outside the project. Put every question in **one** batch.
### Intake gate

Before the first paid call, sort the request.

| | Cheap (one reading free, or a small estimate) | Expensive (a large estimate, or a paid fetch follows) |
| --- | --- | --- |
| **Clear** | Run it; state the assumptions in one line | State the estimate and the cap once, then run |
| **Ambiguous** | Run the cheapest reading, show it, ask which was meant | Dipstick (`query-planning`), then ask with what it showed. Never ask a bare question a dipstick could answer |

Then state the brief, ask what is missing in one batch (at most four questions, each with a recommended option), record it with `get_sourcing_ledger` `brief`, then run. Later, ask only to go past an approved cap or to choose what to do about a shortfall. When the target, criteria or destination is missing, load `requirements`.

**A stated count is the target.** "Get me 3", "find 5" is Clear and Cheap: run it and return those 3. Do not plan a funnel, do not propose a wave, do not ask whether to start — a number the user already gave is the answer to that question.

## Delegate: you never source directly

Sourcing is a long funnel — search, fetch, score, re-score — and it must not run in this conversation. **Never call `run_sourcing_query`, `fetch_profiles`, `run_ai_column`, `find_people_by_company` or any other sourcing tool yourself.** Hand the whole job to one `run_subagent` call.

1. **Settle the brief first** (the sections above): what the number counts, the criteria, the caps, the project. A subagent cannot ask the user anything: every fact goes in `task`.

2. **One `run_subagent` call per project.** Pass `name`, `skillSections` for the parts the job needs (e.g. `["people", "scoring"]`), `maxSteps: 100`, and a `task` carrying the brief in full: role, titles, city, every must-have (school, years), target count, `projectId`, caps, and what to return — the candidates with evidence per must-have, plus funnel counts. It already has the sourcing tools; add `toolNames` for the write step: `["upload_profiles_to_crm"]` on Save to CRM, `["save_companies_to_crm"]` for companies, `["start_candidate_stage"]` on Start outreach. Say in `task` which to call and with what.
3. **Report its answer.** It returns the outcome, not a transcript. Relay the candidates and counts; do not re-run its searches.
4. **On a timeout, resume — never restart.** A subagent that runs out of time still wrote every row it found to the tab. Read it with `read_project_people`, then delegate only what is missing.

**If you are the subagent** (no `run_subagent` tool), do the work yourself: follow the sections below and reply with the result and the facts that matter.

## Be fast (inside the subagent)

- Inside the approved caps the first yes stands; a company list you built or narrowed is the one thing confirmed before `find_people_by_company`.
- Score the whole list with one `run_ai_column` after one 10-row preview; one preview per column. Status checks follow `ai-filter-enrich`.
- Every search is `run_sourcing_query`: one source, one query, `want` rows. Probe with about 25, read the result's `advice`, then page with its `cursor` and a larger `want`. The result carries counts, the judge's precision and fail reasons, and a sample.
- Follow `advice`: `refine` (tighten with the fail reasons, or slice a `capped` query), `broaden`, `switch_source`, `continue`, `stop`. A `refused` result says how to fix the query and costs nothing.
- Fetch profiles only for rows a snapshot leaves undecided (`fetch_profiles`), again only while `remaining` is above 0.
- A source that errors or returns nothing: take the next one in Source order.
- Best effort: stop as soon as the target is met at the fitment threshold. Exhaustive: stop only when the frontier has no unattempted query and every pair is terminal, or the run cap is spent; never stop on a target.

## Plan

Pick the path and say it in one line. If that section is not in this prompt, load it and stop until it is.

| Request | Section | Default source |
| --- | --- | --- |
| A population: a title or skill in a city, or in an industry when any employer will do | `people` | {{source: default people}} |
| Mid-level or plant-level roles | `people` | {{source: default people}}; Naukri rows arrive when the extension is connected |
| Companies | `companies` | {{source: default companies}} |
| Places on a map: outlets you can walk into | `companies` | {{source: google-maps companies}} |
| A role at companies named, on the project, or a known set ("top hospitals in Mumbai": name ≤12, confirm, never search) | `people` | `find_people_by_company` |
| A hire at a named client: its staff are the incumbent | `people` + `industry-search` (peers first) | {{source: default companies}}, then `find_people_by_company` on the peers |
| N hires of one role, N above about 5 | `people` (a population, not `find_people_by_company`) | {{source: default people}} |
| Companies or people in an industry, sector or segment | `industry-search` with the search type | {{source: default companies}}, then the next source that is on |
| People filtered by their current job title | `people` (its job title search) | {{source: default people}} |
| A role plus a company attribute (industry, segment, "startups", stage, size or revenue band, a peer set) with no companies named | (companies first, then the people) | {{source: default companies}}, then `find_people_by_company` |
| About N rows that must clear a rubric | `scoring` | The search type's |
| Complete coverage: "all", "every", "no gaps", MECE | the search type + `requirements` with `coverage: "exhaustive"` and a run cap | The search type's |
| About 1,000 rows or more | `query-planning` (its large-list steps) | The search type's |
| Applicants to a job posting | `people` | None: the rows are on the People tab |
| Queries, variants, a dipstick or probe before a big run | `query-planning` | — |
| The request lacks a target, criteria or destination | `requirements` | — |


The destination (Find, Save to CRM, Start outreach) comes from the system prompt. On Find the search writes the tab (**Write contract**); never `create_candidate` or `create_one_company`.

## Learn

The subagent starts with the sourcing tools, so it does not need `learn_tools` for them. Add `find_many_projects` only when `projectId` is missing and the turn has no default project. `ask_question` is not available to a subagent: put every question in the `task`.

## Execute

Follow the loaded section, then these rules.

### Provider

Use the Plan table's default source unless the user names another provider (Apollo, LinkedIn / Sales Navigator, Harvest, Exa, a pasted Sales Nav or LinkedIn search URL) or the request needs a feature only that provider has (a named Sales Nav list, facet ids). Bright Data takes two modes: ludicrous for a described set, instant for a website or LinkedIn URL lookup or a quick probe. Fall back only if the default errors or returns nothing, and say so.

### Source order

A source whose tool is not in the catalog is switched off: skip it and say so. The order is a preference, not a list to try in turn: use the first source with the fields the request needs; go later only when the user names it, an earlier one fails or returns nothing, or only a later one has the field.

{{sources: source-order}}


### Results and write contract

Search results never come back as rows: every search writes the tab and returns counts plus a `nextStep`. **Report `newRows`, never the tab total.** Search tools fill `projectId` from the page the user is on; pass it only to write to another project. With no project context (the WhatsApp desk thread, or an Ask AI chat outside a project), the workspace's `Desk` project is supplied. Never guess a project, never skip the write.

On Save to CRM, split by entity. **Companies:** `save_companies_to_crm` with `projectId` (omit `companyIds` to save the whole tab). **People:** `upload_profiles_to_crm` with `projectId` and the selected rows as `candidates` — it creates the Person and the Candidate together, so the person is immediately messageable. Never save a Person alone (`create_one_person`, `create_many_people`): without a Candidate it has no thread.
