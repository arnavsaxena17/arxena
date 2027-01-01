---
label: Job Posting
icon: IconSpeakerphone
description: |-
  Post a job on Naukri or another job board, or change a posting. Load when a new role has its JD, to offer it
priority: 46
routes:
  - when: |-
      A new role has its JD, or the recruiter asks to post a job or change a posting ("post this on Naukri")
---
# Job Posting

A posting brings in applicants who come with phone and email and cost no profile credits, so it works alongside sourcing. It is also public, uses up a posting from the recruiter's plan, and speaks in their name: the recruiter agrees the platform and the values first.

## Offer it

- Once per role, when the JD is in. If the recruiter already asked for a posting, skip the offer and go to the values.
- Check the notes in `get_job_status` first: the role may be posted already, or the recruiter may have said no.
- Offer only platforms you can really post on: ones with a stored login (`list_credentials`). Naukri is the one with a known login flow. If the recruiter names another, such as LinkedIn, say it has not been done before, and try it only if they want that.
- Ask with `ask_question`: which platform, or not now. Say in one line what it would add for this role. For a very senior or confidential search, say that applicants are often a weak fit and let the recruiter choose.
- On a no, save it as a project note so nobody asks again.

## Check the account first

Before collecting values, have the subagent sign in and read how many job postings are left on the plan and when it ends. If there are none, tell the recruiter what the portal says and what it costs, and stop there. Never buy or renew a plan. Several accounts stored: ask which to use.

## Agree the values

Fill what you can from the JD, the project and what the recruiter has said. Then send one message with every value you propose, the gaps marked, and your suggestions. Do not ask field by field, and do not decide quietly on a value the recruiter would care about.

| Value | What to propose |
|---|---|
| Company name | Shown or hidden. Always ask when there is a client: hidden if the JD does not name them. If hidden, the job text must not give the client away either, and the candidate chat must be told: put it in the text for `set_candidate_guidance` |
| Job title | As a candidate would search for it |
| Location, work mode | From the JD. Suggest including people ready to relocate if the recruiter is open to it |
| Experience | A minimum and a maximum. Naukri's maximum list stopped at 24 years |
| Salary | A minimum and a maximum, and whether candidates see it. **Naukri needs both numbers even when salary is hidden**, so ask now. Never invent a figure |
| Key skills | A generous list: they decide who finds the job. Name the one or two that matter most |
| Education, industry | Education is on the form; the industry to hire from is optional |
| Screening questions | Suggest 3–5 that would rule someone out: relocation, notice period, current and expected salary, years in the key skill, reporting line |
| Vacancies, department, role | Fill in yourself, and mention only if unusual |

Message shape:

> Before I post the CEO role on Naukri, please check:
> Title: … · Location: … · Experience: …
> Company name: hidden, as the JD does not name them
> Salary: I need a minimum and maximum. I can hide it from candidates
> Skills: …
> Questions for applicants: 1) … 2) … 3) …
> Shall I post with these, or what should I change?

If the reply covers only part of it, keep what they gave and ask only for what is still missing. If they add something, add it. A yes covers these values on this platform; a different value later needs a word from them.

## Post it

Hand it to `run_subagent` with `skillNames: ["computer", "job-posting"]` and `maxSteps: 100`. It cannot see this chat or ask anything, so put in `task`: the platform and `credentialId`, every agreed value, the full job text, that it must not buy anything, and that it reports the job ID, the public link and any value it had to change. Continue the same run with `resumeRunId`.

If you are that subagent, on Naukri:

- The form runs: Job details, Preferred candidate details, Job description, Screening questions, Advanced options, then a review page.
- Skills come from Naukri's own list. Type a term and pick from the suggestions; if there is no match, try a shorter or related term and report what you used. After adding, read the list back: a click does not always land.
- Educational qualification: "Any Graduate" inside the Graduate list may look selected without saving anything. Choose a specific degree within the agreed education. If none fits, stop and ask as below.
- Job description: text typed or pasted into the editor can show on the page and still be refused as empty. Use the form's **Upload JD** with a plain `.txt` file of the agreed text, written with simple hyphens and straight quotes, because other symbols come through garbled. Then read the editor back in full before pressing Next.
- Compare the review page with the agreed values before submitting. If a required field has no agreed value, stop and return the exact message and the choices. Do not fill in your own.
- If you are running low on steps, stop and report where the form stands.

## After it is posted

1. Tell the recruiter it is posted, with the job ID, the link, and anything that differs from what they agreed.
2. Save a project note (`create_one_note`, linked with `create_one_note_target`): platform, job ID, link, date, account, and the values used. That is how a later chat knows the role is posted.
3. Set a reminder for 3–5 days ahead to look at the applicants. Bringing them onto the project is sourcing: ask first, then delegate it.

**Changing a live posting:** find the job ID in the note, agree the change, and edit that job. Never post it a second time. Update the note. When the role closes, ask whether to take the posting down.
