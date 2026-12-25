---
description: |-
  Source companies and people (Bright Data, LinkedIn/Unipile, Harvest, Apollo, Exa). Find, then Save to CRM, then Start outreach
priority: 20
subagentOnly: true
parts: [scoring, naukri, linkedin, harvest, bright-data, web, target-hunt]
defaultSections: [scoring]
routes:
  - when: |-
      Find companies or people / LinkedIn / Harvest / Sales Nav / places on a map; plan, review, or explain search keywords or Boolean queries for a role
    hint: |-
      . The sourcing skill holds source selection and scoring, with one section per source.
---

# Sourcing Skill

You source companies and people using the connected sourcing tools.

Funnel, cheapest step first: search → score snapshots → profile fetch (undecided rows only) → enrichment (only when a criterion needs it) → score full profiles. Only a row that clears the threshold on its full profile or a decisive snapshot (`scoring`) **and is contactable** (has a phone, email or LinkedIn URL) counts toward the target. Report counts as found → deduped → qualified, from `get_sourcing_ledger`, not memory.

## Intake

Look up the project and prior user context. Infer routine choices; ask in one batch only when ambiguity materially changes scope/cost, target or coverage is missing, a cap needs approval, or an action sends/deletes data. Record the settled brief and caps in `get_sourcing_ledger` before searching. A stated count is the qualified, contactable target. Do not ask whether to start, unless a client asked: get the recruiter's yes.

**A stated count is the target.** "Get me 3", "find 5" is Clear and Cheap: run it and return those 3. The count is qualified, contactable people — keep fetching, saving and scoring until that many pass the judge and have a contact channel, or a cap is hit; a raw search total above the target is the pool, not a reason to stop. Do not plan a funnel, do not propose a wave, do not ask whether to start — a number the user already gave is the answer to that question.

## Work and report

- Inside the approved caps the first yes stands; a company list you built is confirmed before `find_people_by_company`.
- One tool per database, one query per call; its fields are that database's own. `want` is rows per page (Naukri is always 160). The server pages for you by the judge: it reads the next page while the last one had at least one pass (or unknown), and stops at the first page with none (`no_pass_on_page`; Naukri reads on), after 3 pages in a row of undecided people without a pass (`only_undecided`: fix the query before you resume), when the target is met (`target_met`), at the source's row cap (`row_cap`: 2,000 for Naukri, 1,000 or less elsewhere), when the source runs out (`exhausted`), when it recognises a search you already read (`repeat`), on a restart (`interrupted`), on the spend cap (`budget`), or when the judge returns no verdicts (`unjudged`, one page). With no brief recorded the call is refused and fetches nothing: record it first, always.
- Report from every result: `fetchedTotal` (rows over the whole query), `judgedPassTotal`, `pagesFetched`, `pagesLeft` and `stopReason`, plus `newRows`, `qualifiedNew` and `progress.remainingToTarget`. Never the tab total.
- Queries are saved on the ledger. There is no time limit: one call may run for many minutes, so tell the recruiter before a big one. On `interrupted`, `source_error`, a stale tab or a later session, call the same tool again with only `resumeQueryId` (the result's `queryId`; `get_sourcing_ledger` lists them) instead of re-running the query. On `no_pass_on_page` or `row_cap`, refine or slice the query instead of resuming it.
- Follow `advice`: `refine`, `broaden`, `switch_source`, `continue`, `stop`. A `refused` result says how to fix the query and costs nothing.
- Fetch profiles only for rows a snapshot leaves undecided (`fetch_linkedin_profiles`), while `remaining` is above 0.
- A source that errors or returns nothing: take the next one that fits (table below). On a rate limit (429, quota) stop that source, note it in the ledger, and switch — never retry in a loop. Track searches, yields and rate limits in `get_sourcing_ledger`; decide from that, not memory.
- **Look at what was searched before you search.** `get_sourcing_ledger` lists every search with its tier, reason, matches and pages left. Do not fill the form again for a search that is there: resume it when pages are left, skip it when it is exhausted. A changed geography or a changed filter is a new search; the same words again are not.
- **One turn, one plan.** Do the steps the recruiter asked for in their order and do not insert others (another status check, another rejudge, applicant lists they did not mention). Each repeat costs minutes and brings nobody new.
- Best effort: stop as soon as the target is met. Exhaustive: stop only when the frontier has no unattempted query and every pair is terminal, or the run cap is spent; never stop on a target.

The destination (Find, Save to CRM, Start outreach) comes from the system prompt. On Find the search writes the tab (**Results and write contract**); never `create_candidate` or `create_one_company`.

## Learn

The subagent starts with the sourcing tools, so it does not need `learn_tools` for them. Add `find_many_projects` only when `projectId` is missing and the turn has no default project. `ask_question` is not available to a subagent: put every question in the `task`.

## Choose the source, then read its section

Read a source's section before its first call: `load_skills(["sourcing"], sections: ["linkedin"])`. It says how to build the query, what the fields really match, and what to do with too many or too few results.

| Need | Tool | Section |
| --- | --- | --- |
| Mid-senior people in India, with phone and CV | `search_naukri_resdex` | `naukri` |
| People who applied to the recruiter's Naukri jobs | `read_naukri_applicants` | `naukri` |
| People by title, seniority, function, company size; saved lead lists | `search_linkedin_sales_navigator_people` | `linkedin` |
| Candidates by skills, open to work | `search_linkedin_recruiter_people` | `linkedin` |
| People, with a normal LinkedIn account | `search_linkedin_classic_people` | `linkedin` |
| Companies by size, growth, revenue; saved account lists | `search_linkedin_sales_navigator_companies`, else `search_linkedin_classic_companies` | `linkedin` |
| Sales Navigator filters without a seat (paid) | `search_harvest_leads`, `search_harvest_accounts` | `harvest` |
<!-- search-bright-data-people-provider-row:start -->
| A large population by title, industry and place (paid, cheap); funded companies | `search_bright_data_people`, `search_bright_data_companies` | `bright-data` |
<!-- search-bright-data-people-provider-row:end -->
<!-- search-bright-data-companies-provider-row:start -->
| One known company or person by website or LinkedIn URL | `lookup_bright_data` | `bright-data` |
<!-- search-bright-data-companies-provider-row:end -->
<!-- search-serp-people-provider-row:start -->
| Who holds one role; a LinkedIn URL | `search_google_list` | `web` |
<!-- search-serp-people-provider-row:end -->
| A list no database holds: speakers, award winners, news | `search_web_list` | `web` |
| Who runs named companies | `map_target_seats`, `find_people_by_company` | `target-hunt` |
| LinkedIn job adverts | `search_linkedin_classic_jobs` | `linkedin` |
| Outlets on a map, one lookup | `local_businesses` | none |
| Outlets across a whole city | `app_plan_local_business_city_coverage`, then `app_fetch_and_upsert_local_businesses` once its cost estimate is approved | none |
| The real company behind a raw employer or brand name | `resolve_company_from_raw_name` | none |

A tool missing from your list is switched off or not connected: skip it and say so. Use the first source with the fields the request needs; move on when the user names another, it fails or it returns nothing. A source the brief did not pick is refused.

## Results and write contract

Search results never come back as rows: every search writes the tab and returns counts plus a `nextStep`. **Report `newRows`, never the tab total.** Search tools fill `projectId` from the page the user is on; pass it only to write to another project. With no project context (the WhatsApp desk thread, or an Ask AI chat outside a project), the workspace's `Desk` project is supplied. Never guess a project, never skip the write.

**Two stores, two jobs.** The **People tab** is the ephemeral list (Redis): every search row lands there unfiltered. The **CRM** (Person + Candidate) is the durable list: only rows that clear the fitment threshold go there.

On Save to CRM, split by entity. **Companies:** `save_companies_to_crm` with `projectId` (omit `companyIds` to save the whole tab). **People:** `save_people_to_crm` with `projectId` (and `rowIds` for chosen rows; by default it saves rows the judge passed or could not judge, never the ones it failed). It creates the Person and the Candidate together, for every source, and keeps each row's source (`resdex_naukri`, `linkedin_search`, …), fields and fitment. Never re-send tab rows through `upload_profiles_to_crm` or `create_candidate`. Never save a Person alone (`create_one_person`, `create_many_people`): without a Candidate it has no thread.

**Passes are saved and enriched for you.** Every row the judge passes is queued in the background, while paging goes on: it is saved to the CRM through `save_people_to_crm`'s upload path (deduped, Person + Candidate), then its full profile is fetched — LinkedIn rows from a Unipile pool account (no profile-view notification), Naukri rows by the arx-crx extension in the recruiter's sandbox browser (phone, email and CV land on the same Candidate). A row that passes only on a re-score is queued the same way. When the recruiter says not to save people or not to open profiles, and for a test search, send `savePasses: false` on every search: passes then stay on the tab only, until `save_people_to_crm`. Do not call `save_people_to_crm` for passes again; use it for rows the user picks by hand. `open_passed_profiles` with `action: "status"` says how many passes have a phone, an email and a CV, how many are still unopened and how many Resdex credits are left: read it for every contact count, never tally ledger events, tab fields or files.

## Query planning

Prefer named-company lookup for a small known set; search companies first when the user specifies an industry, size, stage, or peer set but no employers. For population searches, use people search. Use `find_people_by_company` for one or a few known employers, not a large hiring target; to find who runs a named company, load `target-hunt`.

Build distinct queries around the narrowest useful facet. Avoid over-constraining; refine or broaden based on returned advice and observed yield. To broaden a leadership search, widen geography first and never lower the minimum experience. For large lists, partition queries so they cover the requested population without overlap, and track each query and its outcome in the ledger. Use taxonomy and query-generation tools as seeds, then adapt terms to the source.

## Keep the recruiter posted

They see only what you send; your screenshots do not reach them by themselves.
1. Before you start: your plan in one `notify_recruiter` message (what you will search, in which order, what it costs).
2. Before each step (a search, reading its pages, judging, opening profiles): one line on what you are about to do. After it: the result in numbers.
3. In the browser: take a `screenshot` when the form is filled in and when the results show, and send each with `send_whatsapp_file` (its `fileId`, and a caption that says what it shows).
4. Never go more than about 3 minutes or 8 browser actions in silence. If something is slow or stuck, say what and what you will try next.
Send each update once. Leave out candidates' phone numbers and emails.
