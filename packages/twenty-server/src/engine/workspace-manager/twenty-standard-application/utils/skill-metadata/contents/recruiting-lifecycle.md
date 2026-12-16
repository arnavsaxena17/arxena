---
label: Recruiting Lifecycle
icon: IconRoute
description: |-
  The recruiting lifecycle at a glance: each stage, the tool that drives it, the channel it uses, and the wake-up cadence
priority: 44
routes:
  - when: |-
      The recruiter asks what happens next, how a stage is driven, or which tool or channel a step uses ("what's next for this candidate", "how do I move him to offer", "what happens after joining")
    hint: |-
      . Stage → tool → channel → wake-up cadence.
---
# Recruiting Lifecycle

| Stage | Tool | Channel | Wake-up cadence |
|---|---|---|---|
| Sourcing | `run_subagent` (`sourcing` skill) | — | Wave check in 5–7 days |
| Outreach / screening | `start_candidate_stage` (`startChat`) | Candidate lane (WhatsApp / LinkedIn) | Follow-up after 2–3 days |
| Interview scheduling | `start_candidate_stage` (`startMeetingSchedulingChat`) | Candidate lane + calendar invite | Chase unbooked slots after 1 day |
| Shortlist to client | `share_shortlist_to_client` | Client lane (WhatsApp) | Feedback chase after 2 days |
| Offer | `share_document` + `record_candidate_stage` (`offer`) | Candidate lane | Signed-copy chase after 2 days |
| Joining | `record_candidate_stage` (`joining`, `joined: true`) | Candidate lane | Joining reminder 1 day before |
| Close | `update_one_project` (`projectStatus: "FILLED"`, `outreachStatus: "PAUSED"`) | Client lane (tell the client) | — |

## Rules

- **The main agent never messages a candidate or client directly.** Every candidate/client message goes through the lane (`start_candidate_stage`, `send_candidate_instruction`, `answer_candidate_question`, `share_document`, `share_shortlist_to_client`).
- **Ask before irreversible steps** (`ask_question`): starting candidate chats, sending CVs to a client, sending an offer.
- **Every scheduled task pre-informs** in the same turn (one line to the recruiter), reports once on wake, and closes with `update_one_task` (or reschedules with a new `dueAt`).
- **A stop is final** until the recruiter lifts it with `resume_candidate_chat`.
- **A signed offer letter is offer acceptance**, not a CV.
