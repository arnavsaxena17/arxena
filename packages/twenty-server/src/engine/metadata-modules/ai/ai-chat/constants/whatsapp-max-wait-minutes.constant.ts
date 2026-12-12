// The WhatsApp handler holds a turn open for REPLY_TIMEOUT_MS (4 minutes) and
// then hands the reply to the resume job. A wait longer than this would push
// the reply past the point where the recruiter is still waiting, so the tool
// refuses it and points the model at a Task instead.
export const WHATSAPP_MAX_WAIT_MINUTES = 3;
