import { isNonEmptyString } from '@sniptt/guards';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  buildDefaultOutreachConfig,
  isBotChatOnly,
  resolveOutreachConfigExperimentConfigString,
  resolveOutreachConfigInMailFallbackEnabled,
  resolveOutreachConfigMaxPersonasPerCompany,
  resolveOutreachConfigSendTimezone,
  resolveOutreachConfigSendWindowDays,
  resolveOutreachConfigSendWindowEnd,
  resolveOutreachConfigSendWindowStart,
} from 'twenty-shared/arx';
import { ConnectedAccountProvider } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { currentWorkspaceMemberState } from '@/auth/states/currentWorkspaceMemberState';
import { currentWorkspaceState } from '@/auth/states/currentWorkspaceState';
import { tokenPairState } from '@/auth/states/tokenPairState';
import { useProjectRefetch } from '@/candidate-table/hooks/useProjectRefetch';
import {
  formatLastInboundMessage,
  resolveLastChatMessage,
  formatMessagesExchanged,
  resolveLastInboundChat,
} from '@/candidate-table/utils/formatMessagesExchanged';
import { readPersonContactDetails } from '@/candidate-table/utils/readPersonContactDetails';
import { useCreateOneRecord } from '@/object-record/hooks/useCreateOneRecord';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';
import { type ObjectRecord } from '@/object-record/types/ObjectRecord';
import {
  OUTREACH_PROJECT_ID_QUERY_PARAM,
  OUTREACH_WORKFLOW_SEQUENCER_NAME,
} from '@/outreach-home/constants/outreach-command.constants';
import { normalizeOutreachStage } from '@/outreach-home/constants/outreach-stages';
import {
  type OutreachAiColumnRunProgress,
  type OutreachTableView,
} from '@/outreach-home/constants/outreach-cache-realtime.constants';
import { useOutreachCacheSocket } from '@/outreach-home/hooks/useOutreachCacheSocket';
import { useOutreachProjectJourneySummary } from '@/outreach-home/hooks/useOutreachProjectJourneySummary';
import { applyOutreachPeopleDelta } from '@/outreach-home/utils/apply-outreach-people-delta.util';
import { mergeEphemeralAndCrmPeople } from '@/outreach-home/utils/merge-ephemeral-and-crm-people.util';
import {
  type OutreachCompanyRow,
  type OutreachMainTab,
  type OutreachPersonRow,
  type OutreachProjectOption,
  type OutreachProjectRecord as OutreachProjectRecordFields,
  type OutreachProjectSettings,
  type OutreachSendMode,
  type OutreachStatus,
  type OutreachWorkspaceCompany,
} from '@/outreach-home/types/outreach-home.types';
import {
  fetchOutreachProjectCandidates,
  formatReplyAfterTouch,
  resolveCandidateLastInboundAt,
  resolveCandidateLastOutboundAt,
  resolveCandidateOutreachResumeAt,
  resolveCandidateStartOutreach,
  resolveCandidateStopOutreach,
  type OutreachProjectCandidateRecord,
} from '@/outreach-home/utils/fetch-outreach-project-candidates';
import { fetchOutreachTableView } from '@/outreach-home/utils/outreach-table-view';
import { readRawJsonCell } from '@/outreach-home/utils/outreach-table-layout.util';
import {
  fetchOutreachCompaniesCache,
  fetchOutreachProjectCompanies,
  persistOutreachCompaniesCache,
  syncOutreachPeopleFound,
} from '@/outreach-home/utils/outreach-companies-cache';
import { resolveEffectiveIcp } from '@/outreach-home/utils/outreach-effective-icp.util';
import {
  fetchOutreachPeopleCache,
  persistOutreachPeopleCache,
} from '@/outreach-home/utils/outreach-people-cache';
import {
  resolveOutreachJourneyTimelineStageId,
  resolveOutreachNextRetryAt,
  resolveOutreachNextStepLabel,
} from '@/outreach-home/utils/resolveOutreachJourneyLabels';
import { useMyConnectedAccounts } from '@/settings/accounts/hooks/useMyConnectedAccounts';
import { useLoadCurrentUser } from '@/users/hooks/useLoadCurrentUser';
import { useAtomState } from '@/ui/utilities/state/jotai/hooks/useAtomState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useUnipile } from '@/unipile/contexts/UnipileContext';

type OutreachProjectRecord = ObjectRecord &
  OutreachProjectRecordFields & {
    updatedAt?: string;
  };

type OutreachCandidateRecord = OutreachProjectCandidateRecord;

const normalizeOutreachStatus = (
  value: string | null | undefined,
): OutreachStatus => (value?.toUpperCase() === 'PAUSED' ? 'PAUSED' : 'LIVE');

const normalizeExperimentVariant = (
  value: string | null | undefined,
): 'A' | 'B' | null => {
  if (value === 'A' || value === 'B') {
    return value;
  }

  return null;
};

const OUTREACH_SOFT_DELETE_UNDO_MS = 5 * 60 * 1000;

type SoftDeletedBatch<TRow> = {
  rows: TRow[];
  expiresAt: number;
};

const dedupeCompaniesById = (
  companies: OutreachCompanyRow[],
): OutreachCompanyRow[] => {
  const seen = new Set<string>();
  const result: OutreachCompanyRow[] = [];

  for (const company of companies) {
    if (seen.has(company.id)) {
      continue;
    }

    seen.add(company.id);
    result.push(company);
  }

  return result;
};

const dedupePeopleById = (people: OutreachPersonRow[]): OutreachPersonRow[] => {
  const seen = new Set<string>();
  const result: OutreachPersonRow[] = [];

  for (const person of people) {
    if (seen.has(person.id)) {
      continue;
    }

    seen.add(person.id);
    result.push(person);
  }

  return result;
};

// Cached rows and rows pushed over the socket must look the same, or a written
// row would render differently from a fetched one
// Sourced rows keep location (and sometimes the employer) only in otherFields,
// under whichever name the source used; the fixed columns read the row itself
const normalizeCachedOutreachPerson = (
  person: OutreachPersonRow,
): OutreachPersonRow => ({
  ...person,
  stage: normalizeOutreachStage(person.stage),
  warmPath: person.warmPath || '—',
  email: person.email || '',
  companyId: person.companyId || '',
  companyName:
    person.companyName || readRawJsonCell(person, 'otherFields.jobCompanyName'),
  locationName:
    person.locationName || readRawJsonCell(person, 'otherFields.locationName'),
  title: person.title || '',
  headline: person.headline || '',
  summary: person.summary || '',
  linkedinUrl: person.linkedinUrl || '',
  candidateId: undefined,
});

const outreachCompanySignature = (companies: OutreachCompanyRow[]): string =>
  companies
    .map(
      (company) =>
        `${company.id}:${company.name}:${company.status}:${company.icpFit}`,
    )
    .join('|');

const outreachPersonSignature = (people: OutreachPersonRow[]): string =>
  people
    .map(
      (person) =>
        `${person.id}:${person.stage}:${person.isInOutreachSequence ? '1' : '0'}:${person.candidateId ?? ''}:${person.name}:${person.title}:${person.companyName}:${person.locationName ?? ''}:${person.linkedinUrl}:${person.email}:${person.contactEmail ?? ''}:${person.contactPhone ?? ''}:${JSON.stringify(person.otherFields ?? null)}:${person.experimentVariant ?? ''}:${person.candConversationStatus ?? ''}:${person.workflowRunStatus ?? ''}:${person.messagesExchanged?.length ?? 0}:${person.chatNote ?? ''}:${person.outreachConversationStage ?? ''}:${person.needsApproval ? '1' : '0'}:${person.nextStepLabel ?? ''}:${person.nextRetryAt ?? ''}:${person.outreachResumeAt ?? ''}:${person.candidateFlags?.startOutreach ? '1' : '0'}:${person.candidateFlags?.stopOutreach ? '1' : '0'}:${person.createdAt ?? ''}:${person.updatedAt ?? ''}`,
    )
    .join('|');

const isOutreachMainTab = (value: string | null): value is OutreachMainTab =>
  value === 'companies' || value === 'people' || value === 'setup';

export const useOutreachLiveTab = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const projectIdFromQuery = searchParams.get(OUTREACH_PROJECT_ID_QUERY_PARAM);

  const currentWorkspace = useAtomStateValue(currentWorkspaceState);
  const { loadCurrentUser } = useLoadCurrentUser();
  const currentWorkspaceMember = useAtomStateValue(currentWorkspaceMemberState);
  const [tokenPair] = useAtomState(tokenPairState);
  const accessToken = tokenPair?.accessOrWorkspaceAgnosticToken?.token;
  // Same signal as Projects menu: accounts-list selector OR server member status.
  // Member-bound LinkedIn skips the workspace accounts list, so the selector alone is false.
  const { isLinkedinConnected: linkedinConnected, isWhatsappUnipileConnected } =
    useUnipile();
  const whatsappConnected = isWhatsappUnipileConnected;
  const { accounts: connectedAccounts } = useMyConnectedAccounts();
  const gmailConnected = connectedAccounts.some(
    (account) =>
      account.provider === ConnectedAccountProvider.GOOGLE ||
      account.provider === ConnectedAccountProvider.MICROSOFT ||
      account.provider === ConnectedAccountProvider.IMAP_SMTP_CALDAV,
  );

  // `?tab=setup` deep-links from the candidate drawer's Campaign settings link
  const tabFromQuery = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<OutreachMainTab>(() =>
    isOutreachMainTab(tabFromQuery) ? tabFromQuery : 'people',
  );

  useEffect(() => {
    if (isOutreachMainTab(tabFromQuery)) {
      setActiveTab(tabFromQuery);
    }
  }, [tabFromQuery]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(
    null,
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [ephemeralCompanies, setEphemeralCompanies] = useState<
    OutreachCompanyRow[]
  >([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [ephemeralPeople, setEphemeralPeople] = useState<OutreachPersonRow[]>(
    [],
  );
  const [peopleCacheLoading, setPeopleCacheLoading] = useState(false);
  const [projectCandidates, setProjectCandidates] = useState<
    OutreachCandidateRecord[]
  >([]);
  const [projectCandidatesLoading, setProjectCandidatesLoading] =
    useState(false);
  const [peopleCacheReady, setPeopleCacheReady] = useState(
    () => !isNonEmptyString(projectIdFromQuery),
  );
  const [isResolvingProject, setIsResolvingProject] = useState(false);
  const outreachProjectCreateInFlightRef = useRef(false);
  const createOutreachProjectRef = useRef<
    (() => Promise<string | null>) | null
  >(null);

  const { createOneRecord: createProject } = useCreateOneRecord({
    objectNameSingular: 'project',
  });
  const { createOneRecord: createWorkflow } = useCreateOneRecord({
    objectNameSingular: 'workflow',
  });
  const { triggerJobsRefetch } = useProjectRefetch();

  const { records: defaultOutreachWorkflows } = useFindManyRecords<
    ObjectRecord & { name?: string }
  >({
    objectNameSingular: 'workflow',
    filter: {
      name: {
        eq: OUTREACH_WORKFLOW_SEQUENCER_NAME,
      },
    },
    limit: 1,
    recordGqlFields: {
      id: true,
      name: true,
    },
  });

  const { records: workspaceMembers } = useFindManyRecords({
    objectNameSingular: 'workspaceMember',
    filter: currentWorkspaceMember?.id
      ? { id: { eq: currentWorkspaceMember.id } }
      : undefined,
    limit: 1,
    skip: !isDefined(currentWorkspaceMember?.id),
    recordGqlFields: {
      id: true,
      name: true,
    },
  });

  const workspaceMemberName = workspaceMembers[0]?.name as
    | { firstName?: string | null }
    | null
    | undefined;

  const outboundSenderFirstName =
    workspaceMemberName?.firstName?.trim() ||
    currentWorkspaceMember?.name?.firstName?.trim() ||
    null;

  const {
    records: allProjects,
    loading: projectsLoading,
    refetch: refetchProjects,
  } = useFindManyRecords<OutreachProjectRecord>({
    objectNameSingular: 'project',
    orderBy: [{ updatedAt: 'DescNullsFirst' }],
    limit: 50,
    recordGqlFields: {
      id: true,
      name: true,
      outreachWorkflowId: true,
      outreachStatus: true,
      outreachSendMode: true,
      outreachConfig: true,
      updatedAt: true,
    },
  });

  const refetchWorkspaceCompany = useCallback(async () => {
    await loadCurrentUser();
  }, [loadCurrentUser]);

  const outreachProjects = allProjects;

  // URL is source of truth for cache fetches. Do not gate on the projects list —
  // a mid-refetch empty list was clearing people/candidates and hiding the table.
  const activeProjectId = isNonEmptyString(projectIdFromQuery)
    ? projectIdFromQuery
    : null;

  const setActiveProjectId = useCallback(
    (projectId: string) => {
      const next = new URLSearchParams(searchParams);

      next.set(OUTREACH_PROJECT_ID_QUERY_PARAM, projectId);
      setSearchParams(next, { replace: true });
      setSelectedCompanyId(null);
      setSelectedPersonId(null);
    },
    [searchParams, setSearchParams],
  );

  const project = outreachProjects.find(
    (candidate) => candidate.id === activeProjectId,
  );

  const scopeKey = activeProjectId;

  const { summary: journeySummary, refetch: refetchJourneySummary } =
    useOutreachProjectJourneySummary(activeProjectId);

  // Ephemeral companies from Redis (per projectId) — not CRM membership.
  // Ask AI upserts push outreach-cache-updated on /general-socket; no interval poll.
  const companiesCacheRequestIdRef = useRef(0);

  const refreshCompaniesCache = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
        setEphemeralCompanies([]);

        return;
      }

      const requestId = ++companiesCacheRequestIdRef.current;
      const isSilent = options?.silent === true;

      if (!isSilent) {
        setCompaniesLoading(true);
      }

      try {
        const companies = await fetchOutreachCompaniesCache(
          activeProjectId,
          accessToken,
        );

        if (requestId !== companiesCacheRequestIdRef.current) {
          return;
        }

        setEphemeralCompanies((previous) =>
          outreachCompanySignature(previous) ===
          outreachCompanySignature(companies)
            ? previous
            : companies,
        );
      } finally {
        if (requestId === companiesCacheRequestIdRef.current) {
          setCompaniesLoading(false);
        }
      }
    },
    [accessToken, activeProjectId],
  );

  useEffect(() => {
    if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
      setEphemeralCompanies([]);

      return;
    }

    void refreshCompaniesCache();

    return () => {
      companiesCacheRequestIdRef.current += 1;
    };
  }, [accessToken, activeProjectId, refreshCompaniesCache]);

  useEffect(() => {
    if (isDefined(activeProjectId) && isDefined(accessToken)) {
      void syncOutreachPeopleFound(activeProjectId, accessToken);
    }
  }, [accessToken, activeProjectId]);

  // CRM companies tagged to the project (company.projectIds); display-only,
  // the ephemeral list above is the only one that is written back to Redis.
  const [crmCompanies, setCrmCompanies] = useState<OutreachCompanyRow[]>([]);

  const refreshCrmCompanies = useCallback(async () => {
    if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
      setCrmCompanies([]);

      return;
    }

    setCrmCompanies(
      await fetchOutreachProjectCompanies(activeProjectId, accessToken),
    );
  }, [activeProjectId, accessToken]);

  useEffect(() => {
    void refreshCrmCompanies();
  }, [refreshCrmCompanies]);

  const refreshCompaniesTab = useCallback(async () => {
    await Promise.all([refreshCompaniesCache(), refreshCrmCompanies()]);
  }, [refreshCompaniesCache, refreshCrmCompanies]);

  // Ephemeral people from Redis (per projectId) — not CRM Candidates until enroll.
  useLayoutEffect(() => {
    if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
      setPeopleCacheReady(true);

      return;
    }

    setPeopleCacheReady(false);
  }, [accessToken, activeProjectId]);

  const peopleCacheRequestIdRef = useRef(0);
  const projectCandidatesRequestIdRef = useRef(0);
  const loadedCandidatesProjectIdRef = useRef<string | null>(null);

  // Drop enrolled rows only when the project id actually changes.
  useEffect(() => {
    if (loadedCandidatesProjectIdRef.current === activeProjectId) {
      return;
    }

    loadedCandidatesProjectIdRef.current = activeProjectId ?? null;
    setProjectCandidates([]);
  }, [activeProjectId]);

  const refreshPeopleCache = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
        setEphemeralPeople([]);
        setPeopleCacheReady(true);

        return;
      }

      const requestId = ++peopleCacheRequestIdRef.current;
      const isSilent = options?.silent === true;

      if (!isSilent) {
        setPeopleCacheLoading(true);
      }

      try {
        const people = await fetchOutreachPeopleCache(
          activeProjectId,
          accessToken,
        );

        if (requestId !== peopleCacheRequestIdRef.current) {
          return;
        }

        const nextPeople = people.map(normalizeCachedOutreachPerson);

        setEphemeralPeople((previous) =>
          outreachPersonSignature(previous) ===
          outreachPersonSignature(nextPeople)
            ? previous
            : nextPeople,
        );
      } finally {
        if (requestId === peopleCacheRequestIdRef.current) {
          setPeopleCacheLoading(false);
          setPeopleCacheReady(true);
        }
      }
    },
    [accessToken, activeProjectId],
  );

  useEffect(() => {
    if (!isDefined(activeProjectId) || !isDefined(accessToken)) {
      setEphemeralPeople([]);
      setPeopleCacheReady(true);

      return;
    }

    void refreshPeopleCache();

    return () => {
      peopleCacheRequestIdRef.current += 1;
    };
  }, [accessToken, activeProjectId, refreshPeopleCache]);

  const handleCompaniesCacheSocketUpdate = useCallback(() => {
    void refreshCompaniesCache({ silent: true });
    void refreshCrmCompanies();
  }, [refreshCompaniesCache, refreshCrmCompanies]);

  const setCompanies = useCallback(
    async (companies: OutreachCompanyRow[]) => {
      const next = dedupeCompaniesById(companies);

      setEphemeralCompanies(next);

      if (isDefined(activeProjectId) && isDefined(accessToken)) {
        await persistOutreachCompaniesCache(activeProjectId, next, accessToken);
      }
    },
    [accessToken, activeProjectId],
  );

  const appendCompanies = useCallback(
    async (companiesToAdd: OutreachCompanyRow[]) => {
      const next = dedupeCompaniesById([
        ...ephemeralCompanies,
        ...companiesToAdd,
      ]);

      await setCompanies(next);
    },
    [ephemeralCompanies, setCompanies],
  );

  const setPeople = useCallback(
    async (people: OutreachPersonRow[]) => {
      setEphemeralPeople(people);

      if (isDefined(activeProjectId) && isDefined(accessToken)) {
        await persistOutreachPeopleCache(activeProjectId, people, accessToken);
      }
    },
    [accessToken, activeProjectId],
  );

  const appendPeople = useCallback(
    async (peopleToAdd: OutreachPersonRow[]) => {
      const next = dedupePeopleById([...ephemeralPeople, ...peopleToAdd]);

      await setPeople(next);
    },
    [ephemeralPeople, setPeople],
  );

  // Cell edits on rows that only live in the Redis cache (not CRM candidates yet)
  const updateEphemeralPerson = useCallback(
    async (
      personId: string,
      applyPatch: (person: OutreachPersonRow) => OutreachPersonRow,
    ) => {
      await setPeople(
        ephemeralPeople.map((person) =>
          person.id === personId ? applyPatch(person) : person,
        ),
      );
    },
    [ephemeralPeople, setPeople],
  );

  // Soft delete: rows leave the Redis list right away but stay in memory for
  // OUTREACH_SOFT_DELETE_UNDO_MS so Undo can put them back. CRM-backed rows are
  // not part of the ephemeral list and are never touched here.
  const [deletedCompanyBatches, setDeletedCompanyBatches] = useState<
    SoftDeletedBatch<OutreachCompanyRow>[]
  >([]);
  const [deletedPersonBatches, setDeletedPersonBatches] = useState<
    SoftDeletedBatch<OutreachPersonRow>[]
  >([]);

  useEffect(() => {
    setDeletedCompanyBatches([]);
    setDeletedPersonBatches([]);
  }, [activeProjectId]);

  useEffect(() => {
    const nextExpiry = [...deletedCompanyBatches, ...deletedPersonBatches]
      .map((batch) => batch.expiresAt)
      .sort((left, right) => left - right)[0];

    if (!isDefined(nextExpiry)) {
      return;
    }

    const timeout = window.setTimeout(
      () => {
        const now = Date.now();

        setDeletedCompanyBatches((batches) =>
          batches.filter((batch) => batch.expiresAt > now),
        );
        setDeletedPersonBatches((batches) =>
          batches.filter((batch) => batch.expiresAt > now),
        );
      },
      Math.max(nextExpiry - Date.now(), 0) + 50,
    );

    return () => window.clearTimeout(timeout);
  }, [deletedCompanyBatches, deletedPersonBatches]);

  const softDeleteCompanies = useCallback(
    async (companyIds: string[]): Promise<number> => {
      const idsToDelete = new Set(companyIds);
      const removed = ephemeralCompanies.filter((company) =>
        idsToDelete.has(company.id),
      );

      if (removed.length === 0) {
        return 0;
      }

      await setCompanies(
        ephemeralCompanies.filter((company) => !idsToDelete.has(company.id)),
      );
      setDeletedCompanyBatches((batches) => [
        ...batches,
        { rows: removed, expiresAt: Date.now() + OUTREACH_SOFT_DELETE_UNDO_MS },
      ]);

      return removed.length;
    },
    [ephemeralCompanies, setCompanies],
  );

  const undoSoftDeleteCompanies = useCallback(async (): Promise<number> => {
    const lastBatch = deletedCompanyBatches[deletedCompanyBatches.length - 1];

    if (!isDefined(lastBatch) || lastBatch.expiresAt <= Date.now()) {
      setDeletedCompanyBatches([]);

      return 0;
    }

    setDeletedCompanyBatches((batches) => batches.slice(0, -1));
    await appendCompanies(lastBatch.rows);

    return lastBatch.rows.length;
  }, [appendCompanies, deletedCompanyBatches]);

  const softDeletePeople = useCallback(
    async (personIds: string[]): Promise<number> => {
      const idsToDelete = new Set(personIds);
      const removed = ephemeralPeople.filter((person) =>
        idsToDelete.has(person.id),
      );

      if (removed.length === 0) {
        return 0;
      }

      await setPeople(
        ephemeralPeople.filter((person) => !idsToDelete.has(person.id)),
      );
      setDeletedPersonBatches((batches) => [
        ...batches,
        { rows: removed, expiresAt: Date.now() + OUTREACH_SOFT_DELETE_UNDO_MS },
      ]);

      return removed.length;
    },
    [ephemeralPeople, setPeople],
  );

  const undoSoftDeletePeople = useCallback(async (): Promise<number> => {
    const lastBatch = deletedPersonBatches[deletedPersonBatches.length - 1];

    if (!isDefined(lastBatch) || lastBatch.expiresAt <= Date.now()) {
      setDeletedPersonBatches([]);

      return 0;
    }

    setDeletedPersonBatches((batches) => batches.slice(0, -1));
    await appendPeople(lastBatch.rows);

    return lastBatch.rows.length;
  }, [appendPeople, deletedPersonBatches]);

  const undoableDeletedCompanyCount = deletedCompanyBatches.reduce(
    (total, batch) => total + batch.rows.length,
    0,
  );
  const undoableDeletedPersonCount = deletedPersonBatches.reduce(
    (total, batch) => total + batch.rows.length,
    0,
  );

  // Paginated REST fetch — same source as candidate table (no 100-record cap).
  const refreshProjectCandidates = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isDefined(scopeKey) || !isDefined(accessToken)) {
        return;
      }

      const requestId = ++projectCandidatesRequestIdRef.current;
      const isSilent = options?.silent === true;

      if (!isSilent) {
        setProjectCandidatesLoading(true);
      }

      try {
        const candidates = await fetchOutreachProjectCandidates(
          scopeKey,
          accessToken,
        );

        if (requestId !== projectCandidatesRequestIdRef.current) {
          return;
        }

        setProjectCandidates(candidates);
      } catch {
        // Keep last good enrolled rows — a blip must not empty Stage/Next.
      } finally {
        if (requestId === projectCandidatesRequestIdRef.current) {
          setProjectCandidatesLoading(false);
        }
      }
    },
    [accessToken, scopeKey],
  );

  useEffect(() => {
    void refreshProjectCandidates();

    return () => {
      projectCandidatesRequestIdRef.current += 1;
    };
  }, [refreshProjectCandidates]);

  // Stage/Next come from CRM candidates + journey-summary (not Redis people
  // cache). Refresh both silently so the People table tracks workflow progress.
  const refreshEnrolledProgress = useCallback(
    async (options?: { silent?: boolean }) => {
      await Promise.all([
        refreshProjectCandidates(options),
        refetchJourneySummary(options),
      ]);
    },
    [refreshProjectCandidates, refetchJourneySummary],
  );

  const refreshPeopleTab = useCallback(async () => {
    await Promise.all([
      refreshPeopleCache(),
      refreshProjectCandidates(),
      refetchJourneySummary(),
    ]);
  }, [refreshPeopleCache, refreshProjectCandidates, refetchJourneySummary]);

  const handlePeopleCacheSocketUpdate = useCallback(() => {
    void refreshPeopleCache({ silent: true });
  }, [refreshPeopleCache]);

  // The write named its rows, so upsert them instead of re-reading the list.
  // Local only: the server already wrote this, and writing it back from here
  // would race the next company's write
  const handlePeopleRowsAppended = useCallback((rows: OutreachPersonRow[]) => {
    const delta = rows.map(normalizeCachedOutreachPerson);

    setEphemeralPeople((previous) => applyOutreachPeopleDelta(previous, delta));
  }, []);

  // A dropped connection lost whatever was emitted meanwhile
  const handlePeopleResync = useCallback(() => {
    void refreshPeopleCache({ silent: true });
  }, [refreshPeopleCache]);

  const handleJourneySocketUpdate = useCallback(() => {
    void refreshEnrolledProgress({ silent: true });
    void refreshCrmCompanies();
  }, [refreshEnrolledProgress, refreshCrmCompanies]);

  const [aiColumnRun, setAiColumnRun] =
    useState<OutreachAiColumnRunProgress | null>(null);

  // Values land chunk by chunk (the server also sends a journey update per
  // chunk); when the run ends, do a full refresh and fade the bar out.
  const handleAiColumnProgress = useCallback(
    (run: OutreachAiColumnRunProgress) => {
      setAiColumnRun(run);

      if (run.status === 'queued' || run.status === 'running') {
        return;
      }

      void refreshPeopleTab();
      void refreshCrmCompanies();
      window.setTimeout(() => {
        setAiColumnRun((current) =>
          current?.runId === run.runId ? null : current,
        );
      }, 10000);
    },
    [refreshPeopleTab, refreshCrmCompanies],
  );

  const [aiTableViews, setAiTableViews] = useState<{
    people: OutreachTableView | null;
    companies: OutreachTableView | null;
  }>({ people: null, companies: null });

  // The filters and sort the agent applied are kept for the project: load them
  // when the project opens, and take live updates from the socket.
  useEffect(() => {
    setAiTableViews({ people: null, companies: null });

    if (!isNonEmptyString(activeProjectId) || !isNonEmptyString(accessToken)) {
      return;
    }

    let isCancelled = false;

    void Promise.all([
      fetchOutreachTableView(activeProjectId, 'people', accessToken),
      fetchOutreachTableView(activeProjectId, 'companies', accessToken),
    ]).then(([people, companies]) => {
      if (!isCancelled) {
        setAiTableViews({ people, companies });
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [activeProjectId, accessToken]);

  const handleTableViewUpdated = useCallback((view: OutreachTableView) => {
    setAiTableViews((previous) => ({ ...previous, [view.tab]: view }));
  }, []);

  useOutreachCacheSocket({
    projectId: activeProjectId,
    onPeopleUpdated: handlePeopleCacheSocketUpdate,
    onPeopleRowsAppended: handlePeopleRowsAppended,
    onResync: handlePeopleResync,
    onCompaniesUpdated: handleCompaniesCacheSocketUpdate,
    onJourneyUpdated: handleJourneySocketUpdate,
    onAiColumnProgress: handleAiColumnProgress,
    onTableViewUpdated: handleTableViewUpdated,
  });

  const createOutreachProject = useCallback(async () => {
    let outreachWorkflowId = defaultOutreachWorkflows[0]?.id ?? null;

    if (!isDefined(outreachWorkflowId)) {
      const createdWorkflow = await createWorkflow({
        name: OUTREACH_WORKFLOW_SEQUENCER_NAME,
      });

      outreachWorkflowId = createdWorkflow?.id ?? null;
    }

    const created = await createProject({
      name: `New Project · ${new Date().toLocaleString()}`,
      isActive: true,
      outreachSendMode: 'APPROVAL',
      outreachConfig: buildDefaultOutreachConfig(),
      ...(isDefined(outreachWorkflowId) ? { outreachWorkflowId } : {}),
    });

    if (!isDefined(created?.id)) {
      return null;
    }

    setActiveTab('setup');
    setEphemeralCompanies([]);
    setEphemeralPeople([]);
    setSelectedCompanyId(null);
    setSelectedPersonId(null);
    triggerJobsRefetch();
    setActiveProjectId(created.id);

    return created.id;
  }, [
    createProject,
    createWorkflow,
    defaultOutreachWorkflows,
    setActiveProjectId,
    triggerJobsRefetch,
  ]);

  createOutreachProjectRef.current = createOutreachProject;

  const outreachProjectIdsKey = outreachProjects
    .map((project) => project.id)
    .join(',');

  // On /outreach-home without ?projectId=, reuse the newest unused project
  // (empty Redis companies + people) or create a new Project. Never replace a
  // deep-linked id just because it is not in the first page of the projects list.
  useEffect(() => {
    if (isNonEmptyString(projectIdFromQuery)) {
      setIsResolvingProject(false);

      return;
    }

    if (projectsLoading || !isDefined(accessToken)) {
      return;
    }

    let cancelled = false;
    const projectsSnapshot = outreachProjects;

    const resolveActiveProject = async () => {
      setIsResolvingProject(true);

      try {
        const occupancyByProjectId = await Promise.all(
          projectsSnapshot.map(async (project) => {
            const [companies, people] = await Promise.all([
              fetchOutreachCompaniesCache(project.id, accessToken),
              fetchOutreachPeopleCache(project.id, accessToken),
            ]);

            return {
              projectId: project.id,
              isUnused: companies.length === 0 && people.length === 0,
            };
          }),
        );

        if (cancelled) {
          return;
        }

        // projectsSnapshot is updatedAt desc — first unused is the latest empty project
        const unusedProject = occupancyByProjectId.find(
          (occupancy) => occupancy.isUnused,
        );

        if (isDefined(unusedProject)) {
          setActiveProjectId(unusedProject.projectId);

          return;
        }

        if (cancelled || outreachProjectCreateInFlightRef.current) {
          return;
        }

        outreachProjectCreateInFlightRef.current = true;

        try {
          await createOutreachProjectRef.current?.();
        } finally {
          outreachProjectCreateInFlightRef.current = false;
        }
      } finally {
        if (!cancelled) {
          setIsResolvingProject(false);
        }
      }
    };

    void resolveActiveProject();

    return () => {
      cancelled = true;
    };
    // Snapshot outreachProjects when the id set changes; create via ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    accessToken,
    outreachProjectIdsKey,
    projectIdFromQuery,
    projectsLoading,
    setActiveProjectId,
  ]);

  // CRM companies first; an ephemeral company that is already a CRM company
  // (same id, domain or name) is shown once.
  const companies = useMemo(() => {
    const identity = (company: OutreachCompanyRow): string =>
      company.domain
        ? `domain:${company.domain
            .toLowerCase()
            .replace(/^https?:\/\//, '')
            .replace(/^www\./, '')
            .replace(/\/.*$/, '')}`
        : `name:${company.name.toLowerCase().trim()}`;
    const seenIds = new Set(crmCompanies.map((company) => company.id));
    const seenKeys = new Set(crmCompanies.map(identity));

    return [
      ...crmCompanies,
      ...ephemeralCompanies.filter(
        (company) =>
          !seenIds.has(company.id) && !seenKeys.has(identity(company)),
      ),
    ];
  }, [crmCompanies, ephemeralCompanies]);

  const crmPeople: OutreachPersonRow[] = useMemo(
    () =>
      projectCandidates.map((candidate) => {
        const runSummary =
          journeySummary?.byCandidateId?.[candidate.id] ?? null;
        const outreachResumeAt = resolveCandidateOutreachResumeAt(candidate);
        const contact = readPersonContactDetails(candidate.people);

        const sequenceStage = candidate.outreachSequenceStage ?? 'QUEUED';
        const followUpCount = candidate.linkedinFollowUpCount ?? 0;
        const conversationStage = candidate.outreachConversationStage ?? 'NONE';
        const displayStageId = resolveOutreachJourneyTimelineStageId({
          outreachSequenceStage: sequenceStage,
          linkedinFollowUpCount: followUpCount,
          outreachConversationStage: conversationStage,
        });
        const nextStepLabel = runSummary
          ? resolveOutreachNextStepLabel({
              currentStepName: runSummary.currentStepName,
              currentStepKind: runSummary.currentStepKind,
              pendingReason: runSummary.pendingReason,
              errorMessage: runSummary.errorMessage,
              status: runSummary.status,
              resumeAt: runSummary.resumeAt,
            })
          : candidate.pendingChannel
            ? `Pending ${candidate.pendingChannel}`
            : outreachResumeAt
              ? `Snoozed until ${new Date(outreachResumeAt).toLocaleDateString()}`
              : '';
        const nextRetryAt = runSummary
          ? resolveOutreachNextRetryAt({
              currentStepKind: runSummary.currentStepKind,
              resumeAt: runSummary.resumeAt,
              pendingReason: runSummary.pendingReason,
            })
          : null;

        return {
          id: candidate.peopleId ?? candidate.id,
          candidateId: candidate.id,
          uniqueStringKey: candidate.people?.uniqueStringKey ?? undefined,
          source: candidate.source ?? undefined,
          name: candidate.name ?? 'Untitled',
          title: candidate.people?.jobTitle ?? '',
          companyId: '',
          companyName: candidate.people?.jobCompanyName ?? '',
          locationName: candidate.people?.locationName ?? '',
          linkedinUrl: candidate.people?.linkedinLink?.primaryLinkUrl ?? '',
          warmPath: '—',
          stage: normalizeOutreachStage(displayStageId),
          isInOutreachSequence:
            isDefined(candidate.outreachSequenceStage) &&
            (!isBotChatOnly(candidate) ||
              resolveCandidateStopOutreach(candidate)),
          candConversationStatus: candidate.candConversationStatus ?? undefined,
          workflowRunStatus: runSummary?.status ?? null,
          email: candidate.people?.emails?.primaryEmail ?? '',
          contactEmail: contact.email,
          contactPhone: contact.phone,
          pendingChannel: candidate.pendingChannel ?? undefined,
          linkedinFollowUpCount: followUpCount,
          outreachResumeAt,
          candidateFlags: {
            startOutreach: resolveCandidateStartOutreach(candidate),
            stopOutreach: resolveCandidateStopOutreach(candidate),
          },
          nextStepLabel,
          nextRetryAt,
          needsApproval: runSummary?.needsApproval ?? false,
          experimentVariant: normalizeExperimentVariant(
            candidate.experimentVariant,
          ),
          messagesExchanged: formatMessagesExchanged(candidate.chatMessages, {
            outboundSenderFirstName,
          }),
          outreachConversationStage: conversationStage,
          lastMessage: resolveLastChatMessage(candidate.chatMessages),
          // An open question for the recruiter says more than the status note
          chatNote:
            candidate.candidateFlags?.awaitingHuman?.question ??
            candidate.candidateFlags?.statusNote ??
            undefined,
          lastInboundCopy: formatLastInboundMessage(candidate.chatMessages),
          lastInboundAt:
            resolveCandidateLastInboundAt(candidate) ??
            resolveLastInboundChat(candidate.chatMessages)?.createdAt ??
            null,
          lastOutboundAt: resolveCandidateLastOutboundAt(candidate),
          replyAfterTouch: formatReplyAfterTouch(candidate),
          createdAt: candidate.createdAt ?? null,
          updatedAt: candidate.updatedAt ?? null,
          otherFields: candidate.otherFields,
          jobSpecificFields: candidate.jobSpecificFields,
          outreachAnalytics: candidate.outreachAnalytics,
          outreachProspectEnrichment: candidate.outreachProspectEnrichment,
          linkedinProfile: candidate.people?.linkedinProfile,
          linkedinPosts: candidate.people?.linkedinPosts,
        };
      }),
    [journeySummary?.byCandidateId, outboundSenderFirstName, projectCandidates],
  );

  const crmPeopleSignature = outreachPersonSignature(crmPeople);
  const ephemeralPeopleSignature = outreachPersonSignature(ephemeralPeople);
  const people = useMemo(
    () => mergeEphemeralAndCrmPeople(ephemeralPeople, crmPeople),
    // Ignore array identity from GraphQL/record-store rerenders; selection
    // must not rebuild GTM People rows or Handsontable updateSettings loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [crmPeopleSignature, ephemeralPeopleSignature],
  );

  const effectiveIcp = resolveEffectiveIcp({
    project,
    workspaceCompany: currentWorkspace,
  });

  const projectOptions: OutreachProjectOption[] = useMemo(
    () =>
      outreachProjects.map((outreachProject) => {
        const resolved = resolveEffectiveIcp({
          project: outreachProject,
          workspaceCompany: currentWorkspace,
        });

        return {
          id: outreachProject.id,
          name: outreachProject.name ?? 'Untitled GTM project',
          icpSegment: resolved.parsedIcp?.targetTitles[0] ?? null,
        };
      }),
    [currentWorkspace, outreachProjects],
  );

  // Stable identity — OutreachHomePage syncs this into outreachContextState;
  // a fresh object every render retriggers that effect → max update depth.
  const projectSettings: OutreachProjectSettings = useMemo(
    () => ({
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
      outreachWorkflowId: project?.outreachWorkflowId ?? null,
      outreachStatus: normalizeOutreachStatus(project?.outreachStatus),
      outreachSendMode:
        (project?.outreachSendMode as OutreachSendMode | null) ?? 'APPROVAL',
      outreachConfig: project?.outreachConfig ?? null,
      maxPersonasPerCompany: resolveOutreachConfigMaxPersonasPerCompany(
        project?.outreachConfig,
      ),
      inMailFallbackEnabled: resolveOutreachConfigInMailFallbackEnabled(
        project?.outreachConfig,
      ),
      sendTimezone: resolveOutreachConfigSendTimezone(project?.outreachConfig),
      sendWindowStart: resolveOutreachConfigSendWindowStart(
        project?.outreachConfig,
      ),
      sendWindowEnd: resolveOutreachConfigSendWindowEnd(
        project?.outreachConfig,
      ),
      sendWindowDays: resolveOutreachConfigSendWindowDays(
        project?.outreachConfig,
      ),
      whatsappConnected,
      icpSpec: effectiveIcp.icpSpec,
      isIcpProjectOverride: effectiveIcp.isIcpProjectOverride,
      experimentConfig: resolveOutreachConfigExperimentConfigString(
        project?.outreachConfig,
      ),
    }),
    [
      effectiveIcp.icpSpec,
      effectiveIcp.isIcpProjectOverride,
      project?.id,
      project?.name,
      project?.outreachConfig,
      project?.outreachSendMode,
      project?.outreachStatus,
      project?.outreachWorkflowId,
      whatsappConnected,
    ],
  );

  const parsedIcp = effectiveIcp.parsedIcp;

  const workspaceCompany: OutreachWorkspaceCompany = {
    name:
      currentWorkspace?.companyName ??
      currentWorkspace?.displayName ??
      'Workspace',
    domain: currentWorkspace?.companyDomain ?? '',
    industry: currentWorkspace?.industry ?? '',
    summary:
      currentWorkspace?.summary ??
      (parsedIcp && parsedIcp.targetTitles.length > 0
        ? `ICP target titles: ${parsedIcp.targetTitles.join(', ')}`
        : 'Use Setup to define workspace GTM buyer titles and locations.'),
    employeeRange: currentWorkspace?.employeeRange ?? '',
    hq: currentWorkspace?.hq ?? '',
  };

  const peopleLoading =
    !peopleCacheReady || peopleCacheLoading || projectCandidatesLoading;

  // Page shell loading only — do not include people/companies fetch flags.
  // Socket-driven cache refreshes are silent so they cannot remount People/Companies tabs.
  return {
    loading: projectsLoading || isResolvingProject,
    peopleLoading,
    companiesLoading,
    workspaceCompany,
    hasWorkspaceCompany: isDefined(currentWorkspace?.id),
    refetchWorkspaceCompany,
    companies,
    people,
    projectSettings,
    projectOptions,
    activeProjectId,
    setActiveProjectId,
    refetchProjects,
    createOutreachProject,
    setCompanies,
    appendCompanies,
    setPeople,
    appendPeople,
    updateEphemeralPerson,
    softDeleteCompanies,
    undoSoftDeleteCompanies,
    undoableDeletedCompanyCount,
    softDeletePeople,
    undoSoftDeletePeople,
    undoableDeletedPersonCount,
    refreshPeopleTab,
    refreshCompaniesTab,
    aiColumnRun,
    aiTableViews,
    parsedIcp,
    isIcpProjectOverride: effectiveIcp.isIcpProjectOverride,
    linkedinConnected,
    gmailConnected,
    whatsappConnected,
    activeTab,
    setActiveTab,
    selectedCompanyId,
    setSelectedCompanyId,
    selectedPersonId,
    setSelectedPersonId,
    peopleTableInstanceId: activeProjectId
      ? `outreach-people-${activeProjectId}`
      : 'outreach-people-none',
  };
};
