## Query planning

Break the request into queries before the first search, then measure before you scale.

### Build the queries

1. **Track**: companies, people, or people at named companies (the Plan table).
2. **One query, one carrier.** The carrier is the facet with a small known set; everything else fences it.

   | The user gave you | Carrier | Fences |
   | --- | --- | --- |
   | up to 50 named companies | the company | title |
   | an industry and a city | the title | industry, city |
   | a title and no company | the title | city |

   Expand titles with the synonym ladders. State the cities you expand to ("tier 1 = Mumbai, Delhi NCR, Bangalore, Hyderabad, Chennai, Pune, Kolkata, Ahmedabad").
   `industry` is a label; `keywords` is a bag over about and specialties. Label for the sector, keywords only for a segment the label cannot express ("oncology"); never the same word in both.
   Two broad facets: run two queries and intersect on `linkedinUrl` — an AND loses rows silently, an OR floods.
3. **Slice a big request** by city and title band so each slice stays under the source's cap (see its "Limits and exhaustion").
4. **Variants.** Write two or three versions of the main query that differ by one word or phrase (a synonym, the industry term, with or without a skill word). One word can change the yield a lot, so do not assume.
5. **Exhaustive: record the plan.** Write the queries you will run into the brief (`get_sourcing_ledger` `brief.queries`: source, query, slice, entity) before the first search. Run every one. The ledger's `coverage.frontier.unattempted` is the stop condition, not the target; a query counts only once its rows are on the project tab.

### Boolean strings

Goal: the largest pool of possibly relevant profiles in the fewest characters and queries — a missed person is a lost hire. Build from four word families: abbreviations, spelling/wording variants, function words, and hierarchy words. Use the shared title taxonomy / Boolean generator where available, inspect its samples for missing synonyms, and factor repeated words into compact groups instead of listing every full title separately. The factored groups must still cover each meaningful function × seniority combination; add standalone equivalent titles as a separate branch.

- **Quote every multi-word phrase.** `"plant head"` is the phrase; `plant head` matches both words anywhere — how `plant HR head` and `plant EHS head` get in.
- **Factor for character limits, then fence every branch:** place synonyms for the role's function in one OR group and synonyms for seniority/authority in a second OR group, AND the groups, and OR any standalone equivalent titles in a separately parenthesized branch. Wrap the whole title expression before ANDing the mandatory industry/skill fence: `(((function terms) AND (seniority terms)) OR (standalone title terms)) AND (required domain terms)`. This compactly covers the cross-product without repeating the hierarchy word in every phrase. Keep applicable equivalents; remove duplicates and irrelevant terms. Never let an ungrouped `OR` bypass the title or domain conditions.
- **Budget characters deliberately:** prefer the factored expression to a long list of quoted title phrases; quote only phrases that need exact-phrase matching. After drafting, check character/term length and operator grouping. If over the source limit, split one family across queries while preserving the domain fence in every query; do not truncate the string or drop a whole role family silently.
- **`NOT` cuts the noise tail.** A broad word pulls a large irrelevant set (`"CEO"` also finds `assistant to CEO`); exclude the noise term, not the word that finds the right people.
- **Think before you query.** Write the four word families down, draft 2–3 variants, read the count after each, then iterate.
- **Get the function and grade words from the taxonomy service.** `expand_job_title_keywords` (jobTitle, optional companyName) resolves the title to `stdFunction`/`stdGrade` and returns `keywordGroups` (a function group and a grade group, each with `terms` and a `clause`) plus a ready `booleanQuery` like `(procurement OR purchasing OR buyer OR sourcing) AND (head OR director OR vp OR "vice president")`. Use its terms as the function and hierarchy word families, then add your own abbreviations, typos and the fence. It is a starting point, not the final string: drop terms that are too broad for the source, and never let its leadership reading of "executive" stand (`people` → Job title rules).
- **Syntax differs by source — check the count after each change:**
  - **LinkedIn** (Recruiter, Sales Navigator, main search): `AND`, `OR`, `NOT` **must be uppercase** — lowercase is read as a search word. `" "` exact phrase; `( )` grouping. Precedence: quotes → parentheses → NOT → AND → OR. No wildcards or `+`/`-`. Sales Navigator caps 15 operators; Recruiter has none.
  - **Google**: `" "` exact phrase, `-term` to exclude (no space), `OR` uppercase, `( )` grouping; no `NOT`.
  - **Naukri Resdex**: operators are **case-insensitive**; `" "` exact phrase, `( )` grouping, `AND` implicit between adjacent terms. `NOT (...)` works; `AND NOT (...)` is a validation error. Also has `+ Add Exclude Keywords`. **Designation** has its own Boolean toggle and takes the same string; **Company** ignores a boolean expression.
  - **Bright Data / Harvest**: plain words per entry, not boolean.

### Dipstick

Use when the request is ambiguous and the full run is expensive (the intake gate). It is process, not knowledge: the model will not do it by default.

1. Run 2 to 4 cheap probes of about 20 to 100 rows, one per reading of the ambiguity (a title variant, an industry term, HQ against presence). Independent probes go in the same step.
2. Read the yield, not the rows (`get_sourcing_ledger`, `read_project_people` with `summarize`). Note what the market looks like: how many rows, how many duplicates, which titles and employers dominate.
3. Ask the user once, with that insight and a recommended option ("Mumbai fintech heads return 40 rows; 'India' returns 900 and mostly operations roles. Which did you mean?").

### Probe, then scale

- **Bright Data: the estimate is the probe** (5 rows/slice, ~$0.01; `samplePrecision`). Fund slices that clear the bar; filter `probe` = No when counting.
- **LinkedIn/SERP: one page per variant.**
- Score probes with one column. Compare the variants on rows returned, the share that pass or are unknown, and duplicates.
- Scale the variant with the best share. Say in one line which word change made the difference.
- Quote only yields you measured. If the probe shows the reachable pool is far below the target, say so and ask (widen, relax a nice-to-have, add a source, raise the cap) before the full spend.
- A probe counts against the cap the user approved once. It needs no new approval.

### Large lists

About 1,000 rows or more. One query will not reach it, and rows keep arriving while you score.

1. Build the slices (by city and title band), two or three variants, and a probe, as above.
2. Ask once for the target, the caps and the rubric (`scoring`). That yes covers every slice inside the caps.
3. Launch the independent slices in the same step. Never one call per row or per person.
4. Score each batch at the snapshot stage as it lands, with one column. Fetch profiles only for rows that passed or are unknown, and only as many as the target needs.
5. After each round report one line per slice: rows, the pass-or-unknown share, duplicates, spend. Drop a slice whose share is far below the others and give its budget to the best one.
6. If the probe says 5,000 is not reachable, say so before the full spend and offer the choices.

### Evidence

{{include: evidence-ladder}}
