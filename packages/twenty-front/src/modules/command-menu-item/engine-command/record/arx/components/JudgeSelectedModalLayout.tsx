import { styled } from '@linaria/react';
import { type ReactNode } from 'react';
import { IconX } from 'twenty-ui/icon';
import { LightIconButton } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import { H1Title, H1TitleFontColor } from 'twenty-ui/typography';

import { ModalStatefulWrapper } from '@/ui/layout/modal/components/ModalStatefulWrapper';

const StyledLayout = styled.div`
  display: flex;
  flex-direction: column;
  max-height: 85dvh;
  min-height: 0;
`;

const StyledHeader = styled.div`
  align-items: flex-start;
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  display: flex;
  gap: ${themeCssVariables.spacing[3]};
  justify-content: space-between;
  padding: ${themeCssVariables.spacing[4]} ${themeCssVariables.spacing[5]};

  h2 {
    margin: 0;
  }
`;

const StyledHeaderText = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
  min-width: 0;
`;

const StyledSubtitle = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledBody = styled.div`
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[5]};
  min-height: 0;
  overflow-y: auto;
  padding: ${themeCssVariables.spacing[5]};
`;

const StyledFooter = styled.div`
  align-items: center;
  border-top: 1px solid ${themeCssVariables.border.color.light};
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: space-between;
  padding: ${themeCssVariables.spacing[3]} ${themeCssVariables.spacing[5]};
`;

const StyledFooterNote = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledFooterActions = styled.div`
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  margin-left: auto;
`;

type JudgeSelectedModalLayoutProps = {
  modalInstanceId: string;
  title: string;
  subtitle?: ReactNode;
  footerNote?: ReactNode;
  actions: ReactNode;
  onClose: () => void;
  onEnter?: () => void;
  children: ReactNode;
};

// Wide modal with a fixed header and footer so the action buttons stay in
// view while the requirement, criteria and prompts scroll
export const JudgeSelectedModalLayout = ({
  modalInstanceId,
  title,
  subtitle,
  footerNote,
  actions,
  onClose,
  onEnter,
  children,
}: JudgeSelectedModalLayoutProps) => (
  <ModalStatefulWrapper
    modalInstanceId={modalInstanceId}
    size="large"
    padding="none"
    isClosable
    onClose={onClose}
    onEnter={onEnter}
    overlay="dark"
    dataGloballyPreventClickOutside
    renderInDocumentBody
  >
    <StyledLayout>
      <StyledHeader>
        <StyledHeaderText>
          <H1Title title={title} fontColor={H1TitleFontColor.Primary} />
          {subtitle !== undefined && (
            <StyledSubtitle>{subtitle}</StyledSubtitle>
          )}
        </StyledHeaderText>
        <LightIconButton Icon={IconX} accent="tertiary" onClick={onClose} />
      </StyledHeader>
      <StyledBody>{children}</StyledBody>
      <StyledFooter>
        {footerNote !== undefined && (
          <StyledFooterNote>{footerNote}</StyledFooterNote>
        )}
        <StyledFooterActions>{actions}</StyledFooterActions>
      </StyledFooter>
    </StyledLayout>
  </ModalStatefulWrapper>
);
