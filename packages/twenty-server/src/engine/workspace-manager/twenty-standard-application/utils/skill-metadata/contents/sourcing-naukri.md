## Source: Naukri

Two tools: `search_naukri_resdex` fills the Resdex form, presses Search and reads the result page by page; `read_naukri_applicants` reads the applies list open on Hiring Naukri. You log in with `computer`.

**When to use.** Mid-senior level roles in India, above all at mid and small companies: profiles carry phone numbers and CVs, so people can be reached directly and read in full. Naukri is the primary source there; Bright Data is a supplement.

**When not to.** Roles outside India, lists of companies, and one known person by name (Resdex does not allow a search by name).

**Track your searches and rate limits.** Record the brief and any rate limit in `get_sourcing_ledger`. Every page a Naukri tool reads is a search event with its cursor; searches you only looked at are not recorded, so put their counts in `briefText`. When the brief uses Resdex, ask how many full profiles may be opened and record `naukriProfileCredits`: each opened Resdex profile costs a Naukri credit. The number is the project's total, so credits already used count against it. When the recruiter changes who they want, rewrite `who`, `criteria`, `exclusions` and `target` on the brief too. Opening profiles or fetching CVs changes nobody's requirement: record only the credits, target and assumptions, and never write who may be opened as an exclusion.

**Page size is 160 — always.** Resdex and Hiring Naukri both show 40 results per page by default. 160 is the maximum. The tools set 160 themselves, check it on every page (a relogin resets it) and refuse to page at 40.

**Reading an open search** (the user says "save the results on this page", "save this search", "save N pages"):

1. Record the brief first (**Write the brief** in `scoring`), with `naukriProfileCredits` for Resdex. When the recruiter caps Naukri credits ("no more than 20 credits"), put that number there: the cap is enforced only from the brief, and without a number no profile is opened.
2. `search_naukri_resdex` with no search fields (the open Resdex search), or `read_naukri_applicants` (the open applies list). Pass `openTab` (part of the tab URL, such as its `sid`) only when several Naukri tabs are open and the wrong one was read.

3. Report `fetchedTotal`, `judgedPassTotal`, `pagesFetched` and `pagesLeft`. To continue, `resumeQueryId`. A logged-out result means log in again (MFA QR), reopen the search, then resume.

**Running a Resdex search:** `search_naukri_resdex` takes `keywords` and `designation` (Boolean, turned on for you; `designation` is the factored title expression `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives))`, never a flat OR list of full titles), `minExperience`/`maxExperience`, `locations` (one city each), `includeRelocating`, `minSalaryLacs`/`maxSalaryLacs`, `includeUndisclosedSalary`, `activeIn` (as the dropdown shows it), `companies`, `excludeCompanies` and `noticePeriod`. `countOnly` is required: `true` returns the count and who matched, and saves nobody. Fill the form by hand (below) only for Department/Role, Industry, education, diversity or display filters, then call the tool with no search fields: a search with fields starts from an empty form.

**Why a search is refused.** Check before you send. After a refusal, change only the field at fault.

| Refused because | Send instead |
| --- | --- |
| Neither `keywords` nor `designation`, even with `companies` set. | A title Boolean in `designation`, or work words in `keywords`. |
| `minExperience` missing or below the brief's minimum, unless `countOnly: true`. | The brief's minimum or more. |
| Broken Boolean: unpaired quote or parenthesis, empty `()`, stray operator, `AND NOT`. | Fix it; `NOT (...)` works. |
| Boolean, quotes or brackets in a company field. | One plain name per entry. |
| A city or company Naukri does not suggest by that name. | A name it offered, as written. None offered: put the company in `keywords`, quoted; do not try spellings (`Ltd`). |
| `activeIn` is not a dropdown option. | The option as written: `6 months`, not `180 days`. |
| "Searching candidates with personal details is restricted": it read like a person's name, as some company names do. | The full company name in quotes, alone in `keywords`. Narrow with experience. |
| More than 1,000 matches. | The missing filter, or `acceptLargePool: true` when the recruiter wants the whole pool. |

"Could not fill the Resdex form", a page not open and an expired session are not about your values: do what the message says and send the same search again.

Do not read rows off the page with `eval` or pass them as `profiles`.

The tools judge every row they write against the brief. To judge people again, saved ones included, call `rejudge_project_people`. Do not add an AI column (fitment or any scoring column) to re-score search rows: rows read without a brief are re-read after the brief is recorded, not scored by hand. Keep must-haves to what the recruiter requires; put industry or company preferences in as nice-to-haves with weight 1, never above a must-have.

### Login

Follow **Naukri login (MFA QR)** in `computer`. `start_naukri_mfa_login` opens the portal itself when no MFA is asked; go straight to `resdex.naukri.com` or `hiring.naukri.com` after it. Work in the browser tab it opens. If `read_text` already shows the recruiter name and Resdex search form, skip login.

**"Change Login" page (Resdex asks for a subuser).** An earlier session holds the seat; do not log in again. Open the **Reset subuser** tab, pick this account's own subuser if several are listed, click **Reset & Login**, then reopen Resdex. This signs that subuser out elsewhere: if only other people's are listed, ask the recruiter first.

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
| Current location | `input[name="locations"]` | Type a city, pick from the suggestion list. `#prefLocCheckbox` includes candidates who prefer to relocate there. Use `run_steps` (`fill`, then `click` the option as `text=…`), or `eval` only to read the option's rectangle and `click` its coordinates. **Verify the chip text after picking** — the suggestion list can match a longer name (`Bhopal` → `Bhopalpattnam`); remove the wrong chip and pick the exact city before submitting. |
| Annual salary | `input[name="minCtc"]`, `input[name="maxCtc"]` | Lacs. `#include-candidate-ctc` includes candidates who did not disclose salary. |
| Active in | dropdown | Default `6 months`; widen to `1 year` or `All resumes` when the pool is thin. Clicks do not open it. `eval` to focus `.active-in-wrap [role=button]`, then `key` `['enter']`, then `eval` to read the `[role=option][title='All resumes']` rectangle and `click` its coordinates. Read `.active-in-wrap` back before you search. |

**Naukri/Resdex keyword planning:** Before proposing, reviewing, or reporting keywords for a Naukri/Resdex search — even when no search is requested — treat it as a query-planning task. If asked to check the current computer/search, inspect the visible search state first. Present a compact Boolean expression per tier, not a long list of full title phrases: factor function synonyms into one OR group and seniority synonyms into another, AND those groups, then OR any standalone title variants in a fenced branch. AND the entire title expression with that tier's required domain terms. Keep profile-review criteria (such as reporting scope) out of mandatory keywords unless explicitly requested. Remove duplicate terms, check character limits and operator grouping, and do not submit the search unless the user asks.

**Collapsible sections** — click the `h2.naukri-collapser-heading` to expand (`aria-expanded` shows its state):

- **Employment Details** (`.employment-details`):
  - *Department and Role* — `#fa-adv` (`Add Department/Role`), pick from the taxonomy.
  - *Industry* — `#ind-adv` (`Add industry`), pick from the taxonomy.
  - *Company* — `input[name="employeesInclude"]` (`Add company name`), with a `Search in` dropdown (`Current company` default) and an `Add Exclude Company` toggle.
  - *Designation* — `input[name="designation"]` (`designationBool` with Boolean on) (`Add designation`), with a `Boolean off` toggle (`#booleanDesignationsSearch`) and a `Search in` dropdown (`Current designation` default).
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

**Run the search:** scroll `button.adv-search-but` (`Search candidates`) into view, work out its screen position with `eval` (its rectangle, plus `window.screenX` and `window.screenY + outerHeight - innerHeight`), and use `click` there. Never call `.click()` or `dispatchEvent()` from `eval`: those are `isTrusted:false` and the driver refuses them. The page navigates to `/v3/search?sid=...&pageNo=1&resPerPage=40&...`. **Wait for the URL to change to `/v3/search` and verify `location.pathname` before reading the count.** Results may open in a new tab — if `eval`/`read_text` returns the form or `about:blank`, use `open` on the `/v3/search` URL or switch tabs instead of `ctrl+tab`.

### Reading Resdex results

- The result header reads `AI found N profiles for <query>, <min>-<max> yrs` — read `N` from the page text, not from memory. **Return only the regex match from `eval`** (`document.body.innerText.match(/AI found[^\n]+/)`), not the whole page text.
- Two tabs running the same search get different `sid`s; the search's identity is `sidGroupId`.
- Pagination: `Page 1 of N` in `.top-filters`; to move, change `pageNo` in the URL.
- A profile preview link is `/v3/preview?tabKey=profile&...&uniqId=...`; the raw object carries `dynamicEncryptedUniqueId` and `jsUserName`.
- **Listing rows are snapshots.** Use `open_passed_profiles` for passing rows, within the approved `naukriProfileCredits`. Re-score at `stage: "profile"` once the full profile is saved.


### Query design (what works)

- **A request for the planned keywords is still a sourcing task.** Apply the query guidance here before answering; do not treat saved project criteria or an earlier query as the finished keyword plan. Use the role, reporting scope and product/process context to assemble and review the search terms.
- **Boolean keywords are the main lever.** Turn Boolean on (`#booleanKeywordsSearch`). Build a compact expression from the concept families in **Boolean title strings** below. Factor repeated title wording into a function OR-group ANDed with a seniority OR-group; add standalone equivalent titles as a separately grouped OR branch. Write the role-specific variants yourself; the taxonomy is a lookup for more. **Skip `expand_job_title_keywords` for Naukri industry queries** — it returns a generic function/seniority boolean that ignores the industry; use it only as a title-side seed, then add the industry terms yourself.
- **Quote multi-word phrases only when phrase matching is needed.** Use source semantics deliberately: a phrase query may be longer and narrower than a factored unquoted term group.
- **Build a short, factored query:** `(((function alternatives) AND (seniority alternatives)) OR (standalone title alternatives)) AND (required industry alternatives)`. Parenthesize each group.
- **Use `NOT` to cut noise.** Resdex also has `+ Add Exclude Keywords`.
- **Always fill Designation for a role search.** Keywords match anywhere in the resume, so a title in Keywords alone returns the sales, HR, finance and purchase managers of the same companies. Put the title boolean in `input[name="designation"]` (turn on `#booleanDesignationsSearch`, `Search in` = `Current designation`) and leave Keywords for the industry terms only. Factor the titles in Designation too, every group in parentheses. The industry terms in Keywords take the place of the `AND (required industry alternatives)` fence. If few of the first page pass, read the failing titles, tighten Designation, and search again before paging on.
- **Contact details are not a judged criterion.** Resdex previews never show a phone or email. Do not put "contactable" in the brief's criteria; report contact counts from `open_passed_profiles` instead.
- **Experience band: the minimum is fixed.** Set the range the mandate implies and record the minimum years as a must-have in the brief. For a leadership role (head of function, GM, VP, CXO) never lower the minimum to find more people, on any source: maturity in the role is part of the requirement. Raising the maximum is fine.
- **Narrow to people worth judging before you page.** Every row read is judged and costs money. For a leadership role fill Experience (the brief's minimum to about 30) and Annual salary (`minCtc`, the floor the recruiter gave; without one propose a floor and say what it leaves out) on every tier. Tick `#include-candidate-ctc` only when the pool is thin. Leave `Active in` at `6 months` first: people who opened Naukri lately are the ones who answer. Over 1,000 matches, look at which filter is missing, swap generic keywords (`manager`, `software`) for specific ones, tighten Designation to titles at the level asked for, or slice by employer (`employeesInclude`). One search reads 2,000 at most. The salary floor and the activity window choose whom to read; they are not must-haves unless the recruiter says so.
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

Under 1,000 matches: send it again with `countOnly: false`. Over: add the missing filter first. Next tier: the same `designation`, with the adjacent industry's words in `keywords`.

### An expired Resdex link: find the person again

For Resdex links only. A link works for about 20 minutes; never reopen one Naukri calls unavailable.

**Before opening a link, for a CV too, check its age:** `read_project_people` with `fields: ["name", "profileUrl", "profileLinkReadAt"]`. `profileLinkReadAt` (UTC) is when the link was generated; the Added date is not. Under 20 minutes: open `profileUrl`. Older or empty: find the person again.

**Particular people (a CV or contacts for one or a few):** save only them, not the rest of the results. Check the CRM attachments and the tabs in the same account first. Otherwise, per person:

- Call `open_passed_profiles` with `action: "find_again"` and their `rowIds` (CRM Candidate IDs work). Do not write your own search first.
- Send its search fields as they are to `search_naukri_resdex`, always with `countOnly: true` (`false` adds the whole page). It is free and lists who matched.
- Listed: verify employer and title, then open only that `profileUrl`. Not listed: send each `ifNotFound` as `keywords` with the same experience and `activeIn`, no designation. Too many: AND a `narrowWith` term.
- Still missing after those: report them, do not keep searching.

**Many waiting passes with old links:**

1. Check the criteria first (`rejudge_project_people`, `action: "check"`): do not spend a credit on someone who no longer passes.
2. Rerun the search that found them, when you know it: one rerun brings back many links.
3. For the rest, call `open_passed_profiles` with `action: "find_again"`. Run each one as returned with `search_naukri_resdex`, `countOnly: false`.
4. Finish reading each search before the next one. People already on the tab get their new link; anyone else is judged as usual.
5. Call `find_again` once more with `peoplePerSearch: 1` for those still missing. If such a pool is over 160, add a `narrowWith` term with AND.
6. A person still not found has changed employer or left Resdex: report them, do not keep searching.

Then open them with `open_passed_profiles`, one credit each.

For missing details, first reuse the already-open profile as described below. If a paid profile needs reopening, use `paidOnly: true` with `find_again` and `action: "open"` after the recruiter approves the extra views. Start with one. Check Naukri's `Quota usage` on `https://recruit.naukri.com` before and after. `resdexCreditsUsed` only counts opens tracked by Arxena.

### Hiring Naukri (active applicants)

Open `hiring.naukri.com`, go to the job's applies list. **The applicant rows in the UI do not show email or phone — the Excel download does.** The Excel file for a page of active candidates carries the contact details (email, phone) and the profile link for every row; that is the only place they are visible.

1. List the posted jobs (Jobs & Responses) and note every job that matches the role: title or function, client and location. Applicants are free and come with phone and email, so every matching job's applicants go on the tab, not only the first job's.
2. For each matching job: open its applies list in the sandbox browser, then `read_naukri_applicants`. It reads the whole list in one call: for each page it sets 160 per page, selects all rows, downloads the page's Excel, reads it and writes the rows (with email, phone and the application link) to the People tab, judged at the profile stage. It does not stop at the target or on a page with no passes. If it stops early, call it again with `resumeQueryId` until it says `exhausted`.
3. Then the same job's **Others** folder (applies Naukri kept out of the inbox because they miss the job's filters — often as many as the inbox): `read_naukri_applicants` with `folder: "others"`, with the job's applies list open on any folder: the tool switches to Others itself, so do not click the folder menu first. It has no Excel, so its rows come from the list (work history, experience, CTC, location, skills; no phone or email) and are judged at the snapshot stage; it also reads every page. Open a pass's application for the phone, email and CV.
4. Columns other than the standard ones are the job's screening questions: each becomes its own `Q: <question>` column on the tab and is evidence for the judge.
5. Open each selected application with `open_passed_profiles`, then collect its contacts and resume in `computer`. Hiring profiles cost no credits.

When reporting totals, count from `get_sourcing_ledger` and `read_project_people` with `includeRejected` (or groupBy over `fitmentOutcome`): `read_project_people` hides rejected rows by default, so its plain total is not the tab size.

Read every page and job. Collect contacts from the Inbox Excel export or the full application. Read Hiring before Resdex because applicants cost nothing and Resdex profiles cost credits. Before moving to Resdex, including when resuming someone else's run, list the posted jobs again and use `get_sourcing_ledger` to verify that the Apply Inbox and Others searches ended `exhausted` for each matching job. Matching postings with the same title have their own applicants.

### Open waiting passes and save full profiles

1. Record any approved credit increase with `get_sourcing_ledger`. Open up to five profiles from one Naukri account with `open_passed_profiles`, passing only their People-tab `rowIds` and `action: "open"`. Check `status` for those rows and read `lastNote` for failures. For a CRM-only candidate, read `otherFields.profile_url` on the Candidate. Open a `hiring.naukri.com` link directly with `computer` in the Naukri account that owns the job: it is free and does not expire after 20 minutes. If it does not open, find the application in that job's applies list.
2. In `computer`, verify each open tab's candidate before using its controls. Dismiss the **Resdex Quota Utilisation Policy** notice if it appears. Read the email from the contact section and use **View phone number** for a missing phone. Open **Attached CV** on tabs that need a CV. Record the files already in `~/Downloads` before starting any downloads.
3. Use **Batch clicks across Chrome tabs** in the Computer skill to start **Download Resume** on the verified tabs. Let Chrome finish the transfers together. For Hiring applications use the **Download CV** control when that is the label shown. For a single profile, click its native control with `run_steps`.
4. Match each completed PDF or Word file to its candidate by name or verified content. Completion order can differ from tab order. In `computer` `exec`, run `printf 'ARX_OUTPUT_FILE:%s\n'` with the verified absolute paths, up to five files totaling 50 MB. Split larger exports. Use each returned `fileId` only for its matching candidate.
5. Find matching Candidate records across projects and follow their `peopleId` links. CV, phone and email are one step, even when only the CV is asked for: verify identities and save the profile's phone and email with `update_one_person`, keeping other valid contacts. If the same primary email is already on a duplicate Person, save it as an additional email. Save each CV with `save_candidate_cv` and compare the CV text it returns with the CRM contacts. Done means none missing; report any the profile lacks. Close the finished profile tabs.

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
