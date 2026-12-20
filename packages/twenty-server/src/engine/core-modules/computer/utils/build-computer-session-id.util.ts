// One desktop per user, so a reset thread keeps the same logged-in browser.
// Falls back to the thread when the member is unknown.
export const buildComputerSessionId = ({
  workspaceId,
  workspaceMemberId,
  threadId,
}: {
  workspaceId: string;
  workspaceMemberId?: string;
  threadId?: string;
}): string | undefined =>
  workspaceMemberId
    ? `${workspaceId}:${workspaceMemberId}`
    : threadId
      ? `${workspaceId}:${threadId}`
      : undefined;
