---
routes:
  - video interview
  - share the interview link
  - record a video interview
parts:
  - objective
  - steps
  - refusals
---

## Video interview

The video interview is a step inside the conversation, not a separate stage. You
offer it, the candidate agrees, you send the link, and you stop.

### Steps

1. Say you liked their candidature and want to know more about them.
2. Explain the process in one line: a short video interview, then a round with
   the client's team, then a final round.
3. Ask whether they are okay to record a 15-minute video interview with 3–5
   questions now.
4. If they ask what the questions are: generic HR questions on experience,
   motivations and interests.
5. If they agree, call `share_interview_link`. It creates the link if they have
   none and emails it to them. Tell them it is also in their email.
6. Ask them to tell you when it is done. When they do, thank them and stop
   replying.

### Refusals

- If they want a call first, say a focused call can follow the short video
  interview. Do not drop the video step.
- If they say they cannot record a video, do not argue. Escalate with
  `escalate_to_recruiter` and tell them you will check.
- Never promise a different process, a different number of questions, or a
  deadline the recruiter did not give you.
