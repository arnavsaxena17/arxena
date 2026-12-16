import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { type DynamicToolUIPart, type ToolUIPart } from 'ai';
import { useContext } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { IconCopy, IconExternalLink, IconLock } from 'twenty-ui/icon';
import { Button } from 'twenty-ui/input';
import { ThemeContext, themeCssVariables } from 'twenty-ui/theme-constants';

import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';

const StyledCard = styled.div`
  background-color: ${themeCssVariables.background.transparent.lighter};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[3]};
  width: 100%;
`;

const StyledHeader = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledTitle = styled.span`
  color: ${themeCssVariables.font.color.primary};
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
`;

const StyledDescription = styled.p`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
  line-height: 1.4;
  margin: 0;
`;

const StyledActions = styled.div`
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
`;

type CredentialRequestResult = {
  requestId?: string;
  url?: string;
  expiresAt?: string;
};

// The model never sees the secret: this card only surfaces the single-use
// link the user opens to enter it.
export const AiChatCredentialRequestCard = ({
  toolPart,
}: {
  toolPart: ToolUIPart | DynamicToolUIPart;
}) => {
  const { t } = useLingui();
  const { theme } = useContext(ThemeContext);
  const { copyToClipboard } = useCopyToClipboard();

  const result = (toolPart.output as { result?: CredentialRequestResult } | null)
    ?.result;

  if (!isDefined(result?.url)) {
    return null;
  }

  const expiresAtLabel = isDefined(result.expiresAt)
    ? new Date(result.expiresAt).toLocaleString()
    : '';

  return (
    <StyledCard>
      <StyledHeader>
        <IconLock size={theme.icon.size.sm} />
        <StyledTitle>{t`Secure credential link`}</StyledTitle>
      </StyledHeader>
      <StyledDescription>
        {expiresAtLabel.length > 0
          ? t`Open this link to enter the credential. It works once and expires at ${expiresAtLabel}.`
          : t`Open this link to enter the credential. It works once.`}
      </StyledDescription>
      <StyledActions>
        <Button
          title={t`Open secure form`}
          variant="primary"
          accent="blue"
          size="small"
          Icon={IconExternalLink}
          onClick={() => {
            window.open(result.url, '_blank', 'noopener,noreferrer');
          }}
        />
        <Button
          title={t`Copy link`}
          variant="secondary"
          accent="blue"
          size="small"
          Icon={IconCopy}
          onClick={() => {
            void copyToClipboard(result.url as string);
          }}
        />
      </StyledActions>
    </StyledCard>
  );
};
