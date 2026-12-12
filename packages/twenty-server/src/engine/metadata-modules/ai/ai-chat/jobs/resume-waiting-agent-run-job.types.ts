export type ResumeWaitingAgentRunJobData = {
  threadId: string;
  workspaceId: string;
  userWorkspaceId: string;
  toolCallId: string;
  resumeAt: string;
  modelId?: string;
  // The turn started on WhatsApp, so the resumed reply must be sent there too
  deliverToWhatsapp?: boolean;
};
