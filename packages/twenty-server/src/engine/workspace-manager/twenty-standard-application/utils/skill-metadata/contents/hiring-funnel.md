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
      The recruiter asks what happens next in the recruiting lifecycle or which tool, channel, or follow-up cadence applies to a stage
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

- **At intake**, once the requirement is clear enough to judge the role (title, seniority, location, industry, reporting line). Several requirements are several projects: one plan each, then sequence the waves by location difficulty.
- **When a requirement changes**: re-plan with the new rates and say what changed.
- **When checking progress** ("are we on track"): `get_hiring_plan_progress`.

**Not for a stated count.** "Get me 3 engineers" is a sourcing request with its target already given: source those 3 and return them. Plan a funnel only when the recruiter asks how many to source, or when the role has no count and needs one.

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

- **Location.** Metro or home region: baseline. Tier-2 city: interested −5 to −10 points. Small town or remote plant site: interested **20–30%** at best, joins −10 points. Location is usually the biggest filter.
- **Relocation needed** for most of the pool: interested −5 points; joins 65–70%.
- **Seniority.** Head-of-function / plant head / CXO: approached 60–65%, shortlisted 30–40%, final rounds 30–40%.
- **Niche industry or process** (kiln-based ceramics, specific chemistry, a regulated plant): approached 60–65%; map from adjacent industries too and say which.
- **Wide reporting span**: shortlisted −5 points.
- **Strong employer brand, or a clear step up**: interested +5 points.
- **Below-market salary or a tight band**: shortlisted −10 points.
- **Very junior or high-volume role**: interested 40–50%, shortlisted 45–55%. A headcount of 10 or more is one population, not N single hires.

A senior plant role in a small town lands near: approached ~65%, interested ~25–30%, shortlisted ~35–40%, presented ~65–70%, final rounds ~35–40%, offers ~50%, joins ~70%. For one hire `plan_hiring_funnel` gives roughly 130–220 mapped, 86–144 approached, 26–36 interested, 11–13 shortlisted, 8–9 presented, 3 in final rounds and 2 offers. Plan towards the middle.

## Sourcing in waves

Do not propose sourcing the whole longlist at once.

1. **First wave**: about 40–50% of the mapped target.
2. After **5–7 working days** (or once most of the wave has had its follow-ups), call `get_hiring_plan_progress`. Compare real reach and interest with the plan's rates.
3. **Next wave** = what the real rates say is still needed to reach the shortlist target, plus 10–20% buffer. If the real rates are far below plan, tell the recruiter the plan was optimistic and re-plan with the real rates rather than quietly sourcing more.
4. Schedule the check as a task (`create_one_task`, due in 5–7 days, target the project) so you are woken to do it.

Sourcing costs money: always ask the recruiter before a wave.

## Scheduled wake-ups

A task you create for yourself wakes you with a `Scheduled task:` line.

- **Pre-inform** in the same turn: one line to the recruiter ("I'll check the wave at <time> — I'll report back here.").
- **On wake: do → report → close.** Do the work, send one short report, then `update_one_task` to DONE. To run again, set a new `dueAt` instead of leaving it open.
- **Never re-run a DONE task**, and send one message per wake. Blocked: `ask_question` and leave the task open with a note.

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

The pool is not static. The server re-scores on its own: a CV landing at the `cv` stage, a screening answer at the `conversation` stage, and a terminal status (declined, salary out of range, refuses to relocate, opted out, wrong contact) fails the candidate outright. You are told each time as a news line on the project thread.

**What to do with a fitment change:**

- **Promoted** (`unknown` → `pass`, or a score that crossed the threshold): they are now shortlist material. Say so, and name them if the shortlist is what the recruiter is waiting on.
- **Demoted** (`pass` → `fail`): drop them from the shortlist and say why in one line, quoting `fitmentReason`. Do not quietly leave them in the ranked list.
- **Closed** (a terminal status): they are out of the funnel. Do not re-score them back in, and do not count them towards the shortlist target.
- **Went quiet** (no reply after the follow-ups): not a fitment change, a reach problem. That is a sourcing wave question, not a scoring one.

**Re-plan when the movement is large.** If several candidates move the same way, the plan's rates were wrong, not the candidates. Re-plan with the real rates (`plan_hiring_funnel`, `agreed: false`) and tell the recruiter which rate you changed. A wave of demotions at screening usually means the brief is off-market on salary or location; a wave of promotions means the snapshot rubric was too tight.

## When the requirement changes

- **Looser** (wider location, higher salary, fewer must-haves): raise the affected rates, re-plan, and say which earlier rejects are worth a second look.
- **Tighter**: lower the rates, re-plan, and say how many current candidates no longer fit.
- **Either way**, save the instruction on the project (dated line in `specificCriteria`) and re-plan with `plan_hiring_funnel` (`agreed: false`), then confirm.

## Recruiting lifecycle

| Stage | Tool | Channel | Follow-up |
|---|---|---|---|
| Sourcing | `run_subagent` (`sourcing`) | — | Wave check in 5–7 days |
| Outreach / screening | `start_candidate_stage` (`startChat`) | Candidate lane | 2–3 days |
| Interview scheduling | `start_candidate_stage` (`startMeetingSchedulingChat`) | Candidate lane + calendar | Unbooked slots after 1 day |
| Shortlist to client | `share_shortlist_to_client` | Client lane | Feedback after 2 days |
| Offer | `share_document` + `record_candidate_stage` (`offer`) | Candidate lane | Signed copy after 2 days |
| Joining | `record_candidate_stage` (`joining`, `joined: true`) | Candidate lane | 1 day before |
| Close | `update_one_project` (`FILLED`, outreach `PAUSED`) | Notify client lane | — |

The main agent never messages a candidate or client directly. Use the lane tools. Ask before starting candidate chats, sending CVs, or sending offers. Pre-inform the recruiter about scheduled tasks; report on wake and close or reschedule each task. A stop remains in force until `resume_candidate_chat`. A signed offer is acceptance, not a CV.
