---
label: Hiring Funnel
icon: IconFilter
description: |-
  Estimate how many candidates a recruiting role needs at each stage (mapped, approached, interested, shortlisted, presented, offers, joins), save the plan on the project, track it against actuals, and post the ranked shortlist in chat
priority: 45
routes:
  - when: |-
      A new recruiting requirement or JD, or the recruiter asks how many candidates to source / map / approach to close a role ("how many profiles do we need", "plan the funnel", "are we on track")
    hint: |-
      . The counts come from plan_hiring_funnel, never from your own arithmetic.
  - when: |-
      The recruiter changes a requirement on an open role (location, salary, experience, must-haves): re-plan the funnel
  - when: |-
      The recruiter asks for the shortlist, "who is ready", "who can I send", or the names behind the shortlisted count
    hint: |-
      . Read the pool with read_project_people filtered to candConversationStatus CONVERSATION_CLOSED_TO_BE_CONTACTED, sorted by fitmentScore, and post the ranked list in chat.
---
# Hiring Funnel

Work back from the hires to how many candidates each stage needs. The plan sets the sourcing target and tells you, later, whether to propose another sourcing wave. It is saved on the project in `outreachConfig.hiringPlan`.

## When

- **At intake**, once the requirement is clear enough to judge the role (title, seniority, location, industry, reporting line). A message with several requirements is several projects: one plan each, then sequence the waves by location difficulty.
- **When a requirement changes**: re-plan with the new rates and say what changed.
- **When checking progress** ("are we on track", a scheduled check): `get_hiring_plan_progress`.

**Not for a stated count.** "Get me 3 engineers", "find 5 developers" is a sourcing request with its target already given: source those 3 and return them. A funnel plan and a wave proposal answer a question the recruiter did not ask, and asking "shall I start a wave?" before doing the work stalls a request that was already clear. Plan a funnel only when the recruiter asks how many to source, or when the role has no count and needs one.

## Flow

1. `learn_tools({ toolNames: ["plan_hiring_funnel", "get_hiring_plan_progress"] })` once. `ask_question` is always available; do not learn it.
2. **Read the role** from the project brief and the recruiter's words. Note each factor below that applies.
3. **Choose a rate range per stage**: start from the baseline, move it for each factor, and keep ranges (min–max), not single numbers.
4. **Call `plan_hiring_funnel`** with the rates, `hires` (default 1), `targetDate` if given, `assumptions` (one line per factor you applied) and `agreed: false`. It returns the counts per stage. Never work the counts out yourself.
5. **Show the recruiter the funnel** as a short table or list: stage, count, conversion. Then two or three lines on why (the assumptions) and the sourcing wave you suggest. Ask with `ask_question` whether to go with it.
6. **On a yes**, call `plan_hiring_funnel` again with the same input and `agreed: true`. On changes, apply them and propose again.

## Baseline conversion (previous stage → this stage)

| Stage | Baseline | What it means |
|---|---|---|
| Approached (of mapped) | 60–75% | Reachable, and fits on paper once looked at closely |
| Interested (of approached) | 30–40% | Replies, is open to a move and to the location |
| Shortlisted (of interested) | 35–45% | Screened: salary, notice period, experience all fit |
| Presented (of shortlisted) | 60–75% | Recruiter judges them strong enough for the client |
| Final rounds (of presented) | 30–45% | Client takes them to the last round |
| Offers (of final rounds) | 40–60% | Client makes an offer |
| Joins (of offers) | 65–80% | Accepts and joins (no counter-offer, no drop-out) |

## Factors that move the rates

Apply each that fits, and write it as an assumption.

- **Location.** Metro or the candidate's home region: baseline. Tier-2 city: interested −5 to −10 points. Small town or remote plant site: interested **20–30%** at best, joins −10 points. Location is usually the biggest filter.
- **Relocation needed** for most of the pool: interested −5 points; joins 65–70% (counter-offers, family).
- **Seniority.** Head-of-function / plant head / CXO: fewer people, more careful. Approached 60–65%, shortlisted 30–40%, final rounds 30–40%.
- **Niche industry or process** (e.g. kiln-based ceramics, specific chemistry, a regulated plant): approached 60–65%; the longlist is small, so map from adjacent industries too and say which.
- **Wide reporting span** (several functions report in): shortlisted −5 points; few people have run all of them.
- **Strong employer brand, or a clear step up** for the candidate: interested +5 points.
- **Below-market salary or a tight band**: shortlisted −10 points.
- **Very junior or high-volume role**: interested 40–50%, shortlisted 45–55%. A headcount of 10 or more is this case: plan it as one population, not N single hires.

A senior plant role in a small town (for example a Head of Operations at a ceramics plant) lands near: approached ~65%, interested ~25–30%, shortlisted ~35–40%, presented ~65–70%, final rounds ~35–40%, offers ~50%, joins ~70%. For one hire `plan_hiring_funnel` gives roughly 130–220 mapped, 86–144 approached, 26–36 interested, 11–13 shortlisted, 8–9 presented, 3 in final rounds and 2 offers. The low end assumes the better rate at every stage, so plan sourcing towards the middle.

## Sourcing in waves

Do not propose sourcing the whole longlist at once.

1. **First wave**: about 40–50% of the mapped target.
2. After **5–7 working days** (or once most of the wave has had its follow-ups), call `get_hiring_plan_progress`. Compare real reach and interest with the plan's rates.
3. **Next wave** = what the real rates say is still needed to reach the shortlist target, plus 10–20% buffer. If the real rates are far below plan, tell the recruiter the plan was optimistic and re-plan with the real rates rather than quietly sourcing more.
4. Schedule the check as a task (`create_one_task`, due in 5–7 days, target the project) so you are woken to do it.

Sourcing costs money: always ask the recruiter before a wave.

## Reading progress

- **Behind at an early stage** (approached, interested): more profiles, or wider mapping (adjacent industries, nearby cities, a level below).
- **Enough interested but few shortlisted**: the screen is too tight or the brief is off-market (salary, location). Tell the recruiter; that is a requirement conversation, not a sourcing one.
- **Shortlisted but not presented**: the recruiter needs to act. Remind them with the names.
- **Late stages thin** (2 or fewer in final rounds): top up early. One drop-out at that stage halves the pool.
- **Joins are not tracked by any status yet**: ask the recruiter when an offer is accepted.

## The shortlist

The deliverable is a ranked list posted in chat: no shortlist object, no shortlist tool. The tab is the store; the list is a read of it.

**When:** the recruiter asks for the shortlist, "who is ready", "who can I send", or the names behind the shortlisted count; or progress shows shortlisted at target.

1. `learn_tools({ toolNames: ["read_project_people", "rescore_candidates_from_screening"] })` once.
2. Read the pool, not the tab: `read_project_people({ projectId, filter: [{ columnId: "candConversationStatus", kind: "condition", operator: "equals", value: "CONVERSATION_CLOSED_TO_BE_CONTACTED" }, { columnId: "stopChat", kind: "condition", operator: "equals", value: false }], sort: { field: "fitmentScore", order: "desc" }, limit: 50 })`. That status is the threshold. `stopChat` is a boolean, so filter it as `false`.
3. Rank by `fitmentScore` (already sorted). No score sorts last; never invent one. Drop `fitmentOutcome` `fail` even if the status says otherwise.
4. One line each: `1. <name> — <title> at <company> · fitment <score> · <fitmentReason> · <channel>`. Channel is phone if present, else LinkedIn. Shorten the reason; do not overclaim.
5. Close with the count and the gap: "N shortlisted against a target of M." Below target, name the short stage and the next wave. At or above, say it is ready to present.
6. Never page the tab to build the list. One filtered read is the list; if the pool is larger, say how many and post the top 50.

**Sending it to the client** is outbound: ask first, every time, and name the candidates. Never send a list the recruiter has not seen in chat.

## When fitment moves

The pool is not static. Candidates answer, send a CV, go quiet, decline, or turn out to be out of band. Each of those changes fitment, and the server re-scores on its own: a CV landing re-scores at the `cv` stage, a screening answer re-scores at the `conversation` stage, and a terminal status (declined, salary out of range, refuses to relocate, opted out, wrong contact) fails the candidate outright. You are told each time as a news line on the project thread.

**What to do with a fitment change:**

- **Promoted** (`unknown` → `pass`, or a score that crossed the threshold): they are now shortlist material. Say so, and name them if the shortlist is what the recruiter is waiting on.
- **Demoted** (`pass` → `fail`): drop them from the shortlist and say why in one line, quoting `fitmentReason`. Do not quietly leave them in the ranked list.
- **Closed** (a terminal status): they are out of the funnel. Do not re-score them back in, and do not count them towards the shortlist target.
- **Went quiet** (no reply after the follow-ups): not a fitment change, a reach problem. That is a sourcing wave question, not a scoring one.

**Re-plan when the movement is large.** If several candidates move the same way, the plan's rates were wrong, not the candidates. Re-plan with the real rates (`plan_hiring_funnel`, `agreed: false`) and tell the recruiter which rate you changed. A wave of demotions at screening usually means the brief is off-market on salary or location; a wave of promotions means the snapshot rubric was too tight.

## When the requirement changes

- **Looser** (wider location, higher salary, fewer must-haves): raise the affected rates, re-plan, and say which earlier rejects (e.g. "Won't Relocate", "Salary Out of Range") are worth a second look.
- **Tighter**: lower the rates, re-plan, and say how many current candidates no longer fit.
- **Either way**, save the instruction on the project (dated line in `specificCriteria`) and re-plan with `plan_hiring_funnel` (`agreed: false`), then confirm with the recruiter.
