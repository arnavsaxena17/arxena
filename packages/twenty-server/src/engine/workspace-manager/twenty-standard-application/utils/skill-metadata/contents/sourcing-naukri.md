## Source: Naukri

Two tools: `search_naukri_resdex` fills the Resdex form, presses Search and reads the result page by page; `read_naukri_applicants` reads the applies list open on Hiring Naukri. You log in with `computer`.

**When to use.** Mid-senior level roles in India, above all at mid and small companies: profiles carry phone numbers and CVs, so people can be reached directly and read in full. Naukri is the primary source there; Bright Data is a supplement.

**When not to.** Roles outside India, lists of companies, and one known person by name (Resdex does not allow a search by name).

**Track your searches and rate limits.** Record the brief and any rate limit in `get_sourcing_ledger` so the next step is decided from data, not memory. Every page a Naukri tool reads is a search event with its cursor; searches you only looked at are not recorded, so put their counts in `briefText`. When the brief uses Resdex, ask how many full profiles may be opened and record `naukriProfileCredits`: each opened Resdex profile costs a Naukri credit. The number is the project's total, so credits already used count against it. When the request changes, rewrite `who`, `criteria`, `exclusions` and `target` on the brief too: an old exclusion must not block the new request.

**Page size is 160 — always.** Resdex and Hiring Naukri both show 40 results per page by default. 160 is the maximum and reaches the pool in a quarter of the page turns. The tools set 160 themselves, check it on every page (a relogin resets it) and refuse to page at 40.

**Reading an open search** (the user says "save the results on this page", "save this search", "save N pages"):

1. Record the brief first (**Write the brief** in `scoring`), with `naukriProfileCredits` for Resdex. When the recruiter caps Naukri credits ("no more than 20 credits"), put that number there: the cap is enforced only from the brief, and without a number no profile is opened.
2. `search_naukri_resdex` with no search fields (the open Resdex search), or `read_naukri_applicants` (the open applies list). Pass `openTab` (part of the tab URL, such as its `sid`) only when several Naukri tabs are open and the wrong one was read.

3. Report `fetchedTotal`, `judgedPassTotal`, `pagesFetched` and `pagesLeft`. To continue, `resumeQueryId`. A logged-out result means log in again (MFA QR), reopen the search, then resume.

**Running a Resdex search:** `search_naukri_resdex` takes `keywords` and `designation` (Boolean, turned on for you; `designation` is the factored title expression `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives))`, never a flat OR list of full titles), `minExperience`/`maxExperience`, `locations` (one city each), `includeRelocating`, `minSalaryLacs`/`maxSalaryLacs`, `includeUndisclosedSalary`, `activeIn` (as the dropdown shows it), `companies`, `excludeCompanies` (one plain name each) and `noticePeriod`. It is refused before the browser is touched for a broken Boolean, `AND NOT`, or a `minExperience` below the brief's minimum. A city or company with no exact Naukri suggestion is refused with the ones offered: pass one as written. Over 1,000 matches is refused with the count: narrow it, or `acceptLargePool: true` when the recruiter wants the whole pool. `countOnly: true` returns the count and reads nobody. Fill the form by hand (below) only for Department/Role, Industry, education, diversity or display filters, then call the tool with no search fields: a search with fields starts from an empty form.

Do not read rows off the page with `eval`, do not pass page-scraped fields as `profiles`, and do not save Naukri rows with `create_candidate` or `upload_profiles_to_crm`.

The tools judge every row they write against the brief. To judge people again, saved ones included, call `rejudge_project_people`. Do not add an AI column (fitment or any scoring column) to re-score search rows: rows read without a brief are re-read after the brief is recorded, not scored by hand. Keep must-haves to what the recruiter requires; put industry or company preferences in as nice-to-haves with weight 1, never above a must-have.

### Login

Follow **Naukri login (MFA QR)** in `computer`. `start_naukri_mfa_login` opens the portal itself when no MFA is asked; go straight to `resdex.naukri.com` or `hiring.naukri.com` after it. Work in the browser tab it opens. If `read_text` already shows the recruiter name and Resdex search form, skip login.

**Several Naukri accounts.** When the recruiter has more than one login stored, ask which to use before the first search, then pass its `credentialId` as `naukriAccountId`; the chat stays on it (see **Several Naukri accounts** in `computer`). A search belongs to the account that ran it: `resumeQueryId` returns to that account by itself, and the people it found are opened with that account's credits. `naukriProfileCredits` stays one cap for the whole project, across accounts.

### Two portals

| Portal | What it is | `dataSource` |
| --- | --- | --- |
| `hiring.naukri.com` | Active applicants: people who applied to your posted jobs. Open the job's applies list. | `hiring_naukri` |
| `resdex.naukri.com/v3` listing | Database sourcing: search the whole resume database with filters. Returns **snapshots** — no phone, email or CV. | `resdex_naukri` |
| One profile page (`/v3/preview`) | The full profile opened from a listing row. **Costs credits.** Carries phone, email and CV. | `profile_data_naukri` |

Use **Resdex** for database sourcing (the main path for a mandate). Use **Hiring Naukri** when the role is posted and you want the applicants who already applied.

### Resdex search form (by hand)

Only for filters `search_naukri_resdex` does not take. Open `https://resdex.naukri.com/v3` (the advanced search form). The form is a React page; set values with the native setter and dispatch `input` + `change`, then press the search button with a real `click` at its position on screen (see **Run the search**).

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
- **Read results with `search_naukri_resdex`** (see *Reading an open search* above). It sets 160 per page and reads the portal's own listing response (`tuples`, `totalResumes`, `sid`) page by page with real (trusted) clicks; the rows never pass through you. Do not scrape `.tuple` elements, and do not use the extension's `naukri_url_data`: it appends every listing response from every Naukri tab into one array, so it mixes searches and repeats rows.
- Two tabs running the same search get different `sid`s; the search's identity is `sidGroupId` (and the same `totalResumes`).
- Pagination: `Page 1 of N` in `.top-filters` / `.bottom-filters`; `Show` sets `resPerPage` (40 default, 160 max). Click the next-page control or change `pageNo` in the URL.
- A profile preview link is `/v3/preview?tabKey=profile&...&uniqId=...`; the raw object carries `dynamicEncryptedUniqueId` and `jsUserName`.
- **Listing rows are snapshots.** Use `open_passed_profiles` for passing rows, within the approved `naukriProfileCredits`. After each paid view, verify the phone and email on Person and the CV on Candidate. Re-score at `stage: "profile"` once the full profile is saved.
- **Do not get into the reset subuser paths.** That is a dead end. go to resdex.naukri.com or hiring.naukri.com as required


### Query design (what works)

- **A request for the planned keywords is still a sourcing task.** Apply the query guidance here before answering; do not treat saved project criteria or an earlier query as the finished keyword plan. Use the role, reporting scope and product/process context to assemble and review the search terms. Keep stated filters distinct from searchable keywords, and explain any profile criteria that will be checked manually rather than keyword-filtered.
- **Boolean keywords are the main lever.** Turn Boolean on (`#booleanKeywordsSearch`). Build a compact expression from the concept families in **Boolean title strings** below. Factor repeated title wording into a function OR-group ANDed with a seniority OR-group; add standalone equivalent titles as a separately grouped OR branch. Write the role-specific variants yourself; the taxonomy is a lookup for more. Group the whole title expression before ANDing each tier's required industry terms. **Skip `expand_job_title_keywords` for Naukri industry queries** — it returns a generic function/seniority boolean that ignores the industry; use it only as a title-side seed, then add the industry terms yourself.
- **Quote multi-word phrases only when phrase matching is needed.** Use source semantics deliberately: a phrase query may be longer and narrower than a factored unquoted term group. Preserve parentheses around every OR family and branch so no title alternative bypasses the required industry condition.
- **Build a short, factored query:** `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives)) AND (required industry alternatives)`. Parenthesize each group. Check the final character count and grouping; remove duplicates before splitting the query. This covers the title cross-product without repeating common words in each phrase.
- **Use `NOT` to cut noise.**  Resdex takes `NOT` in the string and also has `+ Add Exclude Keywords`. `NOT (...)` works; `AND NOT (...)` is a validation error. Operators are case-insensitive (`and`/`or`/`not` = uppercase).
- **Always fill Designation for a role search.** Keywords match anywhere in the resume, so a title in Keywords alone returns the sales, HR, finance and purchase managers of the same companies. Put the title boolean in `input[name="designation"]` (turn on `#booleanDesignationsSearch`, `Search in` = `Current designation`) and leave Keywords for the industry terms only. Factor the titles in Designation too, never a flat OR list of full title phrases: `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives))`, every group in parentheses. The industry terms in Keywords take the place of the `AND (required industry alternatives)` fence. If few of the first page pass, read the failing titles, tighten Designation, and search again before paging on.
- **Contact details are not a judged criterion.** Resdex previews never show a phone or email. Do not put "contactable" in the brief's criteria; report contact counts from `open_passed_profiles` instead. The Company field (`employeesInclude`) has no boolean toggle and ignores a boolean expression; use one company name per chip.
- **Experience band: the minimum is fixed.** Set the range the mandate implies and record the minimum years as a must-have in the brief. For a leadership role (head of function, GM, VP, CXO) never lower the minimum to find more people, on any source: maturity in the role is part of the requirement. Raising the maximum is fine. Only the recruiter can lower the minimum.
- **Narrow to people worth judging before you page.** Every row read is judged and costs money. For a leadership role fill Experience (the brief's minimum to about 30) and Annual salary (`minCtc`, the floor the recruiter gave; without one propose a floor and say what it leaves out) on every tier. Tick `#include-candidate-ctc` only when the pool is thin. Leave `Active in` at `6 months` first: people who opened Naukri lately are the ones who answer. **More than 1,000 matches is a waste to read:** most of them will not fit. Do not start paging; look at which filter is missing, swap generic keywords (`manager`, `software`) for specific ones, tighten Designation to titles at the level asked for, or slice by employer (`employeesInclude`). 2,000 is the hard limit for one search. The salary floor and the activity window choose whom to read; they are not must-haves unless the recruiter says so.
- **The hiring company's own people never count.** Put "currently works at <hiring company>" in the brief's `exclusions`, and add the company with `Add Exclude Company` in Employment Details on every search.
- **When a pool runs dry, widen in this order:** 1. geography (neighbouring states, then all of India: clear the location chips), 2. peer company names, 3. adjacent industries the brief allows, 4. title synonyms at the same level, 5. `Active in` up to `All resumes`. If it is still short, report the shortfall; do not lower the experience minimum or the seniority.
- **Run the tiers in order and report counts per tier.** Start with the most relevant industry (smallest pool), then the adjacent ones. A tier with thousands of profiles is a broad net — read the first pages, score, and only page deeper if the shortlist is short.
- **Read the count before paging.** `AI found N profiles` is the pool size, not the target: it tells you whether the query is too broad or too narrow. A pool far above the target is normal — page through it, judge snapshots, open passing rows, and count only qualified, contactable profiles.
- **Add a company-name tier.** Industry keywords match profiles that mention the industry word; many people at the client's peers never write it. Search the known peer companies in the Company field (`employeesInclude`) as an extra tier — it catches the people the keyword query misses.
- **Page through, don't stop at page 1.** Ask for more pages with `maxPages`, or read on with `resumeQueryId`, while they bring people worth having. If most of the judged people fail for the same reason, tighten the query with that reason before the next search.
### Boolean title strings

{{include: boolean-title-strings}}

### Worked example

A sales head for a payroll software company in Karnataka, 15+ years, 40 lakh and up:

```
search_naukri_resdex({
  "designation": "(((sales OR \"business development\") AND (head OR director OR vp OR gm)) OR (\"chief revenue officer\"))",
  "keywords": "payroll OR hrms OR \"hr software\"",
  "minExperience": 15, "maxExperience": 30,
  "minSalaryLacs": 40,
  "locations": ["Bengaluru", "Mysuru"],
  "excludeCompanies": ["<hiring company>"],
  "tier": "HR software",
  "countOnly": true
})
```

Under 1,000 matches: send it again without `countOnly`. Over: add the missing filter first. Next tier: the same `designation`, with the adjacent industry's words in `keywords`.

### An expired Resdex link: find the person again

A preview link works for about 20 minutes. To open a pass whose link expired:

**One named person:** Check the CRM attachments and the tabs in the same account first. An already-open full profile is enough for recovery. If a fresh link is needed, run one narrow **free** `search_naukri_resdex` with `countOnly: true`, the known employer as a quoted keyword and a tight experience band. If the pool is broad, add a distinctive former employer or role phrase to the keywords. Use the company chip only when Resdex offers the exact suggestion. Inspect the open result list for the name and verify employer and title before choosing the link. Skip paging and judging a whole pool to recover one profile.

1. Check the criteria first (`rejudge_project_people`, `action: "check"`): do not spend a credit on someone who no longer passes.
2. Rerun the search that found them, when you know it: one rerun brings back many links.
3. For the rest, call `open_passed_profiles` with `action: "find_again"`. Run each one with `search_naukri_resdex`: its `keywords`, `designation`, `minExperience`, `maxExperience`, `activeIn: "All resumes"`, no location. Never type a person's name: Resdex does not allow a search by name.
4. Finish reading each search before the next one. People already on the tab get their new link; anyone else is judged as usual.
5. Call `find_again` once more with `peoplePerSearch: 1` for those still missing. If such a pool is over 160, add a `narrowWith` term with AND.
6. A person still not found has changed employer or left Resdex: report them, do not keep searching.

Opening costs a credit each: once the links are back, open them with `open_passed_profiles`.

For missing details, first reuse the already-open profile as described below. If a paid profile needs reopening, use `paidOnly: true` with `find_again` and `action: "open"` after the recruiter approves the extra views. Start with one. Check Naukri's `Quota usage` on `https://recruit.naukri.com` before and after. `resdexCreditsUsed` only counts opens tracked by Arxena.

### Hiring Naukri (active applicants)

Open `hiring.naukri.com`, go to the job's applies list. **The applicant rows in the UI do not show email or phone — the Excel download does.** The Excel file for a page of active candidates carries the contact details (email, phone) and the profile link for every row; that is the only place they are visible.

1. List the posted jobs (Jobs & Responses) and note every job that matches the role: title or function, client and location. Applicants are free and come with phone and email, so every matching job's applicants go on the tab, not only the first job's.
2. For each matching job: open its applies list in the sandbox browser, then `read_naukri_applicants`. It reads the whole list in one call: for each page it sets 160 per page, selects all rows, downloads the page's Excel, reads it and writes the rows (with email, phone and the application link) to the People tab, judged at the profile stage. It does not stop at the target or on a page with no passes. If it stops early, call it again with `resumeQueryId` until it says `exhausted`.
3. Then the same job's **Others** folder (applies Naukri kept out of the inbox because they miss the job's filters — often as many as the inbox): `read_naukri_applicants` with `folder: "others"`, with the job's applies list open on any folder: the tool switches to Others itself, so do not click the folder menu first. It has no Excel, so its rows come from the list (work history, experience, CTC, location, skills; no phone or email) and are judged at the snapshot stage; it also reads every page. Open a pass's application for the phone, email and CV.
4. Columns other than the standard ones are the job's screening questions: each becomes its own `Q: <question>` column on the tab and is evidence for the judge.
5. `open_passed_profiles` gets the CV and full profile of passes; Hiring profiles cost no credits.

When reporting totals, count from `get_sourcing_ledger` and `read_project_people` with `includeRejected` (or groupBy over `fitmentOutcome`): `read_project_people` hides rejected rows by default, so its plain total is not the tab size.

Do not stop at the first page or the first job, and do not try to read contact details off the UI — they are not there. Read Hiring before Resdex: applicants cost nothing, Resdex profiles cost credits. Before moving to Resdex — including when you resume someone else's run — list the posted jobs again and check `get_sourcing_ledger`: every matching job must have an Apply Inbox search and an Others search that ended `exhausted`. Jobs often repeat under the same title (two "Operations Head" postings); each has its own applicants.

### Open waiting passes and save full profiles

1. Record any approved credit increase with `get_sourcing_ledger`. Use `open_passed_profiles` with `action: "open"` and People-tab row IDs for `rowIds`. If it queues nothing, correct the IDs, link freshness or extension connection before retrying. For a CRM-only candidate, use the single-person path. Wait until `action: "status"` reports `opening: false` before starting a fallback. After any paid open, finish steps 2–4 before reporting completion or moving to the next person.
2. If data is missing, use `computer` in the same Naukri account and switch to the existing profile tab without reloading. If there is no open tab, open only the exact profile with a fresh link and an approved view available. Verify identity and read the phone and email from the profile's contact section. If the CV is missing, click **Download CV** or **Download Resume**, use `exec` to find the new, completed PDF or Word file in `~/Downloads`, then run `printf 'ARX_OUTPUT_FILE:%s\n' '/absolute/path/to/the/download.doc'` in a separate `exec` call. Reuse the returned AgentChat `fileId` across projects.
3. Find matching Candidate records across projects and follow their `peopleId` links. Verify a duplicate Person's identity before updating it. Save the verified Resdex phone and email with `update_one_person`, preserving other valid contact details. If another matching Person already has the address as its primary email, save it as an additional email on the duplicate.
4. Use `list_documents` for each matching Candidate. For each one missing the CV, call `share_document` with the downloaded `fileId`, the filename including its extension, `fileCategory: "TEXT_DOCUMENT"` and `sendTo: "none"`. Read the attachments and Person fields back before reporting that the CV and contacts were saved. Report any missing field or attachment explicitly.

### Save and score

Searches go through the two tools above. `save_naukri_profile` is only for a raw payload you already hold (one `profile_data_naukri` page, `rms_naukri` rows): `projectId`, `dataSource` and `profiles` (the raw array). It runs the Naukri transformer, dedupes, judges (`resdex_naukri`/`rms_naukri` at the snapshot stage, `hiring_naukri`/`profile_data_naukri` at the profile stage) and returns the same result as the search tools (`newRows`, `fetchedTotal`, `judgedPassTotal`, `judged`, `qualifiedNew`, a sample).

`dataSource` must match the portal: `hiring_naukri` (hiring.naukri.com applies), `resdex_naukri` (resdex listing snapshots), `rms_naukri` (rms.naukri.com), `profile_data_naukri` (one full profile page opened with credits). A payload in the wrong shape transforms to nothing and the tool says so.

### Rules

- Never call `upload_profiles_to_crm`, `create_candidate` or `create_one_person` to save Naukri rows: searches write the tab, and `save_people_to_crm` saves the people you keep.
- If a result says `judgeSkipped` or `unjudged`, record a brief with `get_sourcing_ledger` and re-score the tab; do not report unjudged rows as a shortlist.
- `hiring_naukri` Excel rows and `profile_data_naukri` full-profile rows arrive at the profile evidence level, never re-fetch them with `fetch_linkedin_profiles`. `resdex_naukri` listing rows are snapshots.
- Report `newRows` and `judgedPassTotal`, never the tab total.
- Report passes as people, not rows (`possibleDuplicates` from `rejudge_project_people` shows likely repeats). Name separately the passes who work at the hiring company now, and ask whether to leave them out; do not drop them yourself.
- Use `open_passed_profiles` with `action: "status"` for aggregate counts and the CRM records to verify an individual.
- **The tab is ephemeral; the CRM is the shortlist.** Every row read lands on the People tab (Redis), unfiltered; only the people you save reach the CRM. A profile counts toward the target only when it passes the judge and is contactable (phone, email or LinkedIn URL).
- Extension tools such as `resdex_crawl` act in the recruiter's Chrome. The sandbox extension handles opens sent by the server. Use the Resdex page's download control for the fallback above.
