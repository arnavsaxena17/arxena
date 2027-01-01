import { readFileSync } from 'fs';
import { join } from 'path';

// Neutral CRM copy (Ask AI + MCP): Outreach (not GTM Command); Your company
// (not Seller); Target titles (JSON key targetTitles); people / enrolled
// people; create_candidate = Person + enrollment record. Keep LinkedIn Sales
// Navigator / Recruiter as product names.
// Chat-only UI and MCP transport limits live in CHAT_UI / MCP_TRANSPORT.
// Prose lives in ./contents/*.md; the build copies that folder next to this
// file, so the same path works from src in tests and from dist at runtime.
const CONTENTS_DIRECTORY = join(__dirname, 'contents');

const loadPromptSection = (fileName: string): string =>
  readFileSync(join(CONTENTS_DIRECTORY, fileName), 'utf-8').trimEnd();

export const CHAT_SYSTEM_PROMPTS = {
  CORE: loadPromptSection('core.md'),
  CHAT_UI: loadPromptSection('chat-ui.md'),
  MCP_TRANSPORT: loadPromptSection('mcp-transport.md'),
  RESPONSE_FORMAT: loadPromptSection('response-format.md'),
  WHATSAPP_COMMON: loadPromptSection('whatsapp-common.md'),
  // Appended only for WhatsApp turns, so the in-app prompt stays unchanged
  WHATSAPP: loadPromptSection('whatsapp.md'),
  // Appended only for WhatsApp client-lane turns
  WHATSAPP_CLIENT: loadPromptSection('whatsapp-client.md'),
  // The whole prompt for WhatsApp numbers that have no login yet
  WHATSAPP_INTAKE: loadPromptSection('whatsapp-intake.md'),
  // Not a chat prompt: what is asked about a reply before it is sent
  REPLY_CHECK: loadPromptSection('reply-check.md'),
};
