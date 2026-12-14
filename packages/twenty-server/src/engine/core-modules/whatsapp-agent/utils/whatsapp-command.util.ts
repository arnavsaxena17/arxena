export type WhatsappCommand = { name: 'reset' };

// Commands are answered before any model call, so they must be the whole
// message: "how do I /reset" is a question for the agent, not a command.
const RESET_COMMANDS = new Set(['/reset']);

export const parseWhatsappCommand = (text: string): WhatsappCommand | null => {
  const normalized = text.trim().toLowerCase();

  return RESET_COMMANDS.has(normalized) ? { name: 'reset' } : null;
};
