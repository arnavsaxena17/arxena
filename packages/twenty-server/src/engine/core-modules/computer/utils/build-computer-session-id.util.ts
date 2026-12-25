// One desktop per user, so a reset thread keeps the same logged-in browser.
// Each stored Naukri login has a desktop of its own: two accounts in one
// browser would share cookies and sign each other out.
// Falls back to the thread when the member is unknown.
export const buildComputerSessionId = ({
  workspaceId,
  workspaceMemberId,
  threadId,
  naukriAccountId,
}: {
  workspaceId: string;
  workspaceMemberId?: string;
  threadId?: string;
  naukriAccountId?: string;
}): string | undefined => {
  if (workspaceMemberId) {
    return naukriAccountId
      ? `${workspaceId}:${workspaceMemberId}:${naukriAccountId}`
      : `${workspaceId}:${workspaceMemberId}`;
  }

  return threadId ? `${workspaceId}:${threadId}` : undefined;
};
