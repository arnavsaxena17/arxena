import { useCallback, useMemo, useState } from 'react';

import { useMutation, useQuery } from '@apollo/client/react';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { SettingsPath } from 'twenty-shared/types';
import { getSettingsPath } from 'twenty-shared/utils';
import { Status } from 'twenty-ui/data-display';
import { Button } from 'twenty-ui/input';
import { Section } from 'twenty-ui/layout';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import { type ThemeColor } from 'twenty-ui/theme';
import { H2Title } from 'twenty-ui/typography';

import { SettingsEmptyPlaceholder } from '@/settings/components/SettingsEmptyPlaceholder';
import { SettingsPageContainer } from '@/settings/components/SettingsPageContainer';
import { SettingsTableListSection } from '@/settings/components/SettingsTableListSection';
import { SettingsPageLayout } from '@/settings/components/layout/SettingsPageLayout';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import {
  DELETE_CREDENTIAL_VAULT_ENTRY,
  GET_CREDENTIAL_VAULT_ENTRIES,
} from '@/settings/credential-vault/graphql/credentialVaultQueries';

type CredentialVaultEntry = {
  id: string;
  service: string;
  label: string;
  accountIdentifier: string | null;
  kind: string;
  status: string;
  lastUsedAt: string | null;
  lastValidatedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  isShared: boolean;
};

const StyledError = styled.p`
  color: ${themeCssVariables.color.red};
  font-size: ${themeCssVariables.font.size.sm};
  margin: 0;
`;

const StyledName = styled.span`
  word-break: break-word;
`;

const getStatusColor = (status: string): ThemeColor => {
  const normalized = status.toUpperCase();

  if (normalized === 'ACTIVE') {
    return 'green';
  }

  if (normalized === 'NEEDS_REAUTH') {
    return 'orange';
  }

  if (normalized === 'REVOKED') {
    return 'red';
  }

  return 'gray';
};

const formatDate = (value: string | null): string => {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
};

export const SettingsCredentialVault = () => {
  const { t } = useLingui();
  const { enqueueSuccessSnackBar, enqueueErrorSnackBar } = useSnackBar();
  const [error, setError] = useState<string | undefined>();

  const { data, loading, refetch } = useQuery<{
    credentialVaultEntries: CredentialVaultEntry[];
  }>(GET_CREDENTIAL_VAULT_ENTRIES, {
    fetchPolicy: 'cache-and-network',
  });

  const [deleteEntry, { loading: deleting }] = useMutation(
    DELETE_CREDENTIAL_VAULT_ENTRY,
  );

  const entries = useMemo(
    () => data?.credentialVaultEntries ?? [],
    [data?.credentialVaultEntries],
  );

  const handleDelete = useCallback(
    async (credentialId: string) => {
      setError(undefined);

      try {
        await deleteEntry({ variables: { credentialId } });
        await refetch();
        enqueueSuccessSnackBar({ message: t`Credential removed` });
      } catch (deleteError) {
        const message =
          deleteError instanceof Error
            ? deleteError.message
            : t`Failed to remove credential`;

        setError(message);
        enqueueErrorSnackBar({ message });
      }
    },
    [deleteEntry, enqueueErrorSnackBar, enqueueSuccessSnackBar, refetch, t],
  );

  return (
    <SettingsPageLayout
      title={t`Secure vault`}
      links={[
        {
          children: t`User`,
          href: getSettingsPath(SettingsPath.ProfilePage),
        },
        {
          children: t`Accounts`,
          href: getSettingsPath(SettingsPath.Accounts),
        },
        { children: t`Secure vault` },
      ]}
    >
      <SettingsPageContainer>
        <Section>
          <H2Title
            title={t`Stored credentials`}
            description={t`Credentials Ask AI uses to sign in on your behalf. Secrets are encrypted and never shown here.`}
          />
          {error ? <StyledError>{error}</StyledError> : null}
        </Section>

        <SettingsTableListSection<CredentialVaultEntry>
          title={t`Credentials`}
          description={t`Remove a credential to revoke Ask AI's access. Ask AI can send you a new secure link to re-authenticate.`}
          items={entries}
          gridAutoColumns="minmax(0, 2fr) minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr)"
          columns={[
            {
              label: t`Label`,
              Cell: ({ item }) => (
                <StyledName>
                  {item.label}
                  {item.isShared ? ` (${t`shared`})` : ''}
                </StyledName>
              ),
            },
            {
              label: t`Service`,
              Cell: ({ item }) => <StyledName>{item.service}</StyledName>,
            },
            {
              label: t`Status`,
              Cell: ({ item }) => (
                <Status
                  color={getStatusColor(item.status)}
                  text={item.status}
                  weight="medium"
                />
              ),
            },
            {
              label: t`Last used`,
              Cell: ({ item }) => (
                <StyledName>{formatDate(item.lastUsedAt)}</StyledName>
              ),
            },
            {
              label: t`Actions`,
              align: 'right',
              Cell: ({ item }) => (
                <Button
                  title={t`Remove`}
                  variant="secondary"
                  accent="danger"
                  size="small"
                  disabled={deleting}
                  onClick={() => {
                    void handleDelete(item.id);
                  }}
                />
              ),
            },
          ]}
        />

        {!loading && entries.length === 0 && !error ? (
          <SettingsEmptyPlaceholder>
            {t`No stored credentials yet. Ask AI will send you a secure link when it needs one.`}
          </SettingsEmptyPlaceholder>
        ) : null}
      </SettingsPageContainer>
    </SettingsPageLayout>
  );
};
