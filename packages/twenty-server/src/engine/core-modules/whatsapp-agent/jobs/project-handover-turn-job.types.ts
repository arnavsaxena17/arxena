// The desk thread handed a conversation to a project thread. This job runs the
// first turn there, seeded with the desk agent's handover, so the project
// thread picks up the requirement instead of starting blank.
export type ProjectHandoverTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  handover: string;
  simulation?: boolean;
  phone?: string | null;
};
