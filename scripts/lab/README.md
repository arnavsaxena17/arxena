# Conversation Lab — recruiting flow scripts

Drive the full recruiting lifecycle (requirement → JD → sourcing → candidate
chats → shortlist → client feedback → interviews → offers → signed offer →
joining → closed) in the Conversation Lab, with no real WhatsApp/email/calendar
sends.

The lab is the transport: `POST /webhook/lab/inbound` feeds a message as a
phone number, and `GET /webhook/lab/transcript?phone=` reads the same rows the
lanes write. Outbound sends are captured into the CRM tables (simulation), and
delayed jobs run 60 times faster (an hour takes a minute, a day 24 minutes).

## Prerequisites

- Server and worker running locally (`npx nx start twenty-server` and the
  worker), `CHAT_SIMULATION=true` (or the lab context is active).
- `psql` on PATH and the local Postgres (`postgres://postgres:postgres@localhost:5432/default`).
- The workspace has a recruiter workspace member with a phone number.

## Scripts

| Script | What it does |
|---|---|
| `lib.sh` | Shared helpers: `lab_send`, `lab_send_document`, `lab_transcript`, `lab_reset_candidate`, `lab_wait_for_reply`, `lab_wait_for_server`, `lab_now`. Source it. |
| `seed.sh client <client-id> [phone]` | Gives one existing client contact a test phone and login, so you can speak as them. |
| `seed.sh` | Ensures a recruiter, a client contact (CLIENT_TYPE member + user + phone binding + `clientContact` + person), a project and N demo candidates exist. Prints the ids to export. |
| `flow.sh` | `say recruiter\|client "message"`, `say client <client-id> "message"`, `say candidate\|any <phone> "message"` (sends, waits, and prints who the number belongs to and which agent answered; the recruiter and client forms fail if another agent answers), `doc <phone> <filename> [caption]`, `transcript <phone> [n]`, `status`, `wait <phone> <sinceIso> [timeout]`. |
| `run-flow.sh` | Walks the whole lifecycle in order, one step at a time, answering the agent's numbered questions with `1` when it asks. |

## Quick start

```bash
source scripts/lab/lib.sh
bash scripts/lab/seed.sh
# export the ids it prints
export LAB_PROJECT_ID=... LAB_CLIENT_CONTACT_ID=...

# talk as the recruiter (waits for the reply)
bash scripts/lab/flow.sh say recruiter "The client shared the JD for Senior Backend Engineer. Please start sourcing for this project."

# talk as the client
bash scripts/lab/flow.sh say client "We need a Senior Backend Engineer in Bengaluru, hybrid, 35-45 LPA."

# talk as a specific client contact, or from any number
bash scripts/lab/flow.sh say client <client-id> "Can you check the status of the job ops head?"
bash scripts/lab/flow.sh say any +919800000101 "Can you check the status of the job ops head?"

# talk as a candidate
bash scripts/lab/flow.sh say candidate +919900000201 "I am interested. My notice period is 30 days."

# send a signed offer letter back as a candidate
bash scripts/lab/flow.sh doc +919900000201 "Aarav Mehta - Signed Offer Letter.pdf" "Signed. I accept 43 LPA, joining 20 Jan 2027."

# see where the project and candidates stand
bash scripts/lab/flow.sh status
```

## The flow, step by step

Each step is one message to the recruiter (or the client/candidate) and a wait
for the reply. The agent asks with `ask_question` before outbound steps; answer
`1` (or the option you want) when it does.

1. **Requirement** — client lane: the client shares the mandate; the client
   lane asks for the JD and says it will get back after sharing with the
   recruiter. The recruiter is notified.
2. **JD** — client sends the JD (document); the client lane attaches it to the
   project (`attach_jd_to_project`).
3. **Sourcing** — recruiter: "The client shared the JD for <role>. Please start
   sourcing for this project." (In the lab, add candidates with `seed.sh`
   instead of calling the real sourcing subagent.)
4. **Candidate chats** — recruiter: "I have added N sourced candidates to the
   <role> project. Please start the candidate chat stage for all of them."
   Answer `1`. The lane shares the JD, screens, and records answers.
5. **Shortlist** — recruiter: "Shortlist 10 of the screening-complete
   candidates and share them with the client <name>, with a shortlist
   document." Answer `1`. `share_shortlist_to_client` marks `sharedAt` and
   asks the client for feedback.
6. **Client feedback** — client: "I like <names>; schedule next rounds."
   The client lane records decisions with `give_candidate_feedback`.
7. **Interviews** — recruiter: "Yes, start the interview scheduling chat for
   all 6." The lane offers the slots and books one per candidate.
8. **Interview reminders** — recruiter: "Please send <client> the interview
   reminders: one batch reminder now, one at the start of the interview day,
   and one before each interview." Share each candidate's CV with the client
   for the interview.
9. **Feedback** — client: "Feedback for each: <name> — <feedback>." The client
   lane records it; the recruiter relays only what the client allows.
10. **Next rounds** — client: "Move <names> to the next round with <panel
    member> on <date>." Add the panel member as a client contact and attach
    them to the project.
11. **Offer** — client: "Offer <name> at <salary>, joining <date>." Recruiter:
    "Both offers are verbally accepted: <name> at <salary> joining <date>.
    Please record the offer terms on both candidates, then prepare offer
    letters for both and share them with the candidates. Also share the offer
    terms with <client> for her records."
12. **Offer letters** — recruiter: "Please generate the offer letter PDFs for
    <names> using code_interpreter, then share each with the candidate via
    share_document. Also send both offer letters to <client> for her records."
    The agent generates the PDF, tags it to the candidate + project, and queues
    it for the candidate lane (`send_document`).
13. **Signed copy** — candidate sends the signed letter as a document
    (`flow.sh doc ...`). The lane records it; the recruiter records
    `acceptanceStatus: signed_offer_received` and the joining date.
14. **Joining reminders** — recruiter: "Both candidates have returned signed
    offer letters. Please answer any open question, record the signed offer and
    joining date for both candidates, and set up joining reminders." Answer `1`
    when it asks about rescheduling a joining-day task.
15. **Joined / closed** — recruiter: "Both candidates have joined <company>
    today — <names> have joined. Please mark the position as closed, update
    their joining records, and let <client> know the position is filled."
    The agent sets `joining.status = joined`, `projectStatus = FILLED`,
    pauses outreach, and tells the client.

## Gotchas

- **Time compression**: delayed jobs (wakes, debounce, `wait_for_duration`)
  fire within seconds in simulation, but stored timestamps stay real. A
  joining-day task due in January will not fire today; tell the recruiter the
  candidates joined instead of waiting for the date.
- **The candidate lane replies `#DONTRESPOND#`** to ordinary chatter after it
  said it would get back to the candidate. A recruiter instruction starting
  with `[Arxena]` always gets a reply (see `CANDIDATE_CHAT_GUARDRAILS`).
- **`code_interpreter` output files** are returned at the top level of the
  tool output (`files: [{ fileId, filename, mimeType }]`), not under `result`.
  `execute_tool` surfaces them so `share_document` can use the `fileId`.
- **Inbound documents** are recorded as `Document received: <filename>` plus
  the caption, so a signed offer is distinguishable from a CV.
- **A candidate's `status` has no `JOINED` option**: closure is tracked by
  `joining.status` and the project's `projectStatus`.
- **The interim-chat row** takes its `messageObj` from the newest row that
  actually holds chat history (a recorded email/calendar row has an object,
  not an array).
- **`ask_question` answers**: the agent's numbered questions are answered by
  sending the number as the recruiter (`flow.sh say recruiter "1"`).

## Skills and prompts

- `recruiting-lifecycle` — stage → tool → channel → wake-up cadence.
- `offer-letters` — generate an offer letter PDF with `code_interpreter` and
  share it with `share_document`.
- `candidate-documents` — tag, send and retrieve documents.
- `documents` — generate PDF/DOCX/XLSX with `code_interpreter`.
- `hiring-funnel` — funnel plan, shortlist, fitment movement, scheduled
  wake-ups.
- Candidate-lane playbook `lane-offer.md` — offer terms, offer letter, signed
  copy, joining date.
- Channel prompts: `whatsapp.md` (recruiter) and `whatsapp-client.md` (client).
