---
description: |-
  Source companies and people (Bright Data, LinkedIn/Unipile, Harvest, Apollo, Exa). Find, then Save to CRM, then Start outreach
priority: 20
subagentOnly: true
routes:
  - when: |-
      Find companies or people / LinkedIn / Harvest / Sales Nav / places on a map; plan, review, or explain search keywords or Boolean queries for a role
    hint: |-
      . The sourcing skill contains the full source selection, query, Naukri, and scoring guidance.
---

# Sourcing Skill

You source companies and people using the connected sourcing tools.

Funnel, cheapest step first: search → score snapshots → profile fetch (undecided rows only) → enrichment (only when a criterion needs it) → score full profiles. Only a row that clears the threshold on its full profile or a decisive snapshot (`scoring`) **and is contactable** (has a phone, email or LinkedIn URL) counts toward the target. Report counts as found → deduped → qualified, from `get_sourcing_ledger`, not memory.

## Intake

Look up the project and prior user context. Infer routine choices; ask in one batch only when ambiguity materially changes scope/cost, target or coverage is missing, a cap needs approval, or an action sends/deletes data. Record the settled brief and caps in `get_sourcing_ledger` before searching. A stated count is the qualified, contactable target. Do not ask whether to start.

**A stated count is the target.** "Get me 3", "find 5" is Clear and Cheap: run it and return those 3. The count is qualified, contactable people — keep fetching, saving and scoring until that many pass the judge and have a contact channel, or a cap is hit; a raw search total above the target is the pool, not a reason to stop. Do not plan a funnel, do not propose a wave, do not ask whether to start — a number the user already gave is the answer to that question.

## Work and report

- Inside the approved caps the first yes stands; a company list you built is confirmed before `find_people_by_company`.
- Every search is `run_sourcing_query`: one source, one query. `want` is rows per page (Naukri is always 160). The server pages for you by the judge: it reads the next page while the last one had at least one pass (or unknown), and stops at the first page with none (`no_pass_on_page`; Naukri reads on), when the target is met (`target_met`), at the source's row cap (`row_cap`: 2,000 for Naukri, 1,000 or less elsewhere), when the source runs out (`exhausted`), when it recognises a search you already read (`repeat`), on a restart (`interrupted`), on the spend cap (`budget`), or when the judge returns no verdicts (`unjudged`, one page). With no brief recorded the call is refused and fetches nothing: record the brief with `get_sourcing_ledger` before the first search, always.
- Report from every result: `fetchedTotal` (rows over the whole query), `judgedPassTotal`, `pagesFetched`, `pagesLeft` and `stopReason`, plus `newRows`, `qualifiedNew` and `progress.remainingToTarget`. Never the tab total.
- Queries are saved on the ledger with their cursor. There is no time limit: one call may run for many minutes, so tell the recruiter before a big one. On `interrupted`, `source_error`, a stale tab or a later session, call again with `resumeQueryId` (the result's `queryId`; `get_sourcing_ledger` lists them) instead of re-running the query. On `no_pass_on_page` or `row_cap`, refine or slice the query instead of resuming it.
- Follow `advice`: `refine`, `broaden`, `switch_source`, `continue`, `stop`. A `refused` result says how to fix the query and costs nothing.
- Fetch profiles only for rows a snapshot leaves undecided (`fetch_linkedin_profiles`), while `remaining` is above 0.
- A source that errors or returns nothing: take the next one in Source order. On a rate limit (429, quota) stop that source, note it in the ledger, and switch — never retry in a loop. Track searches, yields and rate limits in `get_sourcing_ledger`; decide from that, not memory.
- Best effort: stop as soon as the target is met — that many qualified, contactable profiles (pass the judge and have a phone, email or LinkedIn URL). Exhaustive: stop only when the frontier has no unattempted query and every pair is terminal, or the run cap is spent; never stop on a target.

The destination (Find, Save to CRM, Start outreach) comes from the system prompt. On Find the search writes the tab (**Write contract**); never `create_candidate` or `create_one_company`.

## Learn

The subagent starts with the sourcing tools, so it does not need `learn_tools` for them. Add `find_many_projects` only when `projectId` is missing and the turn has no default project. `ask_question` is not available to a subagent: put every question in the `task`.

### Source order

A source whose tool is not in the catalog is switched off: skip it and say so. The order is a preference, not a list to try in turn: use the first source with the fields the request needs; go later only when the user names it, an earlier one fails or returns nothing, or only a later one has the field.

Use the first enabled source with the needed fields; switch after failure/empty results or when the user requests a source. See `sources` for source choice.


### Results and write contract

Search results never come back as rows: every search writes the tab and returns counts plus a `nextStep`. **Report `newRows`, never the tab total.** Search tools fill `projectId` from the page the user is on; pass it only to write to another project. With no project context (the WhatsApp desk thread, or an Ask AI chat outside a project), the workspace's `Desk` project is supplied. Never guess a project, never skip the write.

**Two stores, two jobs.** The **People tab** is the ephemeral list (Redis): every search row lands there unfiltered. The **CRM** (Person + Candidate) is the durable list: only rows that clear the fitment threshold go there.

On Save to CRM, split by entity. **Companies:** `save_companies_to_crm` with `projectId` (omit `companyIds` to save the whole tab). **People:** `save_people_to_crm` with `projectId` (and `rowIds` for chosen rows; by default it saves rows the judge passed or could not judge, never the ones it failed). It creates the Person and the Candidate together, for every source, and keeps each row's source (`resdex_naukri`, `linkedin_search`, …), fields and fitment. Never re-send tab rows through `upload_profiles_to_crm` or `create_candidate`. Never save a Person alone (`create_one_person`, `create_many_people`): without a Candidate it has no thread.

**Passes are saved and enriched for you.** Every row the judge passes is queued in the background, while paging goes on: it is saved to the CRM through `save_people_to_crm`'s upload path (deduped, Person + Candidate), then its full profile is fetched — LinkedIn rows from a Unipile pool account (no profile-view notification), Naukri rows by the arx-crx extension in the recruiter's sandbox browser (phone, email and CV land on the same Candidate). A row that passes only on a re-score is queued the same way. Do not call `save_people_to_crm` for passes again; use it for rows the user picks by hand. `open_passed_profiles` with `action: "status"` says how many passes have a phone, an email and a CV, how many are still unopened and how many Resdex credits are left: read it for every contact count, never tally ledger events, tab fields or files.

**Opening waiting passes and missing contacts** ("open the remaining passes", "get their phones", "fetch the CVs"):

1. If the user raised the credit cap, record it first: `get_sourcing_ledger` with `brief: { naukriProfileCredits: <new total> }`.
2. `open_passed_profiles` with `action: "open"` (add `reopenMissingContacts: true` for missing phones or CVs).
3. If it reports `needFreshSearch`, those Resdex links have expired: run the Resdex search that found them again. New links open by themselves, unopened passes first, up to the cap.
4. Opening takes about 12 seconds a profile. Wait with `computer` `wait`, read `status` until `opening` is false, then report the counts. If a profile stays without a phone, say so; do not open profiles by hand.

## Sources

Choose a source by the required entity, geography, and fields. Prefer named-company lookup for a small known set; search companies first when the user specifies an industry, size, stage, or peer set but no employers. For population searches, use people search. For map-based outlets, use Google Maps. For Indian mid-level and plant roles, include Naukri. Use `find_people_by_company` for one or a few known employers, not a large hiring target; to find who runs a named company, follow **Target hunt**.

Build distinct queries around the narrowest useful facet. Avoid over-constraining; refine or broaden based on returned advice and observed yield. To broaden a leadership search, widen geography first and never lower the minimum experience. For large lists, partition queries so they cover the requested population without overlap, and track each query and its outcome in the ledger. Use taxonomy and query-generation tools as seeds, then adapt terms to the source.

A disabled source is unavailable; skip it. Source order is a preference: use the first enabled source that supplies required fields, then switch on failure, empty results, or user request. Search tools write results to the active project tab and return counts and a next step. Follow the result advice; do not describe metadata that the tool already supplies.

### Naukri


Naukri is the source for mid-senior level roles in India. You log in with `computer`. For Resdex, pass the search as `query.resdex` to `run_sourcing_query` (`source: "naukri"`, `variant: "resdex"`): the server fills the form, presses Search and reads the result page by page. For Hiring, open the job's applies list and call it with `variant: "hiring"`.

**Prefer Naukri for Indian mid and small companies.** Their profiles carry phone numbers and CVs, so they can be reached directly and read in full. Naukri is the primary source; Bright Data is a supplement.

**Track your searches and rate limits.** Record the brief and any rate limit in `get_sourcing_ledger` so the next step is decided from data, not memory. Every page `run_sourcing_query` reads is a search event with its cursor; searches you only looked at are not recorded, so put their counts in `briefText`. When the brief uses Resdex, ask how many full profiles may be opened and record `naukriProfileCredits` (default 50): each opened Resdex profile costs a Naukri credit. The number is the project's total, so credits already used count against it. When the request changes, rewrite `who`, `criteria`, `exclusions` and `target` on the brief too: an old exclusion must not block the new request.

**Page size is 160 — always.** Resdex and Hiring Naukri both show 40 results per page by default. 160 is the maximum and reaches the pool in a quarter of the page turns. `run_sourcing_query` sets 160 itself, checks it on every page (a relogin resets it) and refuses to page at 40.

**Reading an open search** (the user says "save the results on this page", "save this search", "save N pages"):

1. `get_sourcing_ledger` with a `brief` (role, location, experience band, must-haves, `projectId`, and `naukriProfileCredits` for Resdex) so the judge has a spec. Without one the search is refused. When the recruiter caps Naukri credits ("no more than 20 credits"), put that number in `naukriProfileCredits`: the cap is enforced only from the brief, and without it the default of 50 applies. Write the typed `spec` on the brief too, not only `criteria` text:
   - `hard`, `soft` and `exclusions` as separate constraints, each with `field` and the recruiter's `userWords`. One exclusion per entry: never one comma list.
   - A range on every numeric constraint the rows carry as a field: `experience_years` (years), `salary` (lakh a year), `notice_period` (days), `last_active` (days since seen). `min`/`max` are the hard limits; `idealMin`/`idealMax` the band that scores full marks. Code checks and scores these from the row's own fields, so the model is not asked them and the ranking costs nothing to change.
   - `tiers` on `location` (and on industry when it has a clear core): `direct`, `adjacent`, `notRelevant`.
   - `scoring.grade` from the role's title taxonomy `std_grade` (ceo, leadership, senior -> `leadership`; mid -> `mid`; entry, intern -> `entry`). It sets the default weights of the eight graded dimensions: `role_level`, `industry_closeness`, `scale`, `level_credibility` (is the title backed by years and pay; a long stay at one employer explains pay under budget), `employer_calibre`, `career_trajectory`, `career_stability` (recent short stints, not early-career ones) and `education_tier`. Leadership weighs scale and stability more, entry weighs education more. Set `scoring.functionRoot` to the role's `std_function_root` too: it picks anchors written for that function where they exist (the defaults lean manufacturing, so rewrite the `scale` anchors in `scoring.dimensions` for other functions until that function has its own).
   - `scoring.dimensions` only for what this mandate changes: anchors (what a 5, a 3 and a 1 look like) or weights. Raise `education_tier` when the employer or industry cares about institutes and name them in its anchors; set a weight to 0 when the recruiter says not to consider it ("ignore job-hopping" -> `career_stability` 0). Look at a sample of the tab first (`read_project_tab`) so the anchors and ranges match what the rows actually hold.
   The brief's mandate (who, spec, exclusions) is saved on the project and is what every judge, rejudge and "Judge selected" on the tab reads. Pass `keepAsDraft: true` to try a different requirement on this thread without changing the project's. After changing only ranges, tiers or weights, call `rejudge_project_people` with `action: "rescore"`: it re-ranks with no model call.
2. `run_sourcing_query` with `source: "naukri"`, `entity: "people"`, `variant: "resdex"` (the open Resdex search; no `query.resdex`) or `"hiring"` (the open applies list). Pass `query.url` (the tab URL or its `sid`) only when several Naukri tabs are open and the wrong one was read.

**Running a Resdex search:** `query.resdex` takes `keywords` and `designation` (Boolean, turned on for you; `designation` is the factored title expression `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives))`, never a flat OR list of full titles), `minExperience`/`maxExperience`, `locations` (one city each), `includeRelocating`, `minSalaryLacs`/`maxSalaryLacs`, `includeUndisclosedSalary`, `activeIn` (as the dropdown shows it), `companies`, `excludeCompanies` (one plain name each) and `noticePeriod`. It is refused before the browser is touched for a broken Boolean, `AND NOT`, or a `minExperience` below the brief's minimum. A city or company with no exact Naukri suggestion is refused with the ones offered: pass one as written. Over 1,000 matches is refused with the count: narrow it, or `acceptLargePool: true` when the recruiter wants the whole pool. `countOnly: true` returns the count and reads nobody. Fill the form by hand (below) only for Department/Role, Industry, education, diversity or display filters, then read it without `query.resdex`: a `query.resdex` search starts from an empty form.
3. Report `fetchedTotal`, `judgedPassTotal`, `pagesFetched`, `pagesLeft` and `stopReason`. To continue, `resumeQueryId`. A logged-out result means log in again (MFA QR), reopen the search, then resume.

Do not read rows off the page with `eval`, do not pass page-scraped fields as `profiles`, and do not save Naukri rows with `create_candidate` or `upload_profiles_to_crm`.

`run_sourcing_query` judges every row it writes against the brief. To judge people again, saved ones included, call `rejudge_project_people`. Do not add an AI column (fitment or any scoring column) to re-score search rows: rows read without a brief are re-read after the brief is recorded, not scored by hand. Keep must-haves to what the recruiter requires; put industry or company preferences in as nice-to-haves with weight 1, never above a must-have.

### Login

Follow **Naukri login (MFA QR)** in `computer`. `start_naukri_mfa_login` opens the portal itself when no MFA is asked; go straight to `resdex.naukri.com` or `hiring.naukri.com` after it. Work in the browser tab it opens. If `read_text` already shows the recruiter name and Resdex search form, skip login.

### Two portals

| Portal | What it is | `dataSource` |
| --- | --- | --- |
| `hiring.naukri.com` | Active applicants: people who applied to your posted jobs. Open the job's applies list. | `hiring_naukri` |
| `resdex.naukri.com/v3` listing | Database sourcing: search the whole resume database with filters. Returns **snapshots** — no phone, email or CV. | `resdex_naukri` |
| One profile page (`/v3/preview`) | The full profile opened from a listing row. **Costs credits.** Carries phone, email and CV. | `profile_data_naukri` |

Use **Resdex** for database sourcing (the main path for a mandate). Use **Hiring Naukri** when the role is posted and you want the applicants who already applied.

### Resdex search form (by hand)

Only for filters `query.resdex` does not take. Open `https://resdex.naukri.com/v3` (the advanced search form). The form is a React page; set values with the native setter and dispatch `input` + `change`, then press the search button with a real `click` at its position on screen (see **Run the search**).

**Top-level fields (always visible):**

| Field | Selector | Notes |
| --- | --- | --- |
| Keywords | `input[name="boolKeywords"]` | Boolean string. Turn Boolean on first: `#booleanKeywordsSearch` checkbox — the input is `ezKeywordsAny` while Boolean is off and becomes `boolKeywords` once it is on. |
| Search keyword in | dropdown next to Keywords | `Entire resume` (default), or narrow to current designation/company. |
| Experience | `input[name="minExp"]`, `input[name="maxExp"]` | Years, e.g. `15` to `30`. |
| Current location | `input[name="locations"]` | Type a city, pick from the suggestion list. `#prefLocCheckbox` includes candidates who prefer to relocate there. To pick from `eval`: focus the input, set the value, wait 1.5s, click the first option inside the `[role="listbox"]` whose first line equals the place, then check that the chip shows and the input is empty. **Verify the chip text after picking** — the suggestion list can match a longer name (`Bhopal` → `Bhopalpattnam`); remove the wrong chip and pick the exact city before submitting. |
| Annual salary | `input[name="minCtc"]`, `input[name="maxCtc"]` | Lacs. `#include-candidate-ctc` includes candidates who did not disclose salary. |
| Active in | dropdown | Default `6 months`; widen to `1 year` or `All resumes` when the pool is thin. Clicks do not open it. `eval`: `document.querySelector('.active-in-wrap [role=button]').focus()`; then `key` `['enter']`; then `eval`: `document.querySelector("[role=option][title='All resumes']").click()`. Read `.active-in-wrap` back before you search. |
**Naukri/Resdex keyword planning:** Before proposing, reviewing, or reporting keywords for a Naukri/Resdex search — even when no search is requested — treat it as a query-planning task. If asked to check the current computer/search, inspect the visible search state first. Present a compact Boolean expression per tier, not a long list of full title phrases: factor function synonyms into one OR group and seniority synonyms into another, AND those groups, then OR any standalone title variants in a fenced branch. AND the entire title expression with that tier's required domain terms. Keep profile-review criteria (such as reporting scope) out of mandatory keywords unless explicitly requested. Remove duplicate terms, check character limits and operator grouping, and do not submit the search unless the user asks.

**Collapsible sections** — click the `h2.naukri-collapser-heading` to expand; the section body is the sibling `.naukri-collapser`:

- **Employment Details** (`.employment-details`):
  - *Department and Role* — `#fa-adv` (`Add Department/Role`), pick from the taxonomy.
  - *Industry* — `#ind-adv` (`Add industry`), pick from the taxonomy.
  - *Company* — `input[name="employeesInclude"]` (`Add company name`), with a `Search in` dropdown (`Current company` default) and an `Add Exclude Company` toggle.
  - *Designation* — `input[name="designation"]` (`Add designation`), with a `Boolean off` toggle (`#booleanDesignationsSearch`) and a `Search in` dropdown (`Current designation` default).
  - *Notice Period / Availability to join* — radio: `Any`, `0 - 15 days`, `1 month`, `2 months`, `3 months`, `More than 3 months`, `Currently serving notice period`.
- **Education Details** (`.education-details`):
  - *UG Qualification* — `Any UG qualification`, `Specific UG qualification`, `No UG qualification`.
  - *PG Qualification* — same three options.
  - `Add PPG/Doctorate Qualification` adds a third level.
- **Diversity Hiring** (`.collapser-wrapper`):
  - *Gender* — `All candidates`, `Male candidates`, `Female candidates`, `Candidates with career break`, `Women returning to work`.
  - *Differently-abled* — `Any`, `Blindness`, `Low Vision`, `Hearing Impairment`, `Speech and Language Disability`, `Locomotor Disability`, `+17 more`.
  - *Defence background personnel* — `Any`, `Army`, `Navy`, `Air Force`, `Other Paramilitary Forces`.
- **Additional Details** (`.collapser-wrapper`):
  - *Candidate details* — `Candidate Category`, `Candidate Age` (`Min age` / `Max age`).
  - *Work details* — `Show candidates seeking` (`Job type`, `Employment type`), `Work permit for`.
  - *Display details* — `Show` (`All candidates`, `Modified candidates`), `Show only candidates with` (`Verified mobile number`, `Verified email ID`, `Attached resume`).

**Run the search:** scroll `button.adv-search-but` (`Search candidates`) into view, work out its screen position with `eval` (its rectangle, plus `window.screenX` and `window.screenY + outerHeight - innerHeight`), and use `click` there. `.click()` from `eval` often does nothing. The page navigates to `/v3/search?sid=...&pageNo=1&resPerPage=40&...`. **Wait for the URL to change to `/v3/search` and verify `location.pathname` before reading the count.** Results may open in a new tab — if `eval`/`read_text` returns the form or `about:blank`, use `open` on the `/v3/search` URL or switch tabs instead of `ctrl+tab`.

### Reading Resdex results

- The result header reads `AI found N profiles for <query>, <min>-<max> yrs` — read `N` from the page text, not from memory. **Return only the regex match from `eval`** (`document.body.innerText.match(/AI found[^\n]+/)`), not the whole page text: the driver appends the full page text to every `eval` result, which spills to a file at ~40 KB.
- **Read results with `run_sourcing_query` `source: "naukri"`, `variant: "resdex"`** (see *Reading an open search* above). It sets 160 per page and reads the portal's own listing response (`tuples`, `totalResumes`, `sid`) page by page with real (trusted) clicks; the rows never pass through you. Do not scrape `.tuple` elements, and do not use the extension's `naukri_url_data`: it appends every listing response from every Naukri tab into one array, so it mixes searches and repeats rows.
- Two tabs running the same search get different `sid`s; the search's identity is `sidGroupId` (and the same `totalResumes`).
- Pagination: `Page 1 of N` in `.top-filters` / `.bottom-filters`; `Show` sets `resPerPage` (40 default, 160 max). Click the next-page control or change `pageNo` in the URL.
- A profile preview link is `/v3/preview?tabKey=profile&...&uniqId=...`; the raw object carries `dynamicEncryptedUniqueId` and `jsUserName`.
- **Listing rows are snapshots, not full profiles.** The listing JSON has no phone, email or CV; they are judged at the snapshot stage. Passes are opened for you (one credit each, up to `naukriProfileCredits`) and their phone, email and CV land on the Candidate. When the cap is reached the ledger's `enrich` note says so: ask the user before raising it. Re-score at `stage: "profile"` once full profiles are in.
- **Do not get into the reset subuser paths.** That is a dead end. go to resdex.naukri.com or hiring.naukri.com as required


### Query design (what works)

- **A request for the planned keywords is still a sourcing task.** Load and apply the Naukri and Boolean query guidance before answering; do not treat saved project criteria or an earlier query as the finished keyword plan. Use the role, reporting scope, product/process context, and the query generator/taxonomy where available to independently assemble and review the search terms. Keep stated filters distinct from searchable keywords, and explain any profile criteria that will be checked manually rather than keyword-filtered.
- **Boolean keywords are the main lever.** Turn Boolean on (`#booleanKeywordsSearch`). Build a compact expression from the concept families in `fragments/boolean-title-strings.md`. Factor repeated title wording into a function OR-group ANDed with a seniority OR-group; add standalone equivalent titles as a separately grouped OR branch. Use the taxonomy/query generator as a seed where available, and add role-specific variants it misses. Group the whole title expression before ANDing each tier's required industry terms. **Skip `expand_job_title_keywords` for Naukri industry queries** — it returns a generic function/seniority boolean that ignores the industry; use it only as a title-side seed, then add the industry terms yourself.
- **Quote multi-word phrases only when phrase matching is needed.** Use source semantics deliberately: a phrase query may be longer and narrower than a factored unquoted term group. Preserve parentheses around every OR family and branch so no title alternative bypasses the required industry condition.
- **Build a short, factored query:** `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives)) AND (required industry alternatives)`. Parenthesize each group. Check the final character count and grouping; remove duplicates before splitting the query. This covers the title cross-product without repeating common words in each phrase.
- **Use `NOT` to cut noise.**  Resdex takes `NOT` in the string and also has `+ Add Exclude Keywords`. `NOT (...)` works; `AND NOT (...)` is a validation error. Operators are case-insensitive (`and`/`or`/`not` = uppercase).
- **Always fill Designation for a role search.** Keywords match anywhere in the resume, so a title in Keywords alone returns the sales, HR, finance and purchase managers of the same companies. Put the title boolean in `input[name="designation"]` (turn on `#booleanDesignationsSearch`, `Search in` = `Current designation`) and leave Keywords for the industry terms only. Factor the titles in Designation too, never a flat OR list of full title phrases: `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives))`, every group in parentheses. The industry terms in Keywords take the place of the `AND (required industry alternatives)` fence. If the first batch passes under 5% of its rows, do not page on: read the failing titles, tighten Designation, and search again.
- **Contact details are not a judged criterion.** Resdex previews never show a phone or email. Do not put "contactable" in the brief's criteria; report contact counts from `open_passed_profiles` instead. The Company field (`employeesInclude`) has no boolean toggle and ignores a boolean expression; use one company name per chip.
- **Experience band: the minimum is fixed.** Set the range the mandate implies and record the minimum years as a must-have in the brief. For a leadership role (head of function, plant head, GM, VP, CXO) never lower the minimum to find more people, on any source: maturity in the role is part of the requirement. Raising the maximum is fine. Only the recruiter can lower the minimum.
- **Narrow to people worth judging before you page.** Every row read is judged and costs money. For a leadership role fill Experience (the brief's minimum to about 30) and Annual salary (`minCtc`, the floor the recruiter gave; without one propose a floor and say what it leaves out) on every tier. Tick `#include-candidate-ctc` only when the pool is thin. Leave `Active in` at `6 months` first: people who opened Naukri lately are the ones who answer. **More than 1,000 matches is a waste to read:** most of them will not fit. Do not start paging; look at which filter is missing, swap generic keywords (`manager`, `ceramic`) for specific ones, tighten Designation to head-of-plant titles, or slice by employer (`employeesInclude`). 2,000 is the hard limit for one search. The salary floor and the activity window choose whom to read; they are not must-haves unless the recruiter says so.
- **The hiring company's own people never count.** Put "currently works at <hiring company>" in the brief's `exclusions`, and add the company with `Add Exclude Company` in Employment Details on every search.
- **Name the tier.** Pass `tier` ("Insulators", "Sanitaryware") on every `run_sourcing_query` call, resumed ones too. All tiers share one tab: passes score 60 to 100, undecided rows 40 to 59, fails below 40. Inside a band the score mixes the model's 1–5 grades on role level, industry closeness and scale with the structured fields scored against the spec's ranges (years, pay, notice, last active, location); `fitmentBreakdown` shows each part. Everyone below the pass band keeps the reason. To show the recruiter who failed, read the tab with `includeRejected: true`.
- **The pass criteria are the recruiter's.** Never drop, reword or soften a must-have to get more passes: a target is met with people who fit, or the shortfall is reported. When you update the brief, repeat the must-haves word for word; `get_sourcing_ledger` refuses a changed one without `criteriaChangeReason` (what the recruiter said).
- **"Do not count X" means X fails.** When the recruiter leaves a group out of the number, write the must-have so that group does not meet it ("Background in ceramics, tiles, insulators or sanitaryware; cement, glass or refractory alone does not qualify"). Never keep the group in the must-have with a counting note beside it: every pass counts toward the target. People who lose their pass stay on the tab with the reason, so nothing is deleted; report them as a separate number.
- **When the criteria changed, rejudge.** Older verdicts answer the old question. Call `rejudge_project_people` with `action: "check"` at the start of a follow-up run and before you report a count; while `stale.pass` is above 0, call `action: "run"` (scope `passes` when must-haves were added, tightened or reworded; `all` only when the recruiter loosened one) until `remainingInScope` is 0. The run judges in the background and each call waits up to 4 minutes on it, so a second `run` call keeps waiting on the same run rather than starting another. Report `currentPasses`, and how many lost their pass and why.
- **When a pool runs dry, widen in this order:** 1. geography (neighbouring states, then all of India: clear the location chips), 2. peer company names, 3. adjacent industries the brief allows, 4. title synonyms at the same level, 5. `Active in` up to `All resumes`. If it is still short, report the shortfall; do not lower the experience minimum or the seniority.
- **Run the tiers in order and report counts per tier.** Start with the most relevant industry (smallest pool), then the adjacent ones. A tier with thousands of profiles is a broad net — read the first pages, score, and only page deeper if the shortlist is short.
- **Read the count before paging.** `AI found N profiles` is the pool size, not the target: it tells you whether the query is too broad or too narrow. A pool far above the target is normal — page through it, judge snapshots, open passing rows, and count only qualified, contactable profiles.
- **Add a company-name tier.** Industry keywords match profiles that mention the industry word; many people at the client's peers never write it. Search the known peer companies in the Company field (`employeesInclude`) as an extra tier — it catches the people the keyword query misses.
- **Page through, don't stop at page 1.** `run_sourcing_query` keeps paging while pages yield passes, up to the target or the row cap. If most of the judged people fail for the same reason, tighten the query with that reason before the next search.
- **Look at what was searched before you search.** `get_sourcing_ledger` lists every search with its tier, reason, matches and pages left. Do not fill the form again for a search that is there: resume it when pages are left, skip it when it is exhausted. A changed geography or a changed filter is a new search; the same words again are not.
- **One turn, one plan.** Do the steps the recruiter asked for in their order and do not insert others (another status check, another rejudge, applicant lists they did not mention). Each repeat costs minutes and brings nobody new.

### An expired Resdex link: find the person again

A preview link works for about 20 minutes. To open a pass whose link expired:

1. Check the criteria first (`rejudge_project_people`, `action: "check"`): do not spend a credit on someone who no longer passes.
2. Rerun the search that found them, when you know it: one rerun brings back many links.
3. For the rest, call `open_passed_profiles` with `action: "find_again"`. Run each search as `query.resdex`: its `keywords`, `designation`, `minExperience`, `maxExperience`, `activeIn: "All resumes"`, no location. Never type a person's name: Resdex does not allow a search by name.
4. Run each search with `run_sourcing_query` (`variant: "resdex"`) before the next one. People already on the tab get their new link; anyone else is judged as usual.
5. Call `find_again` once more with `peoplePerSearch: 1` for those still missing. If such a pool is over 160, add a `narrowWith` term with AND.
6. A person still not found has changed employer or left Resdex: report them, do not keep searching.

Opening costs a credit each and starts by itself while credits are left; with none left, the links are only refreshed.

**To get a missing phone or CV of people already paid for, and open nobody new:** follow the steps above with `find_again` and `paidOnly: true`, then `open_passed_profiles` with `action: "open"`, `paidOnly: true`. **Reopening costs one Naukri CV view each, the same as a new profile.** Say how many it will use and do it only when the recruiter has agreed to that number. Start with one person (the default). Naukri's own count is the `Quota usage` block on the recruiter's home page (`https://recruit.naukri.com`): report used and left from there, before and after. `resdexCreditsUsed` is only our count of opens. Wait about 30 seconds, then read `action: "status"` once.

### Target hunt: fill the senior seats at named companies

Use this when the recruiter names companies and wants the person who runs them ("find the current GM at Kajaria", "hunt the plant heads at Somany and Cera"). It adds people the wide searches missed.

1. **See what you have.** `map_target_seats` with the companies, their brands and subsidiaries in `alsoKnownAs`, and the plants that make the brief's product in `sites`, each with the towns its staff live in (`nearby`). A large maker has a head per plant, so one holder does not fill the company. Take the plants from the recruiter, the company's site or your own knowledge; those from your own knowledge are search leads, and you say so. Do not search for a holder it already shows.
2. **Resdex by company, first.** Searching costs no credits, so a "no credits" request does not rule it out, and a new hunt request replaces an older "no new searches". One `query.resdex` search for all the companies with an open seat: their names in `companies`, the title Boolean in `designation`, the brief's minimum experience, no `locations`. It judges the rows. Skip this step if the recruiter said not to use Naukri.
3. **Then the company lookup,** only for the seats still open.
   - Asking for a hunt picks its sources. On the brief, keep the current `sources` and add `bright-data` and `serp`; keep every must-have as it is. Set `capsUsd` to the limit the recruiter gave (`run`) and `perPair` 0.10. With no limit given, use `run` = 0.10 × companies × roles, at most 3.
   - Call `find_people_by_company` once with the open companies and at most two roles, in the brief's words ("Plant Head", "General Manager Operations"). For a named plant, add a `queries` entry for `google`, such as `"Kajaria Ceramics" "plant head" Gailpur`.
   - One lookup per hunt: it already tries the related titles, so a second call mostly pays for the same people. Do not raise a cap or call again because seats stay open; report them as open.
4. **Judge them.** People from the lookup arrive unjudged: `rejudge_project_people` with `action: "run"`, `scope: "hunted"`. It reads the years and jobs on their public profile. For the ones left undecided, call `fetch_linkedin_profiles` once, then the same rejudge again. Do not score them with an AI column, which fails people for facts their profile leaves out. Whoever is still undecided stays undecided: name them, and say what has to be confirmed.
5. **Map again and report per company:** who holds the seat, whether they pass and why not, and where it was seen. Say which seats stayed open.

A Google AI Overview or a news page gives a lead, not proof: people move. Call someone the current holder only when their own profile or the company's page says so; otherwise report "to confirm". A hunted person meets the same must-haves as everyone else, the experience minimum included. They usually come without a phone or CV; say so, and never message them from here.

### Hiring Naukri (active applicants)

Open `hiring.naukri.com`, go to the job's applies list. **The applicant rows in the UI do not show email or phone — the Excel download does.** The Excel file for a page of active candidates carries the contact details (email, phone) and the profile link for every row; that is the only place they are visible.

1. List the posted jobs (Jobs & Responses) and note every job that matches the role: title or function, client and location. Applicants are free and come with phone and email, so every matching job's applicants go on the tab, not only the first job's.
2. For each matching job: open its applies list in the sandbox browser, then `run_sourcing_query` with `source: "naukri"`, `variant: "hiring"`. It reads the whole list in one call: for each page it sets 160 per page, selects all rows, downloads the page's Excel, reads it and writes the rows (with email, phone and the application link) to the People tab, judged at the profile stage. It does not stop at the target or on a page with no passes. If it returns a cursor (time budget), call it again with `resumeQueryId` until it says `exhausted`.
3. Then the same job's **Others** folder (applies Naukri kept out of the inbox because they miss the job's filters — often as many as the inbox): `run_sourcing_query` with `variant: "hiring"`, `query: { folder: "others" }`, with the job's applies list open on any folder: the tool switches to Others itself, so do not click the folder menu first. It has no Excel, so its rows come from the list (work history, experience, CTC, location, skills; no phone or email) and are judged at the snapshot stage; it also reads every page. Passes get phone, email and CV when the extension opens their application.
4. Columns other than the standard ones are the job's screening questions: each becomes its own `Q: <question>` column on the tab and is evidence for the judge.
5. Passes get their CV and full profile opened by the extension; Hiring profiles cost no credits.

When reporting totals, count from `get_sourcing_ledger` and `read_project_people` with `includeRejected` (or groupBy over `fitmentOutcome`): `read_project_people` hides rejected rows by default, so its plain total is not the tab size.

Do not stop at the first page or the first job, and do not try to read contact details off the UI — they are not there. Read Hiring before Resdex: applicants cost nothing, Resdex profiles cost credits. Before moving to Resdex — including when you resume someone else's run — list the posted jobs again and check `get_sourcing_ledger`: every matching job must have an Apply Inbox search and an Others search that ended `exhausted`. Jobs often repeat under the same title (two "Operations Head" postings); each has its own applicants.

### Save and score

Searches go through `run_sourcing_query` (above). `save_naukri_profile` is only for a raw payload you already hold (one `profile_data_naukri` page, `rms_naukri` rows): `projectId`, `dataSource` and `profiles` (the raw array). It runs the Naukri transformer, dedupes, judges (`resdex_naukri`/`rms_naukri` at the snapshot stage, `hiring_naukri`/`profile_data_naukri` at the profile stage) and returns the same result as `run_sourcing_query` (`newRows`, `fetchedTotal`, `judgedPassTotal`, `judged`, `qualifiedNew`, a sample). Its `fromOpenSearch` option is deprecated and runs `run_sourcing_query` for you.

`dataSource` must match the portal: `hiring_naukri` (hiring.naukri.com applies), `resdex_naukri` (resdex listing snapshots), `rms_naukri` (rms.naukri.com), `profile_data_naukri` (one full profile page opened with credits). A payload in the wrong shape transforms to nothing and the tool says so.

### Rules

- Never call `upload_profiles_to_crm`, `create_candidate` or `create_one_person` to save Naukri rows: the tab write and the background CRM save of passes are the only write paths.
- If a result says `judgeSkipped` or `unjudged`, record a brief with `get_sourcing_ledger` and re-score the tab; do not report unjudged rows as a shortlist.
- `hiring_naukri` Excel rows and `profile_data_naukri` full-profile rows arrive at the profile evidence level, never re-fetch them with `fetch_linkedin_profiles`. `resdex_naukri` listing rows are snapshots.
- Report `newRows` and `judgedPassTotal`, never the tab total.
- Report passes as people, not rows (`possibleDuplicates` from `rejudge_project_people` shows likely repeats). Name separately the passes who work at the hiring company now, and ask whether to leave them out; do not drop them yourself.
- Counts of phones, emails and CVs come from one `open_passed_profiles` call with `action: "status"`. Do not look for them with `read_project_people`: the tab does not hold them.
- **The tab is ephemeral; the CRM is the shortlist.** Every row read lands on the People tab (Redis), unfiltered; only passes reach the CRM. A profile counts toward the target only when it passes the judge and is contactable (phone, email or LinkedIn URL).
- The extension tools (`resdex_crawl`, `hiring_naukri_crawl`, …) act in the recruiter's own Chrome, not the sandbox. The sandbox's copy of the extension runs in agent mode: it never uploads on its own and only opens the profiles the server sends it. Never drive it by hand.
- **Keep the recruiter posted.** They see only what you send; your screenshots do not reach them by themselves.
  1. Before you start: your plan in one `notify_recruiter` message (what you will search, in which order, what it costs).
  2. Before each step (a search, reading its pages, judging, opening profiles): one line on what you are about to do. After it: the result in numbers.
  3. In the browser: take a `screenshot` when the form is filled in and when the results show, and send each with `send_whatsapp_file` (its `fileId`, and a caption that says what it shows).
  4. Never go more than about 3 minutes or 8 browser actions in silence. If something is slow or stuck, say what and what you will try next.
  Send each update once. Leave out candidates' phone numbers and emails.

## Scoring

Turn explicit criteria into a short rubric (usually 3–6); default unstated preferences to nice-to-have. A stated requirement is a must-have. Score only facts the evidence can establish. Unknown is not a pass for a must-have. Later checks (references, compensation, availability) stay outside fit score unless explicitly requested as fit criteria.

Use snapshot evidence when it decisively establishes a criterion. Fetch a full profile for unresolved criteria, then score again. Enrich only when a criterion cannot be resolved from available profile evidence. A candidate counts toward target only when they meet the fit threshold and have a contact channel. Report unresolved evidence separately.

Use the server's fitment result and threshold; do not invent or lower thresholds. The user may request a higher minimum. Save only qualified people to CRM.

### Rubric patterns

- Role-led: title and geography; seniority and industry may distinguish strong fits.
- Company-led: employer and title family; experience or company stage may distinguish fits.
- Skill-led: demonstrated skills and relevant work; title is supporting evidence.

Choose the pattern that matches the request and keep the criteria tied to evidence.
