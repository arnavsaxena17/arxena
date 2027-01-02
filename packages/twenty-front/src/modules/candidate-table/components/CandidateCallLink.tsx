import { t } from '@lingui/core/macro';
import { styled } from '@linaria/react';
import { IconPhone } from 'twenty-ui/icon';
import { themeCssVariables } from 'twenty-ui/theme-constants';

const StyledCallLink = styled.a`
  align-items: center;
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.rounded};
  color: ${themeCssVariables.color.green};
  display: flex;
  flex-shrink: 0;
  height: 44px;
  justify-content: center;
  width: 44px;
`;

type CandidateCallLinkProps = {
  name: string;
  phone: string;
};

export const CandidateCallLink = ({ name, phone }: CandidateCallLinkProps) => (
  <StyledCallLink
    href={`tel:${phone.replace(/[^\d+]/g, '')}`}
    aria-label={t`Call ${name}`}
    onClick={(event) => event.stopPropagation()}
  >
    <IconPhone size={20} aria-hidden="true" />
  </StyledCallLink>
);
