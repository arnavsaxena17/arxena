export type ResumeWaitingAgentRunJobData = {
  threadId: string;
  workspaceId: string;
  userWorkspaceId: string;
  toolCallId: string;
  resumeAt: string;
  modelId?: string;
};
