import { t } from '@lingui/core/macro';
import { styled } from '@linaria/react';
import { isNonEmptyString } from '@sniptt/guards';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { CandidateCallLink } from '@/candidate-table/components/CandidateCallLink';
import {
  getUnsavedTemplateName,
  splitMessageFile,
} from '@/candidate-table/utils/chatMessageDisplay';
import {
  getChatStatus,
  getConversationStageLabel,
  getStageLabel,
} from '@/outreach-home/components/record-table/getOutreachPeopleTableColumns';
import { type OutreachRecordCard } from '@/outreach-home/components/record-table/OutreachRecordCardList';
import { OutreachTagCell } from '@/outreach-home/components/record-table/OutreachRecordTableCells';
import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import {
  getOutreachPersonProfileFacts,
  getPreviousEmployers,
} from '@/outreach-home/utils/outreachPersonProfileFacts';
import {
  getOutreachConversationStageTagColor,
  getOutreachStageTagColor,
} from '@/outreach-home/utils/outreachTagColors';
import { beautifyPastDateRelativeToNow } from '~/utils/date-utils';

const StyledDetails = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
  min-width: 0;
`;

const StyledFacts = styled.div`
  color: ${themeCssVariables.font.color.secondary};
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
`;

const StyledClamped = styled.div`
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
`;

const StyledNote = styled.div`
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  border-left: 2px solid ${themeCssVariables.border.color.strong};
  color: ${themeCssVariables.font.color.primary};
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  padding-left: ${themeCssVariables.spacing[2]};
`;

const StyledMessageRow = styled.div`
  align-items: flex-start;
  background: ${themeCssVariables.background.transparent.lighter};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${themeCssVariables.font.color.secondary};
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: space-between;
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[2]};
`;

const StyledSender = styled.span`
  color: ${themeCssVariables.font.color.primary};
  font-weight: ${themeCssVariables.font.weight.medium};
`;

const StyledTime = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  flex-shrink: 0;
`;

const getMessageText = (message: string): string => {
  if (getUnsavedTemplateName(message) !== null) {
    return t`WhatsApp template sent`;
  }

  const { text, file } = splitMessageFile(message);

  return text || file?.name || message;
};

// Phone card: who they are, what is going on, what was said last, and a call
// button, so the list answers "who do I call?" without opening anyone
export const getOutreachPersonMobileCard = (
  person: OutreachPersonRow,
): OutreachRecordCard => {
  const { name, contactPhone, lastMessage } = person;
  const chatStatus = getChatStatus(person);
  const intentLabel = getConversationStageLabel(person);
  const facts = getOutreachPersonProfileFacts(person);
  const previousEmployers = getPreviousEmployers(person).join(', ');
  const nextStep = person.nextStepLabel ?? '';
  const note = isNonEmptyString(person.chatNote)
    ? person.chatNote
    : isNonEmptyString(nextStep)
      ? t`Next: ${nextStep}`
      : '';
  const messageAge = isNonEmptyString(lastMessage?.at)
    ? beautifyPastDateRelativeToNow(lastMessage.at)
    : '';

  return {
    title: name,
    avatarType: 'rounded',
    subtitle: [person.title, person.companyName]
      .filter(isNonEmptyString)
      .join(' · '),
    status: (
      <OutreachTagCell
        label={chatStatus.isStarted ? chatStatus.label : getStageLabel(person)}
        color={
          chatStatus.isStarted
            ? chatStatus.color
            : getOutreachStageTagColor(person.stage)
        }
      />
    ),
    action: isNonEmptyString(contactPhone) ? (
      <CandidateCallLink name={name} phone={contactPhone} />
    ) : undefined,
    footer: (
      <StyledDetails>
        {facts.length > 0 && <StyledFacts>{facts.join(' · ')}</StyledFacts>}
        {isNonEmptyString(previousEmployers) && (
          <StyledClamped>{t`Earlier: ${previousEmployers}`}</StyledClamped>
        )}
        {isNonEmptyString(intentLabel) && (
          <div>
            <OutreachTagCell
              label={intentLabel}
              color={getOutreachConversationStageTagColor(
                person.outreachConversationStage,
              )}
            />
          </div>
        )}
        {isNonEmptyString(note) && <StyledNote>{note}</StyledNote>}
        {lastMessage && (
          <StyledMessageRow>
            <StyledClamped>
              <StyledSender>
                {lastMessage.isFromCandidate ? name.split(' ')[0] : t`You`}:
              </StyledSender>{' '}
              {getMessageText(lastMessage.text)}
            </StyledClamped>
            <StyledTime>{messageAge}</StyledTime>
          </StyledMessageRow>
        )}
      </StyledDetails>
    ),
  };
};
