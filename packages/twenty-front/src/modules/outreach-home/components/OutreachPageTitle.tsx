import { styled } from '@linaria/react';
import { isNonEmptyString } from '@sniptt/guards';
import { OverflowingTextWithTooltip } from 'twenty-ui/surfaces';
import { MOBILE_VIEWPORT, themeCssVariables } from 'twenty-ui/theme-constants';

const StyledTitle = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
  min-width: 0;
`;

const StyledPrefix = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  flex-shrink: 0;

  @media (max-width: ${MOBILE_VIEWPORT}px) {
    display: none;
  }
`;

type OutreachPageTitleProps = {
  projectName: string | null;
};

export const OutreachPageTitle = ({ projectName }: OutreachPageTitleProps) => {
  if (!isNonEmptyString(projectName)) {
    return <OverflowingTextWithTooltip text="Outreach" />;
  }

  return (
    <StyledTitle>
      <StyledPrefix>Outreach /</StyledPrefix>
      <OverflowingTextWithTooltip text={projectName} />
    </StyledTitle>
  );
};
