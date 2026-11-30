import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { type DynamicToolUIPart, type ToolUIPart } from 'ai';
import { useContext } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { IconClockHour8 } from 'twenty-ui/icon';
import { ThemeContext, themeCssVariables } from 'twenty-ui/theme-constants';

const StyledContainer = styled.div`
  align-items: center;
  color: ${themeCssVariables.font.color.tertiary};
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
  padding: ${themeCssVariables.spacing[1]} 0;

  svg {
    flex-shrink: 0;
  }
`;

const StyledMessage = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
`;

// A wait has nobody to answer it, so it only ever shows when it resumes
export const AiChatWaitStatusRenderer = ({
  toolPart,
}: {
  toolPart: ToolUIPart | DynamicToolUIPart;
}) => {
  const { t } = useLingui();
  const { theme } = useContext(ThemeContext);

  const result = (
    toolPart.output as {
      result?: { status?: string; wait?: { resumeAt?: string } };
    } | null
  )?.result;

  if (result?.status !== 'pending') {
    return null;
  }

  const resumeAt = result.wait?.resumeAt;
  const resumeAtLabel = isDefined(resumeAt)
    ? new Date(resumeAt).toLocaleString()
    : '';

  return (
    <StyledContainer>
      <IconClockHour8 size={theme.icon.size.sm} />
      <StyledMessage>
        {resumeAtLabel.length > 0
          ? t`Waiting until ${resumeAtLabel}…`
          : t`Waiting…`}
      </StyledMessage>
    </StyledContainer>
  );
};
