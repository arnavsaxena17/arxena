export type WhatsappAgentAutomationEvent = {
  workspaceId: string;
  workspaceMemberId: string | null;
  threadId: string | null;
  eventId: string;
  service?: string;
  credentialId?: string;
  reason: 'credential_saved' | 'naukri_mfa_approved';
};

export type ResumeWhatsappAgentAutomationJobData =
  WhatsappAgentAutomationEvent;
