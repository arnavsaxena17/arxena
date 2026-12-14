import { useCallback, useState } from 'react';
import { isDefined } from 'twenty-shared/utils';

import { tokenPairState } from '@/auth/states/tokenPairState';
import { outreachContextState } from '@/outreach-home/states/outreachContextState';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { REACT_APP_SERVER_BASE_URL } from '~/config';

type SaveCompaniesToCrmCounts = {
  created: number;
  matched: number;
  skipped: number;
};

type SaveCompaniesToCrmResponse = {
  success: boolean;
  error?: string;
  companies: SaveCompaniesToCrmCounts;
};

type SaveCompaniesToCrmArgs = {
  companyIds?: string[];
};

// Plain Company save for the ephemeral Companies tab. Unlike enroll, this never
// creates a Candidate, and it never writes people: people go through
// upload-profiles-to-crm so the Person and the Candidate are created together.
export const useSaveCompaniesToCrm = () => {
  const [isSaving, setIsSaving] = useState(false);
  const { enqueueSuccessSnackBar, enqueueErrorSnackBar } = useSnackBar();
  const outreachContext = useAtomStateValue(outreachContextState);
  const tokenPair = useAtomStateValue(tokenPairState);

  const saveCompaniesToCrm = useCallback(
    async ({ companyIds }: SaveCompaniesToCrmArgs) => {
      const projectId = outreachContext.projectId;
      const accessToken = tokenPair?.accessOrWorkspaceAgnosticToken?.token;

      if (!isDefined(projectId)) {
        enqueueErrorSnackBar({
          message: 'Select or create a project before saving to CRM',
        });

        return null;
      }

      if (!isDefined(accessToken)) {
        enqueueErrorSnackBar({ message: 'Sign in again to save to CRM' });

        return null;
      }

      setIsSaving(true);

      try {
        const response = await fetch(
          `${REACT_APP_SERVER_BASE_URL}/outreach-command/save-companies-to-crm`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              projectId,
              companyIds,
            }),
          },
        );
        const result = (await response.json()) as SaveCompaniesToCrmResponse;

        if (!response.ok || !result.success) {
          enqueueErrorSnackBar({
            message: result.error ?? 'Failed to save to CRM',
          });

          return null;
        }

        enqueueSuccessSnackBar({
          message: `Saved ${result.companies.created} to CRM, ${result.companies.matched} already there`,
          options: {
            detailedMessage: `Companies ${result.companies.created} new, ${result.companies.matched} already existed, ${result.companies.skipped} skipped. Nobody was enrolled.`,
          },
        });

        return result;
      } catch (error) {
        enqueueErrorSnackBar({
          message:
            error instanceof Error ? error.message : 'Failed to save to CRM',
        });

        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [
      enqueueErrorSnackBar,
      enqueueSuccessSnackBar,
      outreachContext.projectId,
      tokenPair,
    ],
  );

  return { isSaving, saveCompaniesToCrm };
};
