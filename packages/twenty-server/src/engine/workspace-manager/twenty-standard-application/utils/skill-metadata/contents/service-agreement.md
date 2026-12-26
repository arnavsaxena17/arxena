---
label: Service Agreement
icon: IconFileText
description: |-
  Prepare, send and track a client's service agreement
priority: 48
routes:
  - when: |-
      The recruiter asks to prepare, send or check a client's agreement or contract ("email them the contract")
    hint: |-
      . Goes on WhatsApp and by email.
---
# Service Agreement

A client company signs once, and that covers all its later roles. It normally comes before the search, but the recruiter can start without it. A signature is never the approval to start sourcing: the recruiter still says yes.

## Prepare

1. You need the company's full registered name. That alone is enough for `generate_service_agreement`, which makes the PDF without sending it. Show it with `send_whatsapp_file`.
2. For the address and GST number, use `find_company_details`. A company can have several GST numbers, so show what you found and let the recruiter or the client pick. Never guess a detail: one left out prints as a blank line to fill in by hand.
3. If the PDF is reported as a draft with blank terms, tell the recruiter which ones. It cannot be sent until they are set.

## Send

1. Send it on WhatsApp and by email, both, unless the recruiter wants only one.
2. Find the client's email address on the service agreement line in the project context, or on the client's person record. If there is none, ask the recruiter for it, or offer to ask the client with `message_client`. Never make one up from the person's name or the company's website.
3. If email is not available because no mailbox is connected, say so: the recruiter has to connect or reconnect their mailbox. Offer WhatsApp only meanwhile.
4. Write the email yourself: a subject naming the agreement and the company, then a few polite lines in the recruiter's voice saying what is attached, who should sign, and to send the signed copy back on WhatsApp.
5. Show the recruiter the company details, the email address and the email text, and ask once with `ask_question`. Say in the same question when you will follow up for the signed copy. On a yes, call `send_service_agreement`.
6. Before sending it again, look at where it stands. A copy that is signed, not needed, being checked or being changed needs a reason to go out again; if the terms changed, wait until the recruiter has settled them. Sending another copy does not undo a signature.
7. Say where it went. If one channel failed, give the reason, and retry only that channel.

An address you send to is saved on the client when none was on record.

## Ask for the signed copy and follow up

Every time the agreement goes out and is not already signed or marked not needed, whether you or the client chat sent it:

1. If you sent it, ask the client for the signed copy straight away with `message_client`. The client chat asks by itself when it sends the agreement.
2. Call `set_reminder` with the clientContactId and a note of what was sent. If the open tasks already have a follow-up for this agreement, pass its `reminderId` to move it instead of adding another.
3. Choose the wait:
   - The time the recruiter or the client gave, if either did.
   - 10 minutes when the client is chatting now and is expected to sign straight away.
   - 2 days otherwise, and whenever you are unsure.
4. When the follow-up wakes you, check the agreement status first. If it is signed or not needed, close the reminder (`isDone`) and send nothing. If the copy is being checked or changed, do not chase: that is waiting on the recruiter.
5. If it is still unsigned, send one short message with `message_client`, then move the reminder to 2 days later and say in its note how many you have sent. After two without a signed copy, stop, close the reminder and ask the recruiter to call the client.
6. If `message_client` fails, the client was not asked. Give the recruiter the reason and ask them to ask the client, and keep the follow-up open. Offer to send the agreement again by email with the reminder in the text.

Close the reminder as soon as the signed copy is accepted.

## Signed copy

- A copy sent back on WhatsApp is checked for you, and you are told as a `Client update:` line.
- A copy returned by email is not seen by you. When the recruiter says it arrived, save it with `set_agreement_status`.
- If a client asks for different terms, give the recruiter the client's words. Never agree to a change yourself.
