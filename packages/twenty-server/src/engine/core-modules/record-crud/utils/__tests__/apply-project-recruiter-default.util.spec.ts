import { FieldActorSource } from 'twenty-shared/types';

import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { applyProjectRecruiterDefault } from 'src/engine/core-modules/record-crud/utils/apply-project-recruiter-default.util';

const workspaceMemberId = 'ae249cff-1f47-47ce-b831-742c7e6f2412';

const userAuthContext = {
  type: 'user',
  workspace: { id: '91a39322-7e06-4547-89a0-dfd00c2dec21' },
  userWorkspaceId: 'user-workspace-id',
  user: { id: 'user-id' },
  workspaceMemberId,
  workspaceMember: { id: workspaceMemberId },
} as unknown as WorkspaceAuthContext;

const systemAuthContext = {
  type: 'system',
  workspace: { id: '91a39322-7e06-4547-89a0-dfd00c2dec21' },
} as unknown as WorkspaceAuthContext;

describe('applyProjectRecruiterDefault', () => {
  it('stamps the acting member when a project is created without a recruiter', () => {
    expect(
      applyProjectRecruiterDefault(
        'project',
        { name: 'Software Engineers' },
        userAuthContext,
      ),
    ).toEqual({ name: 'Software Engineers', recruiterId: workspaceMemberId });
  });

  it('keeps a recruiter the caller chose', () => {
    const chosenRecruiterId = '11111111-1111-1111-1111-111111111111';

    expect(
      applyProjectRecruiterDefault(
        'project',
        { name: 'Software Engineers', recruiterId: chosenRecruiterId },
        userAuthContext,
      ),
    ).toEqual({ name: 'Software Engineers', recruiterId: chosenRecruiterId });
  });

  it('leaves other objects untouched', () => {
    expect(
      applyProjectRecruiterDefault(
        'candidate',
        { name: 'Rohit' },
        userAuthContext,
      ),
    ).toEqual({ name: 'Rohit' });
  });

  it('does not stamp a member when the caller is not a user', () => {
    expect(
      applyProjectRecruiterDefault(
        'project',
        { name: 'Software Engineers' },
        systemAuthContext,
      ),
    ).toEqual({ name: 'Software Engineers' });
  });

  it('repairs an explicit null recruiter', () => {
    expect(
      applyProjectRecruiterDefault(
        'project',
        { name: 'Software Engineers', recruiterId: null },
        userAuthContext,
      ),
    ).toEqual({ name: 'Software Engineers', recruiterId: workspaceMemberId });
  });
});

describe('applyProjectRecruiterDefault actor source', () => {
  it('does not touch the createdBy actor', () => {
    const record = {
      name: 'Software Engineers',
      createdBy: { source: FieldActorSource.AGENT, name: 'Arnav Saxena' },
    };

    expect(
      applyProjectRecruiterDefault('project', record, userAuthContext),
    ).toEqual({ ...record, recruiterId: workspaceMemberId });
  });
});
