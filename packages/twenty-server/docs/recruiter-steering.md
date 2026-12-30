# Recruiter WhatsApp follow-ups

## Contract

One authenticated recruiter, workspace and project thread has one live writer. Keep the original messages and timestamps. An agent turn can cover several requests. A request can span turns. Never acknowledge work as complete just because it was dispatched.

1. Resolve the sender before dispatch. For a bound recruiter who is also an engaged candidate, give the lane decision recent conversation context and explicit reply evidence. Preserve client isolation, candidate timing and the existing fallback for ambiguous identities.
2. Persist incoming recruiter messages. For a fresh WhatsApp request, collect same-thread text for five seconds of silence, up to twelve seconds from the first message. Present the burst in order without a decision call. Commands, pending answers and existing media handling keep their own paths.
3. During execution check pending text before model steps and local tool dispatch. Ask the configured DecisionsService with recent dialogue, current activity and the new message. No new model setting. Coalesce concurrent checks. Never include tool payloads or raw credentials.
4. STEER adds instructions to the next main model step. PAUSE yields the affected work and allows a text response only, preserving what is outstanding for the next recruiter message. QUEUE leaves an independent assignment for the normal FIFO drain. On uncertainty, timeout or failure, return control to the main agent for clarification before more actions. No automatic cancellation or parallel assignments.
5. A delegated run must yield before further local tool use when instructions change. Return its saved run reference to the parent for replanning. Do not expose unrelated recruiter text to a delegated model. Already dispatched actions may finish. Check their outcomes before resuming.
6. Only consume messages from the authenticated WhatsApp intake for this thread. Preserve files, web messages and scheduled events in the ordinary queue. Keep unconsumed messages recoverable on interruption. Suppress generic busy replies. Acknowledge meaningful pauses once.

## Acceptance and boundaries

- A question followed by a qualifier during the initial window gets one answer. Continuous input cannot extend collection indefinitely.
- An amendment during execution appears once in the next model input and stays in subsequent context. An independent request remains queued even if a later message pauses work.
- A changed prerequisite during delegation stops the next local action. A failed decision cannot authorize an action. Concurrent calls must not execute a stale plan.
- A stale stream cannot claim another stream's queue. Late arrivals after the final step drain normally. Retain workspace, role, permission and spend controls.
- Test with synthetic data. Before deployment replay ambiguous dual-role messages, check actual Jev choices, verify WhatsApp delivery and simulate worker interruption in staging. Watch decision errors, stale claims and queue latency.

This phase uses the existing transcript and queue. No new task database, credential retry policy, cancellation of an in-flight external request, automatic resumption on vault changes or concurrent mandate execution.
