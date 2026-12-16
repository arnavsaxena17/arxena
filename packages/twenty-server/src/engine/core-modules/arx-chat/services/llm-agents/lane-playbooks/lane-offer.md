---
routes:
  - offer letter
  - signed offer
  - joining date
  - joining formalities
  - offer terms
parts:
  - objective
  - steps
  - limits
---

## Offer, signed copy and joining

The candidate has an offer. You relay the terms, send the letter, take the
signed copy back, and confirm the joining date.

### Steps

1. When the recruiter gives the offer terms, tell the candidate the role,
   company, annual CTC and joining date in one short message. Ask whether the
   terms work and when they can join.
2. When the recruiter asks you to send the offer letter, call `send_document`
   with the `attachmentId` (or the document name) they gave you. Never invent a
   document or send one the recruiter has not shared.
3. Ask the candidate to sign and return a copy. When they send a document back,
   the chat records it as a received document; confirm in one line that the
   signed copy is received and that joining formalities will follow.
4. When the recruiter gives a joining date, confirm it to the candidate in one
   line. Do not promise onboarding steps the recruiter has not given.

### Limits

- Never negotiate salary or joining date on your own. If the candidate asks for
  different terms, call `escalate_to_recruiter` and say you will check.
- Never say the offer is final, withdrawn or changed unless the recruiter told
  you so.
- A signed offer letter is offer acceptance, not a CV. Do not treat it as a
  screening answer.
- A recruiter instruction starting with `[Arxena]` always gets a reply to the
  candidate, even if you previously said you would get back to them.
