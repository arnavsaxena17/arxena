import { useCallback, useEffect, useState } from 'react';

import { currentWorkspaceMemberState } from '@/auth/states/currentWorkspaceMemberState';
import { tokenPairState } from '@/auth/states/tokenPairState';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';
import { type ObjectRecord } from '@/object-record/types/ObjectRecord';
import { fetchOutreachProjectCandidates } from '@/outreach-home/utils/fetch-outreach-project-candidates';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

export type LabProject = ObjectRecord & { id: string; name?: string | null };
export type LabRecruiter = ObjectRecord & {
  id: string;
  phoneNumber?: string | null;
  chatMessages?: { edges?: Array<{ node?: { id?: string; message?: string; name?: string; createdAt?: string; typeOfMessage?: string } | null } | null> } | null;
};
export type LabClientContact = ObjectRecord & {
  id: string;
  clientRole?: string | null;
  person?: { id?: string; name?: { firstName?: string; lastName?: string }; phones?: { primaryPhoneNumber?: string } } | null;
  company?: { id?: string; name?: string } | null;
  project?: { id?: string; name?: string } | null;
  primaryProjects?: { edges?: Array<{ node?: { id?: string; name?: string } | null } | null> } | null;
  chatMessages?: { edges?: Array<{ node?: { id?: string; message?: string; name?: string; createdAt?: string; typeOfMessage?: string } | null } | null> } | null;
};
export type LabCandidate = {
  id: string;
  name?: string;
  peopleId?: string | null;
  projectId?: string | null;
  people?: { id?: string; phones?: { primaryPhoneNumber?: string } | null } | null;
  chatMessages?: { edges?: Array<{ node?: { id?: string; message?: string | null; name?: string | null; createdAt?: string | null; typeOfMessage?: string | null } | null } | null> } | null;
};

export const useConversationLabRecords = (projectId: string | null) => {
  const tokenPair = useAtomStateValue(tokenPairState);
  const currentMember = useAtomStateValue(currentWorkspaceMemberState);
  const { records: recruiterRecords, refetch: refetchRecruiterRecord } = useFindManyRecords<LabRecruiter>({
    objectNameSingular: 'workspaceMember',
    filter: currentMember?.id ? { id: { eq: currentMember.id } } : undefined,
    skip: !currentMember?.id,
    limit: 1,
    recordGqlFields: {
      id: true,
      phoneNumber: true,
      chatMessages: { edges: { node: { id: true, message: true, name: true, createdAt: true, typeOfMessage: true } } },
    },
  });
  const { records: projects, loading: projectsLoading } = useFindManyRecords<LabProject>({
    objectNameSingular: 'project', limit: 100, orderBy: [{ updatedAt: 'DescNullsFirst' }],
    recordGqlFields: { id: true, name: true },
  });
  const { records: clientContacts, loading: clientsLoading, refetch: refetchClientContacts } = useFindManyRecords<LabClientContact>({
    objectNameSingular: 'clientContact', limit: 100,
    recordGqlFields: {
      id: true, clientRole: true,
      person: { id: true, name: true, phones: { primaryPhoneNumber: true } },
      company: { id: true, name: true }, project: { id: true, name: true },
      primaryProjects: { edges: { node: { id: true, name: true } } },
      chatMessages: { edges: { node: { id: true, message: true, name: true, createdAt: true, typeOfMessage: true } } },
    },
  });
  const [candidates, setCandidates] = useState<LabCandidate[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const accessToken = tokenPair?.accessOrWorkspaceAgnosticToken?.token ?? '';

  const refetchCandidates = useCallback(async () => {
    if (!projectId || !accessToken) { setCandidates([]); return []; }
    setCandidatesLoading(true);
    try {
      const records = await fetchOutreachProjectCandidates(projectId, accessToken);
      setCandidates(records);
      return records as LabCandidate[];
    } catch {
      setCandidates([]);
      return [];
    } finally { setCandidatesLoading(false); }
  }, [accessToken, projectId]);

  useEffect(() => { void refetchCandidates(); }, [refetchCandidates]);

  return { projects, projectsLoading, clientContacts, clientsLoading, candidates, candidatesLoading, currentMember, recruiterRecord: recruiterRecords[0], accessToken, refetchCandidates, refetchClientContacts, refetchRecruiterRecord };
};
