---
label: Documents
icon: IconFile
description: |-
  Generate or share a PDF, DOCX, spreadsheet, candidate document, or offer letter
priority: 48
routes:
  - when: |-
      The recruiter asks to generate or share a document, candidate file, or offer letter
    hint: |-
      . Generate with code_interpreter, save to /home/user/output/, then share_document.
  - when: |-
      The recruiter asks for a shortlist document, candidate profiles or a presentation for the client, or for the shortlist and CVs as an email draft
    hint: |-
      . generate_shortlist makes the PDF; draft_email saves it with the CVs as a draft.
---
# Documents

Generate the requested file with `code_interpreter` and save it under `/home/user/output/` (only files there are downloadable). Use the available `pdf`, `docx`, or `xlsx` skill for format-specific requirements when needed.

Share with `share_document` using the returned `fileId`, or return it with `send_whatsapp_file`. Never invent missing document facts; ask for them. Load only skills listed as available.

## Candidate shortlist

`generate_shortlist` makes the client's PDF in the house design. Always use it for a shortlist, never `code_interpreter`, so every shortlist looks the same.

1. **Pick the people.** Use the ones the recruiter named or selected. For a score, call `read_project_people` with `filter: { fitmentScore: { gte: 90 } }`, `sort: { field: "fitmentScore", order: "desc" }` and `limit: 50`. "A score of 90" means 90 or more. Leave out anyone closed. A client usually gets three to five people: when many more match, show the recruiter the names and ask which to present. One document holds up to 20.
2. **Read before you write.** For each person, find the newest CV with `list_documents` and read it with `read_attachment_text`. Add what they said in chat and their screening answers.
3. **Write the content.** Take `criteria` from the project brief. Judge each person on each one, with the fact that shows it. Put real doubts in `openQuestions`. Leave out any fact you do not have: it prints as "To be confirmed". Never put in scores, phone numbers, email addresses, or anything the recruiter said in private. If the client is confidential, leave out `client`.
4. **Show it** to the recruiter, and say who has no CV on file.

To save it as an email draft, call `draft_email`. In `files`, put the shortlist's `fileId` first, then each person's CV: `id` is `file[].fileId` from `list_documents`. Address it to the client contact. If you have no address for them, use the recruiter's own and say so. The draft is for the recruiter to check and send: do not send it yourself. Tell them which mailbox it is in, who is in it and whose CV is missing.

## Offer letters

1. Collect candidate name, role, company, fixed and variable salary, joining date, location, reporting line, and notice period from the brief and recruiter. Ask for missing terms; never invent them.
2. Generate one PDF per candidate with `code_interpreter` and ReportLab. Save it to `/home/user/output/offer-letter-<candidate-name>.pdf`.
3. Before sending, ask the recruiter to approve the letter and repeat its terms. Then share via `share_document` with the file `fileId`, `candidateId`, `projectId`, `sendTo` (`candidate` or `client`), and caption. On retry, check `list_documents` before generating another copy.
4. Keep the record with `record_candidate_stage`. It replaces what was saved for that stage, so send the earlier values again with the new ones:
   - Letter sent: `stage: "offer"` with `offerLetter` (the file name), the terms and `joiningDate`.
   - Signed copy back: the same, plus `signedReceivedAt`. This is acceptance, **not** joining.
   - Joining date agreed or moved: `stage: "joining"` with `joiningDate` and `joined: false`.
   - Started work, confirmed on or after the day: `stage: "joining"` with `joiningDate`, `joinedAt` and `joined: true`.
5. Do not close the role on a signature. `recruiting-lifecycle` covers the weeks until they join and when to close.

The main agent never messages candidates or clients directly. A signed offer is offer acceptance, not a CV.
