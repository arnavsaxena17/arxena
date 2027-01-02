import { type RecoverWhatsappSendResult } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';

// Null when the 24h window is open and the message can go out as written
export type SendTemplateIfWindowClosed = (input: {
  workspaceId: string;
  candidateId: string;
  text: string;
  apiToken: string;
}) => Promise<RecoverWhatsappSendResult | null>;

// MessagingControls is built with `new`, outside Nest DI, so it reaches
// WhatsappClosedWindowService through here
let registeredSender: SendTemplateIfWindowClosed | null = null;

export const registerClosedWindowSender = (
  sender: SendTemplateIfWindowClosed | null,
): void => {
  registeredSender = sender;
};

export const sendTemplateIfWindowClosed: SendTemplateIfWindowClosed = async (
  input,
) => (registeredSender ? registeredSender(input) : null);
