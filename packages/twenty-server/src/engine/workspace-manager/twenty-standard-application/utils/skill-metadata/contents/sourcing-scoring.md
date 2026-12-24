## Scoring

Turn explicit criteria into a short rubric (usually 3–6); default unstated preferences to nice-to-have. A stated requirement is a must-have. Score only facts the evidence can establish. Unknown is not a pass for a must-have. Later checks (references, compensation, availability) stay outside fit score unless explicitly requested as fit criteria.

Use snapshot evidence when it decisively establishes a criterion. Fetch a full profile for unresolved criteria, then score again. Enrich only when a criterion cannot be resolved from available profile evidence. A candidate counts toward target only when they meet the fit threshold and have a contact channel. Report unresolved evidence separately.

Use the server's fitment result and threshold; do not invent or lower thresholds. The user may request a higher minimum. Save only qualified people to CRM.

### Rubric patterns

- Role-led: title and geography; seniority and industry may distinguish strong fits.
- Company-led: employer and title family; experience or company stage may distinguish fits.
- Skill-led: demonstrated skills and relevant work; title is supporting evidence.

Choose the pattern that matches the request and keep the criteria tied to evidence.

### Write the brief

Record it with `get_sourcing_ledger` before the first search: role, location, experience band, must-haves, `projectId`, target and caps. Without a brief the search is refused. Write the typed `spec` on the brief too, not only `criteria` text:
- `hard`, `soft` and `exclusions` as separate constraints, each with `field` and the recruiter's `userWords`. One exclusion per entry: never one comma list.
- A range on every numeric constraint the rows carry as a field: `experience_years` (years), `salary` (lakh a year), `notice_period` (days), `last_active` (days since seen). `min`/`max` are the hard limits; `idealMin`/`idealMax` the band that scores full marks. Code checks and scores these from the row's own fields, so the model is not asked them and the ranking costs nothing to change.
- `tiers` on `location` (and on industry when it has a clear core): `direct`, `adjacent`, `notRelevant`.
- `scoring.grade` from the role's title taxonomy `std_grade` (ceo, leadership, senior -> `leadership`; mid -> `mid`; entry, intern -> `entry`). It sets the default weights of the eight graded dimensions: `role_level`, `industry_closeness`, `scale`, `level_credibility` (is the title backed by years and pay; a long stay at one employer explains pay under budget), `employer_calibre`, `career_trajectory`, `career_stability` (recent short stints, not early-career ones) and `education_tier`. Leadership weighs scale and stability more, entry weighs education more. Set `scoring.functionRoot` to the role's `std_function_root` too: it picks anchors written for that function where they exist (the defaults lean manufacturing, so rewrite the `scale` anchors in `scoring.dimensions` for other functions until that function has its own).
- `scoring.dimensions` only for what this mandate changes: anchors (what a 5, a 3 and a 1 look like) or weights. Raise `education_tier` when the employer or industry cares about institutes and name them in its anchors; set a weight to 0 when the recruiter says not to consider it ("ignore job-hopping" -> `career_stability` 0). Look at a sample of the tab first (`read_project_people`) so the anchors and ranges match what the rows actually hold.

The brief's mandate (who, spec, exclusions) is saved on the project and is what every judge, rejudge and "Judge selected" on the tab reads. Pass `keepAsDraft: true` to try a different requirement on this thread without changing the project's. After changing only ranges, tiers or weights, call `rejudge_project_people` with `action: "rescore"`: it re-ranks with no model call.

### Keep verdicts honest

- **The pass criteria are the recruiter's.** Never drop, reword or soften a must-have to get more passes: a target is met with people who fit, or the shortfall is reported. When you update the brief, repeat the must-haves word for word; `get_sourcing_ledger` refuses a changed one without `criteriaChangeReason` (what the recruiter said).
- **"Do not count X" means X fails.** When the recruiter leaves a group out of the number, write the must-have so that group does not meet it ("Background in ceramics, tiles, insulators or sanitaryware; cement, glass or refractory alone does not qualify"). Never keep the group in the must-have with a counting note beside it: every pass counts toward the target. People who lose their pass stay on the tab with the reason, so nothing is deleted; report them as a separate number.
- **When the criteria changed, rejudge.** Older verdicts answer the old question. Call `rejudge_project_people` with `action: "check"` at the start of a follow-up run and before you report a count; while `stale.pass` is above 0, call `action: "run"` (scope `passes` when must-haves were added, tightened or reworded; `all` only when the recruiter loosened one) until `remainingInScope` is 0. The run judges in the background and each call waits up to 4 minutes on it, so a second `run` call keeps waiting on the same run rather than starting another. Report `currentPasses`, and how many lost their pass and why.
- **Name the tier.** Pass `tier` ("Insulators", "Sanitaryware") on every search call, resumed ones too. All tiers share one tab: passes score 60 to 100, undecided rows 40 to 59, fails below 40. Inside a band the score mixes the model's 1–5 grades on role level, industry closeness and scale with the structured fields scored against the spec's ranges (years, pay, notice, last active, location); `fitmentBreakdown` shows each part. Everyone below the pass band keeps the reason. To show the recruiter who failed, read the tab with `includeRejected: true`.
