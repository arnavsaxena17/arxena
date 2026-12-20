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
- Every search is `run_sourcing_query`: one source, one query. `want` is rows per page (Naukri is always 160). The server pages for you by the judge: it reads the next page while the last one had at least one pass (or unknown), and stops at the first page with none (`no_pass_on_page`), when the target is met (`target_met`), at 1,000 rows for the query (`row_cap`), when the source runs out (`exhausted`), at the per-call limit (`call_limit`), on the spend cap (`budget`), or with no brief to judge by (`unjudged`, one page).
- Report from every result: `fetchedTotal` (rows over the whole query), `judgedPassTotal`, `pagesFetched`, `pagesLeft` and `stopReason`, plus `newRows`, `qualifiedNew` and `progress.remainingToTarget`. Never the tab total.
- Queries are saved on the ledger with their cursor. On `call_limit`, a stale tab or a later session, call again with `resumeQueryId` (the result's `queryId`; `get_sourcing_ledger` lists them) instead of re-running the query. On `no_pass_on_page` or `row_cap`, refine or slice the query instead of resuming it.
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

**Passes are saved and enriched for you.** Every row the judge passes is queued in the background, while paging goes on: it is saved to the CRM through `save_people_to_crm`'s upload path (deduped, Person + Candidate), then its full profile is fetched — LinkedIn rows from a Unipile pool account (no profile-view notification), Naukri rows by the arx-crx extension in the recruiter's sandbox browser (phone, email and CV land on the same Candidate). A row that passes only on a re-score is queued the same way. Do not call `save_people_to_crm` for passes again; use it for rows the user picks by hand. The ledger's `enrich` events show what was saved, fetched and what is `pending`.

## Sources

Choose a source by the required entity, geography, and fields. Prefer named-company lookup for a small known set; search companies first when the user specifies an industry, size, stage, or peer set but no employers. For population searches, use people search. For map-based outlets, use Google Maps. For Indian mid-level and plant roles, include Naukri. Use `find_people_by_company` for one or a few known employers, not a large hiring target.

Build distinct queries around the narrowest useful facet. Avoid over-constraining; refine or broaden based on returned advice and observed yield. For large lists, partition queries so they cover the requested population without overlap, and track each query and its outcome in the ledger. Use taxonomy and query-generation tools as seeds, then adapt terms to the source.

A disabled source is unavailable; skip it. Source order is a preference: use the first enabled source that supplies required fields, then switch on failure, empty results, or user request. Search tools write results to the active project tab and return counts and a next step. Follow the result advice; do not describe metadata that the tool already supplies.

### Naukri


Naukri is the source for mid-senior level roles in India. You log in and open the search (Resdex) or the job's applies list (Hiring) in the sandbox browser with `computer`; then `run_sourcing_query` with `source: "naukri"` and `variant: "resdex"` or `"hiring"` reads it page by page.

**Prefer Naukri for Indian mid and small companies.** Their profiles carry phone numbers and CVs, so they can be reached directly and read in full. Naukri is the primary source; Bright Data is a supplement.

**Track your searches and rate limits.** Record the brief and any rate limit in `get_sourcing_ledger` so the next step is decided from data, not memory. Every page `run_sourcing_query` reads is a search event with its cursor; searches you only looked at are not recorded, so put their counts in `briefText`. When the brief uses Resdex, ask how many full profiles may be opened and record `naukriProfileCredits` (default 50): each opened Resdex profile costs a Naukri credit.

**Page size is 160 — always.** Resdex and Hiring Naukri both show 40 results per page by default. 160 is the maximum and reaches the pool in a quarter of the page turns. `run_sourcing_query` sets 160 itself, checks it on every page (a relogin resets it) and refuses to page at 40.

**Reading an open search** (the user says "save the results on this page", "save this search", "save N pages"):

1. `get_sourcing_ledger` with a `brief` (role, location, experience band, must-haves, `projectId`, and `naukriProfileCredits` for Resdex) so the judge has a spec. Without one the result says `unjudged` and only one page is read.
2. `run_sourcing_query` with `source: "naukri"`, `entity: "people"`, `variant: "resdex"` (the open Resdex search) or `"hiring"` (the open applies list). Pass `query.url` (the tab URL or its `sid`) only when several Naukri tabs are open and the wrong one was read.
3. Report `fetchedTotal`, `judgedPassTotal`, `pagesFetched`, `pagesLeft` and `stopReason`. To continue, `resumeQueryId`. A logged-out result means log in again (MFA QR), reopen the search, then resume.

Do not read rows off the page with `eval`, do not pass page-scraped fields as `profiles`, and do not save Naukri rows with `create_candidate` or `upload_profiles_to_crm`.

### Login

Follow **Naukri login (MFA QR)** in `computer`. Work in the browser tab it opens. If `read_text` already shows the recruiter name and Resdex search form, skip login.

### Two portals

| Portal | What it is | `dataSource` |
| --- | --- | --- |
| `hiring.naukri.com` | Active applicants: people who applied to your posted jobs. Open the job's applies list. | `hiring_naukri` |
| `resdex.naukri.com/v3` listing | Database sourcing: search the whole resume database with filters. Returns **snapshots** — no phone, email or CV. | `resdex_naukri` |
| One profile page (`/v3/preview`) | The full profile opened from a listing row. **Costs credits.** Carries phone, email and CV. | `profile_data_naukri` |

Use **Resdex** for database sourcing (the main path for a mandate). Use **Hiring Naukri** when the role is posted and you want the applicants who already applied.

### Resdex search form

Open `https://resdex.naukri.com/v3` (the advanced search form). The form is a React page; set values with the native setter and dispatch `input` + `change`, then click `button.adv-search-but`.

**Top-level fields (always visible):**

| Field | Selector | Notes |
| --- | --- | --- |
| Keywords | `input[name="boolKeywords"]` | Boolean string. Turn Boolean on first: `#booleanKeywordsSearch` checkbox — the input is `ezKeywordsAny` while Boolean is off and becomes `boolKeywords` once it is on. |
| Search keyword in | dropdown next to Keywords | `Entire resume` (default), or narrow to current designation/company. |
| Experience | `input[name="minExp"]`, `input[name="maxExp"]` | Years, e.g. `15` to `30`. |
| Current location | `input[name="locations"]` | Type a city, pick from the suggestion list. `#prefLocCheckbox` includes candidates who prefer to relocate there. **Verify the chip text after picking** — the suggestion list can match a longer name (`Bhopal` → `Bhopalpattnam`); remove the wrong chip and pick the exact city before submitting. |
| Annual salary | `input[name="minCtc"]`, `input[name="maxCtc"]` | Lacs. `#include-candidate-ctc` includes candidates who did not disclose salary. |
| Active in | dropdown | Default `6 months`; widen to `1 year` or `All resumes` when the pool is thin. |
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

**Run the search:** click `button.adv-search-but` (`Search candidates`). The page navigates to `/v3/search?sid=...&pageNo=1&resPerPage=40&...`. **Wait for the URL to change to `/v3/search` and verify `location.pathname` before reading the count.** Results may open in a new tab — if `eval`/`read_text` returns the form or `about:blank`, use `open` on the `/v3/search` URL or switch tabs instead of `ctrl+tab`.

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
- **Put title synonyms in Designation too.** `input[name="designation"]` (Boolean toggle `#booleanDesignationsSearch`) is a second, independent title filter and takes the same boolean string. The Company field (`employeesInclude`) has no boolean toggle and ignores a boolean expression; use one company name per chip.
- **Experience band** — set the range the mandate implies for a head-of-function role; widen if the pool is thin.
- **Run the tiers in order and report counts per tier.** Start with the most relevant industry (smallest pool), then the adjacent ones. A tier with thousands of profiles is a broad net — read the first pages, score, and only page deeper if the shortlist is short.
- **Read the count before paging.** `AI found N profiles` is the pool size, not the target: it tells you whether the query is too broad or too narrow. A pool far above the target is normal — page through it, judge snapshots, open passing rows, and count only qualified, contactable profiles.
- **Add a company-name tier.** Industry keywords match profiles that mention the industry word; many people at the client's peers never write it. Search the known peer companies in the Company field (`employeesInclude`) as an extra tier — it catches the people the keyword query misses.
- **Page through, don't stop at page 1.** `run_sourcing_query` keeps paging while pages yield passes, up to the target or 1,000 rows; a page with no pass means the query has drifted — tighten it or start the next tier rather than resuming it.

### Hiring Naukri (active applicants)

Open `hiring.naukri.com`, go to the job's applies list. **The applicant rows in the UI do not show email or phone — the Excel download does.** The Excel file for a page of active candidates carries the contact details (email, phone) and the profile link for every row; that is the only place they are visible.

1. Open the job's applies list in the sandbox browser.
2. `run_sourcing_query` with `source: "naukri"`, `variant: "hiring"`. For each page it sets 160 per page, selects all rows, downloads the page's Excel, reads it and writes the rows (with email, phone and the application link) to the People tab, judged at the profile stage.
3. Columns other than the standard ones are the job's screening questions: each becomes its own `Q: <question>` column on the tab and is evidence for the judge.
4. Passes get their CV and full profile opened by the extension; Hiring profiles cost no credits.

Do not stop at the first page and do not try to read contact details off the UI — they are not there.

### Save and score

Searches go through `run_sourcing_query` (above). `save_naukri_profile` is only for a raw payload you already hold (one `profile_data_naukri` page, `rms_naukri` rows): `projectId`, `dataSource` and `profiles` (the raw array). It runs the Naukri transformer, dedupes, judges (`resdex_naukri`/`rms_naukri` at the snapshot stage, `hiring_naukri`/`profile_data_naukri` at the profile stage) and returns the same result as `run_sourcing_query` (`newRows`, `fetchedTotal`, `judgedPassTotal`, `judged`, `qualifiedNew`, a sample). Its `fromOpenSearch` option is deprecated and runs `run_sourcing_query` for you.

`dataSource` must match the portal: `hiring_naukri` (hiring.naukri.com applies), `resdex_naukri` (resdex listing snapshots), `rms_naukri` (rms.naukri.com), `profile_data_naukri` (one full profile page opened with credits). A payload in the wrong shape transforms to nothing and the tool says so.

### Rules

- Never call `upload_profiles_to_crm`, `create_candidate` or `create_one_person` to save Naukri rows: the tab write and the background CRM save of passes are the only write paths.
- If a result says `judgeSkipped` or `unjudged`, record a brief with `get_sourcing_ledger` and re-score the tab; do not report unjudged rows as a shortlist.
- `hiring_naukri` Excel rows and `profile_data_naukri` full-profile rows arrive at the profile evidence level, never re-fetch them with `fetch_linkedin_profiles`. `resdex_naukri` listing rows are snapshots.
- Report `newRows` and `judgedPassTotal`, never the tab total.
- **The tab is ephemeral; the CRM is the shortlist.** Every row read lands on the People tab (Redis), unfiltered; only passes reach the CRM. A profile counts toward the target only when it passes the judge and is contactable (phone, email or LinkedIn URL).
- The extension tools (`resdex_crawl`, `hiring_naukri_crawl`, …) act in the recruiter's own Chrome, not the sandbox. The sandbox's copy of the extension runs in agent mode: it never uploads on its own and only opens the profiles the server sends it. Never drive it by hand.
- **Keep the recruiter posted.** Before each major step (search, page, judge, open profile), send one short `notify_recruiter` line. After a key screenshot, send it with `send_whatsapp_file` using the `fileId` from the computer result. Never repeat one.

## Scoring

Turn explicit criteria into a short rubric (usually 3–6); default unstated preferences to nice-to-have. A stated requirement is a must-have. Score only facts the evidence can establish. Unknown is not a pass for a must-have. Later checks (references, compensation, availability) stay outside fit score unless explicitly requested as fit criteria.

Use snapshot evidence when it decisively establishes a criterion. Fetch a full profile for unresolved criteria, then score again. Enrich only when a criterion cannot be resolved from available profile evidence. A candidate counts toward target only when they meet the fit threshold and have a contact channel. Report unresolved evidence separately.

Use the server's fitment result and threshold; do not invent or lower thresholds. The user may request a higher minimum. Save only qualified people to CRM.

### Rubric patterns

- Role-led: title and geography; seniority and industry may distinguish strong fits.
- Company-led: employer and title family; experience or company stage may distinguish fits.
- Skill-led: demonstrated skills and relevant work; title is supporting evidence.

Choose the pattern that matches the request and keep the criteria tied to evidence.
