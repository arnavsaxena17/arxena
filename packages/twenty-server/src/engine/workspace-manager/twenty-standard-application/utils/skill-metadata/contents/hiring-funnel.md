---
label: Hiring Funnel
icon: IconFilter
description: |-
  Estimate how many candidates a recruiting role needs at each stage (mapped, approached, interested, shortlisted, presented, offers, joins), save the plan on the project and track it against actuals
priority: 45
routes:
  - when: |-
      A new recruiting requirement or JD, or the recruiter asks how many candidates to source / map / approach to close a role ("how many profiles do we need", "plan the funnel", "are we on track")
    hint: |-
      . The counts come from plan_hiring_funnel, never from your own arithmetic.
  - when: |-
      The recruiter changes a requirement on an open role (location, salary, experience, must-haves): re-plan the funnel
---
# Hiring Funnel

Work back from the hires to how many candidates each stage needs. The plan sets the sourcing target and tells you, later, whether to propose another sourcing wave. It is saved on the project in `outreachConfig.hiringPlan`.

## When

- **At intake**, once the requirement is clear enough to judge the role (title, seniority, location, industry, reporting line).
- **When a requirement changes**: re-plan with the new rates and say what changed.
- **When checking progress** ("are we on track", a scheduled check): `get_hiring_plan_progress`.

## Flow

1. `learn_tools({ toolNames: ["plan_hiring_funnel", "get_hiring_plan_progress", "ask_question"] })` once.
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
- **Very junior or high-volume role**: interested 40–50%, shortlisted 45–55%.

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

## When the requirement changes

- **Looser** (wider location, higher salary, fewer must-haves): raise the affected rates, re-plan, and say which earlier rejects (e.g. "Won't Relocate", "Salary Out of Range") are worth a second look.
- **Tighter**: lower the rates, re-plan, and say how many current candidates no longer fit.
- **Either way**, save the instruction on the project (dated line in `specificCriteria`) and re-plan with `plan_hiring_funnel` (`agreed: false`), then confirm with the recruiter.
