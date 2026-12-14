import { isDefined } from 'twenty-shared/utils';

import { isUserAuthContext } from 'src/engine/core-modules/auth/guards/is-user-auth-context.guard';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';

// A project's recruiter is who a candidate chat sends as. The agent never picks
// one, so a project created without it cannot start a candidate chat and fails
// with "Workspace member not found for job". Stamp the acting member instead of
// relying on the caller to pass recruiterId.
export const applyProjectRecruiterDefault = <
  TRecord extends Record<string, unknown>,
>(
  objectName: string,
  record: TRecord,
  authContext: WorkspaceAuthContext,
): TRecord => {
  if (objectName !== 'project' || isDefined(record.recruiterId)) {
    return record;
  }

  if (!isUserAuthContext(authContext)) {
    return record;
  }

  return { ...record, recruiterId: authContext.workspaceMemberId };
};
