import { tokenPairState } from '@/auth/states/tokenPairState';
import { HeadlessEngineCommandWrapperEffect } from '@/command-menu-item/engine-command/components/HeadlessEngineCommandWrapperEffect';
import { useUnmountCommand } from '@/command-menu-item/engine-command/hooks/useUnmountEngineCommand';
import { JudgeSelectedModalLayout } from '@/command-menu-item/engine-command/record/arx/components/JudgeSelectedModalLayout';
import { JudgeSelectedPreview } from '@/command-menu-item/engine-command/record/arx/components/JudgeSelectedPreview';
import { ARX_JUDGE_SELECTED_MODAL_IDS } from '@/command-menu-item/engine-command/record/arx/constants/ArxJudgeSelectedModalIds';
import { useArxCandidateRecordsFromHeadlessContext } from '@/command-menu-item/engine-command/record/arx/hooks/useArxCandidateRecordsFromHeadlessContext';
import { type JudgePreview } from '@/command-menu-item/engine-command/record/arx/utils/judgeSelectedTypes';
import { CommandComponentInstanceContext } from '@/command-menu-item/engine-command/states/contexts/CommandComponentInstanceContext';
import { outreachContextState } from '@/outreach-home/states/outreachContextState';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import { useModal } from '@/ui/layout/modal/hooks/useModal';
import { useAvailableComponentInstanceIdOrThrow } from '@/ui/utilities/state/component-state/hooks/useAvailableComponentInstanceIdOrThrow';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import axios from 'axios';
import { useCallback, useEffect, useState } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { Button } from 'twenty-ui/input';

import { REACT_APP_SERVER_BASE_URL } from '~/config';

// One background run takes at most this many rows (the server's limit too)
const MAX_SELECTION = 1000;

const errorMessageOf = (error: unknown, fallback: string): string =>
  axios.isAxiosError(error)
    ? (error.response?.data?.message ?? error.message)
    : error instanceof Error
      ? error.message
      : fallback;

export const ArxJudgeSelectedCommand = () => {
  const tokenPair = useAtomStateValue(tokenPairState);
  const outreachContext = useAtomStateValue(outreachContextState);
  const { resolveRecords } = useArxCandidateRecordsFromHeadlessContext();
  const { openModal, closeModal } = useModal();
  const unmountCommand = useUnmountCommand();
  const commandMenuItemId = useAvailableComponentInstanceIdOrThrow(
    CommandComponentInstanceContext,
  );
  const { enqueueErrorSnackBar, enqueueSuccessSnackBar } = useSnackBar();

  const [rowIds, setRowIds] = useState<string[]>([]);
  const [selectedCount, setSelectedCount] = useState(0);
  const [preview, setPreview] = useState<JudgePreview | null>(null);
  const [screen, setScreen] = useState(false);
  const [savePassesToCrm, setSavePassesToCrm] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);

  const token = tokenPair?.accessOrWorkspaceAgnosticToken?.token;
  const projectId = outreachContext.projectId;

  const post = useCallback(
    async <TResponse,>(path: string, body: object): Promise<TResponse> => {
      const response = await axios.post<TResponse>(
        `${REACT_APP_SERVER_BASE_URL}/sourcing/judge/${path}`,
        { ...body, projectId },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        },
      );

      return response.data;
    },
    [projectId, token],
  );

  const handleCancel = useCallback(() => {
    closeModal(ARX_JUDGE_SELECTED_MODAL_IDS.preview);
    unmountCommand(commandMenuItemId);
  }, [closeModal, commandMenuItemId, unmountCommand]);

  useEffect(() => {
    if (hasStarted) {
      return;
    }

    setHasStarted(true);

    const load = async () => {
      try {
        if (!isDefined(token)) {
          throw new Error('Authentication required');
        }

        if (!isDefined(projectId)) {
          throw new Error('Open a project to judge its people');
        }

        const records = await resolveRecords();
        // People-tab rows are keyed by the tab's own row id, not a CRM id
        const allIds = records
          .filter((record) => record.isOutreachHomeRow === true)
          .map((record) => String(record.id));

        if (allIds.length === 0) {
          throw new Error('Select people on the outreach People tab');
        }

        // A select-all picks the whole tab; one run takes the first rows in
        // table order and says so, rather than refusing the selection
        const ids = allIds.slice(0, MAX_SELECTION);

        setSelectedCount(allIds.length);

        const response = await post<{ preview: JudgePreview }>('preview', {
          rowIds: ids,
        });

        setRowIds(ids);
        setScreen(response.preview.screen.on);
        setPreview(response.preview);
        openModal(ARX_JUDGE_SELECTED_MODAL_IDS.preview);
      } catch (error) {
        enqueueErrorSnackBar({
          message: errorMessageOf(error, 'Could not prepare judging'),
        });
        handleCancel();
      }
    };

    load();
  }, [
    enqueueErrorSnackBar,
    handleCancel,
    hasStarted,
    openModal,
    post,
    projectId,
    resolveRecords,
    token,
  ]);

  // The run goes on on the server, chunk by chunk, so a reload or a closed
  // tab does not stop it; the People tab shows its progress bar and Stop
  const handleRun = useCallback(async () => {
    if (!isDefined(preview) || preview.records.length === 0 || isStarting) {
      return;
    }

    const judgeable = new Set(preview.records.map((record) => record.id));
    const ids = rowIds.filter((id) => judgeable.has(id));

    setIsStarting(true);

    try {
      await post<{ runId: string; total: number }>('start', {
        rowIds: ids,
        screen,
        savePassesToCrm,
      });
      closeModal(ARX_JUDGE_SELECTED_MODAL_IDS.preview);
      enqueueSuccessSnackBar({
        message: `Judging ${ids.length} ${ids.length === 1 ? 'person' : 'people'} in the background; progress shows above the table`,
      });
      setIsDone(true);
    } catch (error) {
      enqueueErrorSnackBar({
        message: errorMessageOf(error, 'Could not start judging'),
      });
      setIsStarting(false);
    }
  }, [
    closeModal,
    enqueueErrorSnackBar,
    enqueueSuccessSnackBar,
    isStarting,
    post,
    preview,
    rowIds,
    savePassesToCrm,
    screen,
  ]);

  const total = preview?.records.length ?? 0;
  const peopleLabel = (count: number) =>
    `${count} ${count === 1 ? 'person' : 'people'}`;

  return (
    <>
      {isDefined(preview) && (
        <JudgeSelectedModalLayout
          modalInstanceId={ARX_JUDGE_SELECTED_MODAL_IDS.preview}
          title="Judge selected people"
          subtitle={
            selectedCount > rowIds.length
              ? `${selectedCount} selected · this run takes the first ${rowIds.length} in table order · ${total} of them can be judged`
              : `${rowIds.length} selected · ${total} can be judged against the project requirement`
          }
          onClose={handleCancel}
          onEnter={handleRun}
          actions={
            <>
              <Button
                title="Cancel"
                variant="secondary"
                onClick={handleCancel}
              />
              <Button
                title={
                  total === 0
                    ? 'Nothing to judge'
                    : `Judge ${peopleLabel(total)}`
                }
                variant="primary"
                accent="blue"
                disabled={total === 0}
                isLoading={isStarting}
                onClick={handleRun}
              />
            </>
          }
        >
          <JudgeSelectedPreview
            preview={preview}
            selectedCount={rowIds.length}
            screen={screen}
            onScreenChange={setScreen}
            savePassesToCrm={savePassesToCrm}
            onSavePassesToCrmChange={setSavePassesToCrm}
          />
        </JudgeSelectedModalLayout>
      )}
      <HeadlessEngineCommandWrapperEffect
        execute={() => undefined}
        ready={isDone}
      />
    </>
  );
};
