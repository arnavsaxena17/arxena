export type ResumeWaitingAgentRunJobData = {
  threadId: string;
  workspaceId: string;
  userWorkspaceId: string;
  toolCallId: string;
  resumeAt: string;
  modelId?: string;
  // The turn started on WhatsApp, so the resumed reply must be sent there too
  deliverToWhatsapp?: boolean;
  // Simulator mode: the lab is the transport, so the resumed reply is captured
  // and sent to the lab phone rather than a bound userWorkspace number.
  simulation?: boolean;
  phone?: string | null;
};
