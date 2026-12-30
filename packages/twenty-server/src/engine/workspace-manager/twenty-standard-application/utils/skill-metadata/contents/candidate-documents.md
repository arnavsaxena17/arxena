---
label: Candidate Documents
icon: IconPaperclip
description: |-
  Tag a CV, offer letter, salary slip or joining letter to a candidate, project or client contact, send it through the lane, and retrieve what was tagged before
priority: 47
routes:
  - when: |-
      The recruiter asks to send, tag, store or find a document for a candidate or client ("send the CV", "tag the salary slip", "what documents do we have for him")
    hint: |-
      . Use share_document to tag and send, list_documents to retrieve.
---
# Candidate Documents

Every document the recruiter agent handles is an attachment row tagged to a candidate, project and/or client contact. Sending is always delegated to the lane that owns the conversation.

## Flow

1. **Check what is already tagged** with `list_documents` (`candidateId`, `projectId` or `clientContactId`). Do not re-tag or re-send a document that is already there.
   To read a saved CV, call `read_attachment_text` with the document's `file[].fileId` and filename. The tool can read PDF, Word, plain text and Markdown files.
   If you need a filtered CRM attachment lookup with `find_many_attachments`, use `orderBy: [{"createdAt": "DescNullsLast"}]` for newest first. Sort directions are case-sensitive. If the tool says a scalar field requires a direction value, replace `desc` or `asc` with the matching enum and retry with the same filters. Use `AscNullsLast` for oldest first.
2. **Save a downloaded CV** with `save_candidate_cv`. Always save the phone and email from the same profile on the Person too, with `update_one_person`. **Tag and send** anything else with `share_document`:
   - `fileId` — the AgentChat file id from the `[Attached file: ... fileId=...]` line, or the file you generated with `code_interpreter`.
   - `name` — e.g. `"CV"`, `"Offer Letter"`, `"Salary Slip"`, `"Joining Letter"`.
   - `fileCategory` — `TEXT_DOCUMENT` for PDFs/DOCX, `IMAGE` for photos.
   - target — `candidateId`, `projectId`, `clientContactId` (at least one).
   - `sendTo` — `"candidate"` queues it for the candidate lane, `"client"` sends it through the client lane, `"none"` only tags it.
   - `caption` — one short line the candidate or client sees with the file.
3. **Record the stage** when the document is an offer or joining letter: `record_candidate_stage` with `stage: "offer"` or `"joining"`.

## Rules

- The recruiter agent never messages a candidate or client directly. `sendTo: "candidate"` and `"client"` go through the lane.
- A signed offer letter the candidate returns is offer acceptance, not a CV.
- A document you cannot read is not a document you can describe. Ask the recruiter to paste the text.
