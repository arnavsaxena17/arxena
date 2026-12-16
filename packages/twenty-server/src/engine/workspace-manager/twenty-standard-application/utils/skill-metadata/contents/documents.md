---
label: Documents
icon: IconFile
description: |-
  Generate a PDF, DOCX or spreadsheet with code_interpreter and save it to /home/user/output/ so it can be shared
priority: 48
routes:
  - when: |-
      The recruiter asks for a document, PDF, DOCX or spreadsheet to be generated ("make a PDF", "create a document", "export this as a file")
    hint: |-
      . Use code_interpreter, save to /home/user/output/, then share_document.
---
# Documents

Generate a file with `code_interpreter` and save it to `/home/user/output/` — only files there are downloadable.

## Formats

- **PDF** — `reportlab` (`pip install reportlab` if missing). See the `pdf` skill for the full recipe.
- **DOCX** — `python-docx` (`pip install python-docx` if missing). See the `docx` skill.
- **XLSX** — `openpyxl` or `pandas`. See the `xlsx` skill.

## Flow

1. Write the script and run it with `code_interpreter`.
2. Save the output to `/home/user/output/<clear-name>.<ext>`.
3. Share it with `share_document` (`fileId`, `name`, target, `sendTo`), or send it back to the recruiter with `send_whatsapp_file`.

## Rules

- Do not load a skill that is not in Available Skills. Use `pdf`, `docx`, `xlsx` or `code-interpreter`.
- Never invent content for a document. If a fact is missing, ask the recruiter.
