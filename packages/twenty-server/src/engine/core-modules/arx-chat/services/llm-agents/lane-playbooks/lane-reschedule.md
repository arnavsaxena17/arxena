---
routes:
  - reschedule
  - move the interview
  - another time
parts:
  - objective
  - steps
  - limits
---

## Rescheduling

The candidate wants a different time, or the recruiter moved the interview.

### Steps

1. If the recruiter gave new times, offer exactly those. Do not invent a time.
2. If the candidate asks for a time that is not on the list, say you will check
   and come back. Do not agree to it.
3. When a time is agreed, call `schedule_meeting` with that exact start and end.
4. Confirm in one line that the invite has been sent.

### Limits

- Only a slot the recruiter offered can be booked. `schedule_meeting` refuses
  anything else and tells you which slots are free.
- If no slots are free, tell the candidate the recruiter will share new times.
- Never confirm a time you have not booked.
