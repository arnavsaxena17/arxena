---
label: Offer Letters
icon: IconFileText
description: |-
  Generate an offer letter PDF with reportlab, share it with the candidate or client, and record the offer terms and joining date on the candidate
priority: 46
routes:
  - when: |-
      The recruiter asks for an offer letter, joining letter, or offer PDF for a candidate ("prepare the offer letter", "generate the offer PDF", "send the offer letter")
    hint: |-
      . Generate with code_interpreter + reportlab, save to /home/user/output/, then share_document.
---
# Offer Letters

An offer letter is a PDF you generate with `code_interpreter`, then share through the lane. This skill is the whole recipe; do not load another document skill for it.

## Flow

1. **Collect the terms.** Candidate name, role, company, salary (fixed + variable), joining date, location, reporting to, notice period. Read them from the project brief and the recruiter's message. If a term is missing, `ask_question` for it — never invent a number.
2. **Generate the PDF** with `code_interpreter`:

```python
import subprocess, sys
try:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas
except ImportError:
    subprocess.check_call([sys.executable, "-m", "pip", "install", "reportlab"])
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

c = canvas.Canvas("/home/user/output/offer-letter-<candidate>.pdf", pagesize=A4)
c.drawString(72, 780, "Offer of Employment")
c.drawString(72, 750, "<candidate name>")
c.drawString(72, 730, "<role> at <company>")
c.drawString(72, 710, "Annual CTC: <salary>")
c.drawString(72, 690, "Joining date: <date>")
c.save()
```

3. **Save to `/home/user/output/`** — only files there are downloadable. Use a clear filename: `offer-letter-<candidate-name>.pdf`.
4. **Share it** with `share_document`: `fileId` from the generated file, `name: "Offer Letter"`, `candidateId`, `projectId`, `sendTo: "candidate"` (or `"client"` for the client's records), and a short `caption`.
5. **Record the terms** with `record_candidate_stage` (`stage: "offer"`, `data: { salary, joiningDate, ... }`). When the signed copy comes back, record it with `stage: "joining"` and `joined: true`.
6. **Close the position** once the candidate has joined: `update_one_project` with `projectStatus: "FILLED"` and `outreachStatus: "PAUSED"`, then tell the client through the client lane.

## Rules

- Never send an offer letter without the recruiter's approval (`ask_question` first, repeating the terms).
- One PDF per candidate. Do not regenerate on a retry — check `list_documents` first.
- A signed offer letter the candidate returns is offer acceptance, not a CV.
