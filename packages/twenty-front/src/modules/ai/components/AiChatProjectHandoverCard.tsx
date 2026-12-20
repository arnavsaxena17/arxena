import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { type DynamicToolUIPart, type ToolUIPart } from 'ai';
import { useContext } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { IconArrowRight, IconBriefcase } from 'twenty-ui/icon';
import { Button } from 'twenty-ui/input';
import { ThemeContext, themeCssVariables } from 'twenty-ui/theme-constants';

import { useContinueInProjectThread } from '@/ai/hooks/useContinueInProjectThread';
import { getProjectHandoverResult } from '@/ai/utils/getProjectHandoverResult';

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

export const AiChatProjectHandoverCard = ({
  toolPart,
}: {
  toolPart: ToolUIPart | DynamicToolUIPart;
}) => {
  const { t } = useLingui();
  const { theme } = useContext(ThemeContext);
  const { continueInProjectThread } = useContinueInProjectThread();

  const handover = getProjectHandoverResult(toolPart);

  if (!isDefined(handover)) {
    return null;
  }

  const projectLabel = handover.projectLabel;

  return (
    <StyledCard>
      <StyledHeader>
        <IconBriefcase size={theme.icon.size.sm} />
        <StyledTitle>{projectLabel}</StyledTitle>
      </StyledHeader>
      <StyledDescription>
        {t`This work continues in the project's own thread, which the WhatsApp agent shares.`}
      </StyledDescription>
      <div>
        <Button
          title={t`Continue in ${projectLabel}`}
          variant="primary"
          accent="blue"
          size="small"
          Icon={IconArrowRight}
          onClick={() =>
            continueInProjectThread({
              threadId: handover.threadId,
              handover: handover.handover,
            })
          }
        />
      </div>
    </StyledCard>
  );
};
