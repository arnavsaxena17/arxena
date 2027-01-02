import { useMutation, useQuery } from '@apollo/client/react';
import { styled } from '@linaria/react';
import { isNonEmptyString } from '@sniptt/guards';
import { useStore } from 'jotai';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  buildProjectConfigUpdate,
  resolveOutreachConfigPersonaGuidance,
} from 'twenty-shared/arx';
import { AppPath } from 'twenty-shared/types';
import { getAppPath, isDefined } from 'twenty-shared/utils';
import { Loader } from 'twenty-ui/feedback';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { useOpenAskAiPageWithPreprompt } from '@/ai/hooks/useOpenAskAiPageWithPreprompt';
import { currentUserState } from '@/auth/states/currentUserState';
import { currentWorkspaceState } from '@/auth/states/currentWorkspaceState';
import { tokenPairState } from '@/auth/states/tokenPairState';
import { CreditHistoryModal } from '@/billing/components/CreditHistoryModal';
import { WORKSPACE_CREDITS } from '@/billing/graphql/workspaceCredits';
import { ArxDownloadModal } from '@/candidate-table/components/ArxDownloadModal';
import { projectsState } from '@/candidate-table/states/states';
import { CandidateTableProjectsPageMenuDropdown } from '@/candidate-table/components/CandidateTableProjectsPageMenuDropdown';
import { useChromeExtensionDetection } from '@/candidate-table/hooks/useChromeExtensionDetection';
import { useUpdateOneRecord } from '@/object-record/hooks/useUpdateOneRecord';
import { OutreachCompaniesPanel } from '@/outreach-home/components/OutreachCompaniesPanel';
import { OutreachMainTabs } from '@/outreach-home/components/OutreachMainTabs';
import { OutreachPageTitle } from '@/outreach-home/components/OutreachPageTitle';
import { OutreachPeoplePanel } from '@/outreach-home/components/OutreachPeoplePanel';
import { OutreachProjectNavigationButtons } from '@/outreach-home/components/OutreachProjectNavigationButtons';
import { OutreachRunProgressHeader } from '@/outreach-home/components/OutreachRunProgressHeader';
import { OutreachSetupPanel } from '@/outreach-home/components/OutreachSetupPanel';
import { OutreachStatusBanners } from '@/outreach-home/components/OutreachStatusBanners';
import { OUTREACH_PROJECT_ID_QUERY_PARAM } from '@/outreach-home/constants/outreach-command.constants';
import { useOutreachLiveTab } from '@/outreach-home/hooks/useOutreachLiveTab';
import { useOutreachWorkflowEmbed } from '@/outreach-home/hooks/useOutreachWorkflowEmbed';
import {
  isSameOutreachContext,
  outreachContextState,
} from '@/outreach-home/states/outreachContextState';
import { type OutreachSendMode } from '@/outreach-home/types/outreach-home.types';
import { useGetResourceCreditUsage } from '@/settings/billing/hooks/useGetResourceCreditUsage';
import { SpreadsheetImportProvider } from '@/spreadsheet-import/provider/components/SpreadsheetImportProvider';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import { PageBody } from '@/ui/layout/page/components/PageBody';
import { PageContainer } from '@/ui/layout/page/components/PageContainer';
import { PageHeader } from '@/ui/layout/page/components/PageHeader';
import { UpdateWorkspaceDocument } from '~/generated-metadata/graphql';
import { useIsMobile } from '@/ui/utilities/responsive/hooks/useIsMobile';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useSetAtomState } from '@/ui/utilities/state/jotai/hooks/useSetAtomState';
import { WorkflowRunRateLimitSnackBarEffect } from '@/workflow/components/WorkflowRunRateLimitSnackBarEffect';
import { REACT_APP_SERVER_BASE_URL } from '~/config';

const StyledMain = styled.div`
  background: ${themeCssVariables.background.primary};
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
`;

const StyledMobileStatus = styled.div`
  padding: 0 ${themeCssVariables.spacing[3]} ${themeCssVariables.spacing[2]};
`;

const StyledContent = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
`;

const StyledToolbarTabContent = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
`;

const StyledSetupWrap = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
`;

const StyledLoading = styled.div`
  align-items: center;
  color: ${themeCssVariables.font.color.tertiary};
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: center;
  min-height: 240px;
  padding: ${themeCssVariables.spacing[6]};
`;

const StyledEmpty = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.md};
  line-height: ${themeCssVariables.text.lineHeight.lg};
  padding: ${themeCssVariables.spacing[6]};
  text-align: center;
`;

type OutreachSetupPersistTarget = 'workspace' | 'project';

export const OutreachHomePage = () => {
  const [searchParams] = useSearchParams();
  const projectId =
    searchParams.get(OUTREACH_PROJECT_ID_QUERY_PARAM) ?? 'resolving';

  return <OutreachHomePageContent key={projectId} />;
};

const OutreachHomePageContent = () => {
  const {
    loading,
    peopleLoading,
    companiesLoading,
    workspaceCompany,
    hasWorkspaceCompany,
    refetchWorkspaceCompany,
    companies,
    people,
    projectSettings,
    projectOptions,
    activeProjectId,
    setActiveProjectId,
    refetchProjects,
    createOutreachProject,
    isIcpProjectOverride: _isIcpProjectOverride,
    linkedinConnected,
    gmailConnected,
    whatsappConnected,
    activeTab,
    setActiveTab,
    selectedCompanyId,
    setSelectedCompanyId,
    selectedPersonId,
    setSelectedPersonId,
    peopleTableInstanceId,
    refreshPeopleTab,
    refreshCompaniesTab,
    aiColumnRun,
    aiTableViews,
    appendPeople,
    updateEphemeralPerson,
    appendCompanies,
    softDeleteCompanies,
    undoSoftDeleteCompanies,
    undoableDeletedCompanyCount,
    softDeletePeople,
    undoSoftDeletePeople,
    undoableDeletedPersonCount,
  } = useOutreachLiveTab();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [searchParams, setSearchParams] = useSearchParams();
  const projects = useAtomStateValue(projectsState);
  // projectSettings only knows the 50 most recently updated projects
  const projectName =
    projectSettings.projectName ??
    projects.find((project) => project.id === activeProjectId)?.name ??
    null;
  const isSetupTab = activeTab === 'setup';
  const { openAskAiPageWithPreprompt } = useOpenAskAiPageWithPreprompt();
  const { updateOneRecord } = useUpdateOneRecord();
  const { enqueueSuccessSnackBar, enqueueErrorSnackBar } = useSnackBar();
  const setOutreachContext = useSetAtomState(outreachContextState);
  const outreachContextStore = useStore();
  const currentUser = useAtomStateValue(currentUserState);
  const currentWorkspace = useAtomStateValue(currentWorkspaceState);
  const setCurrentWorkspace = useSetAtomState(currentWorkspaceState);
  const tokenPair = useAtomStateValue(tokenPairState);
  const [updateWorkspace] = useMutation(UpdateWorkspaceDocument);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
  const [isSavingSendSchedule, setIsSavingSendSchedule] = useState(false);
  const [isSavingOutreachPolicy, setIsSavingOutreachPolicy] = useState(false);
  const [isSavingPersonaGuidance, setIsSavingPersonaGuidance] = useState(false);
  const [isUpdatingOutreachStatus, setIsUpdatingOutreachStatus] =
    useState(false);
  const { workflowRunId } = useOutreachWorkflowEmbed({
    enabled: isDefined(activeProjectId),
  });
  const { isExtensionInstalled, isChecking: isExtensionChecking } =
    useChromeExtensionDetection();
  const { data: creditsData } = useQuery(WORKSPACE_CREDITS);
  const credits = (
    creditsData as
      | {
          workspaceCredits?: {
            orgChartCredits: number;
            revealCredits: number;
            apiCredits: number;
            revealCreditsAsEmailEquivalent?: number;
            revealCreditsAsPhoneEquivalent?: number;
            emailRevealCost?: number;
            phoneRevealCost?: number;
          };
        }
      | undefined
  )?.workspaceCredits;
  const orgChartCredits = credits?.orgChartCredits ?? undefined;
  const revealCredits = credits?.revealCredits ?? undefined;
  const apiCredits = credits?.apiCredits ?? undefined;
  const {
    isGetResourceCreditUsageQueryLoaded,
    hasResourceCreditUsage,
    getResourceCreditUsage,
  } = useGetResourceCreditUsage();
  let aiCreditsDisplay: number | undefined;
  if (isGetResourceCreditUsageQueryLoaded && hasResourceCreditUsage) {
    try {
      const usage = getResourceCreditUsage();
      const available =
        (usage.totalGrantedCredits ?? 0) - (usage.usedCredits ?? 0);
      aiCreditsDisplay = Math.max(0, Math.round(available / 1_000_000));
    } catch {
      aiCreditsDisplay = undefined;
    }
  }

  const selectedCandidateStage =
    people.find((person) => person.id === selectedPersonId)?.stage ?? null;

  useEffect(() => {
    const previous = outreachContextStore.get(outreachContextState.atom);
    const next = {
      projectId: projectSettings.projectId,
      projectName: projectSettings.projectName,
      outreachWorkflowId: projectSettings.outreachWorkflowId,
      outreachSendMode: projectSettings.outreachSendMode,
      selectedCompanyId,
      selectedPersonId,
      // Owned by OutreachPeoplePanel (it knows the checked rows)
      selectedPersonIds: previous.selectedPersonIds,
      selectedCandidateIds: previous.selectedCandidateIds,
      selectedCandidateStage,
      icpName: projectSettings.icpSpec,
      icpSpecSummary: projectSettings.icpSpec,
      linkedinConnected,
      gmailConnected,
      whatsappConnected,
      phase: 'live' as const,
      activeTab,
    };

    if (isSameOutreachContext(previous, next)) {
      return;
    }

    setOutreachContext(next);
  }, [
    activeTab,
    gmailConnected,
    linkedinConnected,
    outreachContextStore,
    projectSettings.icpSpec,
    projectSettings.outreachSendMode,
    projectSettings.outreachWorkflowId,
    projectSettings.projectId,
    projectSettings.projectName,
    selectedCandidateStage,
    selectedCompanyId,
    selectedPersonId,
    setOutreachContext,
    whatsappConnected,
  ]);

  const resolvePersistTarget = (
    isProjectOverride: boolean,
  ): OutreachSetupPersistTarget | null => {
    if (isProjectOverride && isDefined(activeProjectId)) {
      return 'project';
    }

    if (hasWorkspaceCompany) {
      return 'workspace';
    }

    if (isDefined(activeProjectId)) {
      return 'project';
    }

    return null;
  };

  const persistSetupField = async ({
    isProjectOverride,
    updateOneRecordInput,
    successMessage,
  }: {
    isProjectOverride: boolean;
    updateOneRecordInput: Record<string, string>;
    successMessage: string;
  }) => {
    const persistTarget = resolvePersistTarget(isProjectOverride);

    if (persistTarget === 'workspace' && hasWorkspaceCompany) {
      const result = await updateWorkspace({
        variables: {
          input: updateOneRecordInput,
        },
      });

      if (isDefined(result.data?.updateWorkspace)) {
        setCurrentWorkspace((previousWorkspace) =>
          previousWorkspace === null
            ? previousWorkspace
            : {
                ...previousWorkspace,
                ...updateOneRecordInput,
              },
        );
      }

      enqueueSuccessSnackBar({ message: successMessage });
      return;
    }

    if (persistTarget === 'project' && isDefined(activeProjectId)) {
      await updateOneRecord({
        objectNameSingular: 'project',
        idToUpdate: activeProjectId,
        updateOneRecordInput,
      });
      enqueueSuccessSnackBar({
        message: `${successMessage} (this project)`,
      });
      return;
    }

    throw new Error('No workspace or GTM project to save to.');
  };

  const handleCreateProject = async () => {
    await createOutreachProject();
  };

  const handleSaveSendSchedule = async (input: {
    sendTimezone: string;
    sendWindowStart: string;
    sendWindowEnd: string;
    sendWindowDays: string;
  }) => {
    if (!isDefined(activeProjectId)) {
      enqueueErrorSnackBar({
        message: 'Create or select a GTM project before saving send schedule.',
      });
      return;
    }

    setIsSavingSendSchedule(true);

    try {
      await updateOneRecord({
        objectNameSingular: 'project',
        idToUpdate: activeProjectId,
        updateOneRecordInput: {
          ...buildProjectConfigUpdate({
            existingConfig: projectSettings.outreachConfig,
            patch: {
              sendTimezone: input.sendTimezone,
              sendWindowStart: input.sendWindowStart,
              sendWindowEnd: input.sendWindowEnd,
              sendWindowDays: input.sendWindowDays,
            },
          }),
        },
      });
      enqueueSuccessSnackBar({ message: 'Send schedule saved' });
    } catch (error) {
      enqueueErrorSnackBar({
        message:
          error instanceof Error
            ? error.message
            : 'Failed to save send schedule.',
      });
    } finally {
      setIsSavingSendSchedule(false);
    }
  };

  const handleSaveOutreachPolicy = async (input: {
    outreachSendMode: OutreachSendMode;
    maxPersonasPerCompany: number;
  }) => {
    if (!isDefined(activeProjectId)) {
      enqueueErrorSnackBar({
        message:
          'Create or select a GTM project before saving outreach policy.',
      });
      return;
    }

    setIsSavingOutreachPolicy(true);

    try {
      await updateOneRecord({
        objectNameSingular: 'project',
        idToUpdate: activeProjectId,
        updateOneRecordInput: {
          outreachSendMode: input.outreachSendMode,
          ...buildProjectConfigUpdate({
            existingConfig: projectSettings.outreachConfig,
            patch: {
              maxPersonasPerCompany: input.maxPersonasPerCompany,
            },
          }),
        },
      });
      enqueueSuccessSnackBar({ message: 'Outreach policy saved' });
    } catch (error) {
      enqueueErrorSnackBar({
        message:
          error instanceof Error
            ? error.message
            : 'Failed to save outreach policy.',
      });
    } finally {
      setIsSavingOutreachPolicy(false);
    }
  };

  const handleSavePersonaGuidance = async (personaGuidance: string) => {
    if (!isDefined(activeProjectId)) {
      enqueueErrorSnackBar({
        message: 'Create or select a GTM project before saving personas.',
      });
      return;
    }

    setIsSavingPersonaGuidance(true);

    try {
      await updateOneRecord({
        objectNameSingular: 'project',
        idToUpdate: activeProjectId,
        updateOneRecordInput: {
          ...buildProjectConfigUpdate({
            existingConfig: projectSettings.outreachConfig,
            patch: { personaGuidance },
          }),
        },
      });
      enqueueSuccessSnackBar({ message: 'Message personas saved' });
    } catch (error) {
      enqueueErrorSnackBar({
        message:
          error instanceof Error ? error.message : 'Failed to save personas.',
      });
    } finally {
      setIsSavingPersonaGuidance(false);
    }
  };

  const updateOutreachStatus = useCallback(
    async (action: 'pause' | 'resume') => {
      if (!isDefined(activeProjectId)) {
        enqueueErrorSnackBar({
          message: 'Select a GTM project before updating outreach.',
        });
        return;
      }

      const accessToken =
        tokenPair?.accessOrWorkspaceAgnosticToken?.token ?? '';

      if (!accessToken) {
        enqueueErrorSnackBar({
          message: 'Sign in again to update outreach status.',
        });
        return;
      }

      setIsUpdatingOutreachStatus(true);

      try {
        const response = await fetch(
          `${REACT_APP_SERVER_BASE_URL}/outreach-command/projects/${activeProjectId}/${action}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        );

        if (!response.ok) {
          const result = (await response.json().catch(() => null)) as {
            message?: string;
            error?: string;
          } | null;

          throw new Error(
            result?.message ??
              result?.error ??
              `Failed to ${action} outreach (${response.status})`,
          );
        }

        await refetchProjects();
        enqueueSuccessSnackBar({
          message: action === 'pause' ? 'Outreach paused' : 'Outreach resumed',
        });
      } catch (error) {
        enqueueErrorSnackBar({
          message:
            error instanceof Error
              ? error.message
              : `Failed to ${action} outreach.`,
        });
      } finally {
        setIsUpdatingOutreachStatus(false);
      }
    },
    [
      activeProjectId,
      enqueueErrorSnackBar,
      enqueueSuccessSnackBar,
      refetchProjects,
      tokenPair?.accessOrWorkspaceAgnosticToken?.token,
    ],
  );

  const handlePauseOutreach = () => {
    void updateOutreachStatus('pause');
  };

  const handleResumeOutreach = () => {
    void updateOutreachStatus('resume');
  };

  const handleProjectDeleted = async () => {
    // Drop the deleted project from the cached list, otherwise /outreach-home
    // could resolve to it as the newest unused project
    await refetchProjects().catch(() => undefined);
    navigate(`/${getAppPath(AppPath.Projects)}`);
  };

  const handleNavigateToProject = (projectId: string) => {
    const nextSearchParams = new URLSearchParams(searchParams);

    nextSearchParams.set(OUTREACH_PROJECT_ID_QUERY_PARAM, projectId);
    // The page remounts per project; carry the open tab over
    nextSearchParams.set('tab', activeTab);
    setSearchParams(nextSearchParams);
  };

  const handleViewCompanyPeople = (companyId: string) => {
    setSelectedCompanyId(companyId);
    setActiveTab('people');
  };

  const runProgressHeader = (
    <OutreachRunProgressHeader
      projectId={projectSettings.projectId}
      projectOptions={projectOptions}
      onSelectProjectId={setActiveProjectId}
      outreachStatus={projectSettings.outreachStatus}
      linkedinConnected={linkedinConnected}
      onPauseOutreach={handlePauseOutreach}
      onResumeOutreach={handleResumeOutreach}
      isUpdatingOutreachStatus={isUpdatingOutreachStatus}
    />
  );

  return (
    <PageContainer>
      <PageHeader title={<OutreachPageTitle projectName={projectName} />}>
        {!isMobile && runProgressHeader}
        <OutreachProjectNavigationButtons
          projectId={activeProjectId}
          onNavigate={handleNavigateToProject}
        />
        <CandidateTableProjectsPageMenuDropdown
          onAddJob={handleCreateProject}
          isLinkedinConnected={linkedinConnected}
          isWhatsappLoggedIn={whatsappConnected}
          isExtensionInstalled={isExtensionInstalled}
          isExtensionChecking={isExtensionChecking}
          onDownloadClick={() => setIsDownloadModalOpen(true)}
          mapCredits={orgChartCredits}
          revealCredits={revealCredits}
          apiCredits={apiCredits}
          aiCredits={aiCreditsDisplay}
          onCreditsClick={
            orgChartCredits !== undefined
              ? () => setIsCreditModalOpen(true)
              : undefined
          }
        />
      </PageHeader>
      {isMobile && <StyledMobileStatus>{runProgressHeader}</StyledMobileStatus>}
      <OutreachStatusBanners
        linkedinConnected={linkedinConnected}
        gmailConnected={gmailConnected}
        whatsappConnected={whatsappConnected}
        isExtensionInstalled={isExtensionInstalled}
        isExtensionChecking={isExtensionChecking}
      />
      {isDefined(workflowRunId) && (
        <WorkflowRunRateLimitSnackBarEffect workflowRunId={workflowRunId} />
      )}
      <PageBody>
        <SpreadsheetImportProvider>
          <StyledMain>
            <OutreachMainTabs
              activeTab={activeTab}
              companyCount={companies.length}
              peopleCount={people.length}
              onChange={setActiveTab}
            />
            {loading ? (
              <StyledLoading>
                <Loader />
                Loading GTM project…
              </StyledLoading>
            ) : !activeProjectId ? (
              <StyledEmpty>
                Preparing a GTM project… If this persists, use Menu → Add New
                Project.
              </StyledEmpty>
            ) : activeTab === 'people' ? (
              <StyledToolbarTabContent>
                <OutreachPeoplePanel
                  people={people}
                  companies={companies}
                  projectId={activeProjectId}
                  projectName={projectName ?? 'this project'}
                  onProjectDeleted={handleProjectDeleted}
                  selectedCompanyId={selectedCompanyId}
                  onClearSelectedCompany={() => setSelectedCompanyId(null)}
                  selectedPersonId={selectedPersonId}
                  onSelectPersonId={setSelectedPersonId}
                  tableInstanceId={peopleTableInstanceId}
                  isLoading={peopleLoading}
                  onRefresh={refreshPeopleTab}
                  aiColumnRun={aiColumnRun}
                  aiTableView={aiTableViews.people}
                  appendPeople={appendPeople}
                  updateEphemeralPerson={updateEphemeralPerson}
                  softDeletePeople={softDeletePeople}
                  undoSoftDeletePeople={undoSoftDeletePeople}
                  undoableDeletedCount={undoableDeletedPersonCount}
                />
              </StyledToolbarTabContent>
            ) : activeTab === 'companies' ? (
              <StyledToolbarTabContent>
                <OutreachCompaniesPanel
                  companies={companies}
                  projectId={activeProjectId}
                  selectedCompanyId={selectedCompanyId}
                  onSelectCompanyId={setSelectedCompanyId}
                  onViewCompanyPeople={handleViewCompanyPeople}
                  isLoading={companiesLoading}
                  onRefresh={refreshCompaniesTab}
                  appendCompanies={appendCompanies}
                  softDeleteCompanies={softDeleteCompanies}
                  undoSoftDeleteCompanies={undoSoftDeleteCompanies}
                  undoableDeletedCount={undoableDeletedCompanyCount}
                  aiTableView={aiTableViews.companies}
                  aiColumnRun={aiColumnRun}
                />
              </StyledToolbarTabContent>
            ) : (
              <StyledContent>
                {isSetupTab && (
                  <StyledSetupWrap>
                    <OutreachSetupPanel
                      workspaceCompany={workspaceCompany}
                      hasWorkspaceCompany={hasWorkspaceCompany}
                      hasProject={isDefined(activeProjectId)}
                      people={people}
                      sendTimezone={projectSettings.sendTimezone}
                      sendWindowStart={projectSettings.sendWindowStart}
                      sendWindowEnd={projectSettings.sendWindowEnd}
                      sendWindowDays={projectSettings.sendWindowDays}
                      isSavingSendSchedule={isSavingSendSchedule}
                      onSaveSendSchedule={handleSaveSendSchedule}
                      outreachSendMode={projectSettings.outreachSendMode}
                      maxPersonasPerCompany={
                        projectSettings.maxPersonasPerCompany
                      }
                      isSavingOutreachPolicy={isSavingOutreachPolicy}
                      onSaveOutreachPolicy={handleSaveOutreachPolicy}
                      personaGuidance={resolveOutreachConfigPersonaGuidance(
                        projectSettings.outreachConfig,
                      )}
                      isSavingPersonaGuidance={isSavingPersonaGuidance}
                      onSavePersonaGuidance={handleSavePersonaGuidance}
                    />
                  </StyledSetupWrap>
                )}
              </StyledContent>
            )}
          </StyledMain>
        </SpreadsheetImportProvider>
      </PageBody>
      <ArxDownloadModal
        isOpen={isDownloadModalOpen}
        onClose={() => setIsDownloadModalOpen(false)}
      />
      {orgChartCredits !== undefined && (
        <CreditHistoryModal
          isOpen={isCreditModalOpen}
          onClose={() => setIsCreditModalOpen(false)}
          orgChartCredits={orgChartCredits}
          revealCredits={revealCredits}
          apiCredits={apiCredits}
          revealCreditsAsEmailEquivalent={
            credits?.revealCreditsAsEmailEquivalent
          }
          revealCreditsAsPhoneEquivalent={
            credits?.revealCreditsAsPhoneEquivalent
          }
          emailRevealCost={credits?.emailRevealCost}
          phoneRevealCost={credits?.phoneRevealCost}
          aiCredits={aiCreditsDisplay}
        />
      )}
    </PageContainer>
  );
};
