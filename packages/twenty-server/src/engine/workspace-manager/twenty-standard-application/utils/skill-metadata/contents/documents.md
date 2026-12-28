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
---
# Documents

Generate the requested file with `code_interpreter` and save it under `/home/user/output/` (only files there are downloadable). Use the available `pdf`, `docx`, or `xlsx` skill for format-specific requirements when needed.

Share with `share_document` using the returned `fileId`, or return it with `send_whatsapp_file`. Never invent missing document facts; ask for them. Load only skills listed as available.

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
