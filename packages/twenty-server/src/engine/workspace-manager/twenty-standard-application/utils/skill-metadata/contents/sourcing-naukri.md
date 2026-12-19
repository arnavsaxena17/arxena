## Naukri

Naukri is the source for mid-senior level roles in India. It has no API tool: you drive the recruiter portal in the sandbox browser with `computer`, then save what you read with `save_naukri_profile`.

**Prefer Naukri for Indian mid and small companies.** Their profiles carry phone numbers and CVs, so they can be reached directly and read in full. Naukri is the primary source; Bright Data is a supplement.

**Track your searches and rate limits.** Record what you searched, what each search yielded, and any rate limit in `get_sourcing_ledger` so the next step is decided from data, not memory. It only writes the brief and `stoppedBecause` — Naukri via `computer` does not append a search event — so put the count in `briefText`.

### Login

The recruiter portal needs the Naukri Launcher and, on MFA accounts, a QR scan. Follow **Naukri login (MFA QR)** in the `computer` skill: `list_credentials` (`service: "naukri"`), `start_naukri_mfa_login`, give the recruiter the `scanUrl`, then `check_naukri_mfa_login` until `SUCCESS`. Work in the browser tab it opens. **If `read_text` already shows the recruiter name (e.g. `arnav@arxena.com`) and the Resdex search form, the session is authenticated — skip the MFA tools.**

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
- **Set `Show` to 160 per page (the maximum) before reading.** `resPerPage=160` in the URL or the `Show` dropdown. 40 per page means 4× the page turns and 4× the time to reach the whole pool; 160 reaches every result in the query and lets you filter faster.
- Each result is a `.tuple` element (`data-tuple-id`). Read the raw profile objects the page already holds (the portal's own JSON in the DOM or its XHR response) with `computer` `eval`, not by scraping rendered text field by field. One `eval` returns an array of raw profiles.
- **Read captured response data through the Arx extension bridge.** The Resdex listing response (`tuples`, `totalResumes`, `sid`) is stored under `naukri_url_data`. `eval` runs in the page's main world, so it cannot call `chrome.storage.local` directly — request only `naukri_url_data` through the extension bridge and listen for `ARX::GET_STORAGE_RESULT` (see the `computer` skill). Do not request all extension keys. Use the raw array `save_naukri_profile` expects instead of re-fetching the API.
- Pagination: `Page 1 of N` in `.top-filters` / `.bottom-filters`; `Show` sets `resPerPage` (40 default, 160 max). Click the next-page control or change `pageNo` in the URL.
- A profile preview link is `/v3/preview?tabKey=profile&...&uniqId=...`; the raw object carries `dynamicEncryptedUniqueId` and `jsUserName`.
- **Listing rows are snapshots, not full profiles.** The listing JSON has no phone, email or CV. Contact details come from opening the profile page (`/v3/preview?...`), which spends credits. Save listing rows with `resdex_naukri` — `save_naukri_profile` judges them at the snapshot stage and stamps `fitmentOutcome`; then list the pass/unknown rows with `read_project_people` (`filter: { fitmentOutcome: { contains: "pass" } }` or `summarize: ["fitmentOutcome"]`), open the profile page only for those, save it with `profile_data_naukri` (merges into the same row), and re-score at `stage: "profile"`.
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
- **Page through, don't stop at page 1.** Always change to 160/page, read the count and page until the target is met — that many qualified, contactable profiles (pass the judge and have a phone, email or LinkedIn URL) — or the count is exhausted.

### Hiring Naukri (active applicants)

Open `hiring.naukri.com`, go to the job's applies list. **The applicant rows in the UI do not show email or phone — the Excel download does.** The Excel file for a page of active candidates carries the contact details (email, phone) and the profile link for every row; that is the only place they are visible.

1. Set the page size to **160 per page** (`Show 160` / `resPerPage=160`).
2. Click **Download Excel** for the page. The file lands in the sandbox downloads folder.
3. Read the Excel (parse it with `computer` `exec` or `code_interpreter`) — take name, email, phone, experience, current company/designation, and the profile link for each row.
4. Go to the **next page** and repeat: download Excel, read it, next page — until every page of results is downloaded.
5. For each candidate, open the **full profile** from the link in the Excel row and download the CV from the profile page.
6. `save_naukri_profile` with `dataSource: "hiring_naukri"` and the raw rows (the Excel/profile objects), so the People tab gets the contact details and CV link.

Do not stop at the first page and do not try to read contact details off the UI — they are not there.

### Save and score

`save_naukri_profile` with `projectId`, `dataSource` and `profiles` (the raw array). It runs the same transformer the extension upload uses, so the row lands in the People tab with name, title, company, email, phone, experience, education, skills, notice period and profile links. It dedupes against the tab, judges the rows against the brief (`resdex_naukri`/`rms_naukri` at the snapshot stage, `hiring_naukri`/`profile_data_naukri` at the profile stage), records the search in the ledger, and returns `newRows`, `alreadyOnTab`, `skipped`, `judged`, `qualifiedNew` and a sample.

`dataSource` must match the portal: `hiring_naukri` (hiring.naukri.com applies), `resdex_naukri` (resdex listing snapshots), `rms_naukri` (rms.naukri.com), `profile_data_naukri` (one full profile page opened with credits). A payload in the wrong shape transforms to nothing and the tool says so.

### Rules

- Never call `upload_profiles_to_crm` for Naukri rows: `save_naukri_profile` is the write path, and it keeps the Naukri fields the CRM save would drop.
- `hiring_naukri` Excel rows and `profile_data_naukri` full-profile rows arrive at the profile evidence level: `save_naukri_profile` judges them at `stage: "profile"`, never re-fetch them with `fetch_profiles`. `resdex_naukri` listing rows are snapshots: judged at `stage: "snapshot"` first; re-score the pass/unknown rows at `stage: "profile"` after opening the profile page.
- Report `newRows`, never the tab total. Save to CRM later with `upload_profiles_to_crm` only when the user asks.
- **The tab is ephemeral; the CRM is the shortlist.** `save_naukri_profile` writes every profile you read to the People tab (Redis), unfiltered. Only rows that clear the fitment threshold and are worth reaching out to go to the CRM via `upload_profiles_to_crm` (Person + Candidate together). A profile counts toward the target only when it passes the judge and is contactable (phone, email or LinkedIn URL); keep saving and scoring until that count reaches the target or a cap is hit.
- The extension tools (`resdex_crawl`, `hiring_naukri_crawl`, …) need the recruiter's own browser and socket room; they do not fire in the sandbox. Use `computer` instead.
- **Keep the recruiter posted.** Before each major step (search, page, judge, open profile), send one short `notify_recruiter` line. After a key screenshot, send it with `send_whatsapp_file` using the `fileId` from the computer result. Never repeat one.
