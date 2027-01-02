import { t } from '@lingui/core/macro';
import { styled } from '@linaria/react';
import { isNonEmptyString } from '@sniptt/guards';
import {
  getCandidateConversationStatusDefinition,
  OUTREACH_CONVERSATION_STAGE_LABELS,
} from 'twenty-shared/arx';
import { getLogoUrlFromDomainName } from 'twenty-shared/utils';
import {
  IconArrowRight,
  IconBrandLinkedin,
  IconBriefcase,
  IconBuildingSkyscraper,
  IconCalendar,
  IconDatabase,
  IconClock,
  IconMail,
  IconMap,
  IconMessage,
  IconMessageCircle,
  IconPhone,
  IconProgressCheck,
  IconSettingsAutomation,
  IconSparkles,
  IconUser,
} from 'twenty-ui/icon';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import { type ThemeColor } from 'twenty-ui/theme';

import {
  OutreachLinkCell,
  OutreachRecordChipCell,
  OutreachRelativeDateCell,
  OutreachTagCell,
  OutreachTextCell,
} from '@/outreach-home/components/record-table/OutreachRecordTableCells';
import { type OutreachRecordCard } from '@/outreach-home/components/record-table/OutreachRecordCardList';
import { type OutreachRecordTableColumn } from '@/outreach-home/components/record-table/OutreachRecordTable';
import {
  OUTREACH_STAGE_LABELS,
  WORKFLOW_RUN_STATUS_LABELS,
} from '@/outreach-home/constants/outreach-stages';
import {
  type OutreachCompanyRow,
  type OutreachPersonRow,
} from '@/outreach-home/types/outreach-home.types';
import {
  getOutreachConversationStageTagColor,
  getOutreachStageTagColor,
  getWorkflowRunStatusTagColor,
} from '@/outreach-home/utils/outreachTagColors';
import { resolveOutreachPersonSourceLabel } from '@/outreach-home/utils/resolveOutreachPersonSourceLabel';
import { REACT_APP_SERVER_BASE_URL } from '~/config';

const StyledContactIcons = styled.span`
  align-items: center;
  color: ${themeCssVariables.font.color.secondary};
  display: inline-flex;
  flex-shrink: 0;
  gap: ${themeCssVariables.spacing[1]};

  > span {
    display: flex;
  }
`;

// messagesExchanged is a "[time] Sender: text" transcript, one line per message
const getTranscriptLines = (person: OutreachPersonRow): string[] =>
  (person.messagesExchanged ?? '')
    .split('\n')
    .filter((line) => line.trim().length > 0);

const getLatestMessage = (person: OutreachPersonRow): string => {
  if (isNonEmptyString(person.lastInboundCopy)) {
    return person.lastInboundCopy;
  }

  const lastLine = getTranscriptLines(person).at(-1) ?? '';

  return lastLine.replace(/^\[[^\]]*\]\s*/, '');
};

const getConversationStageLabel = (person: OutreachPersonRow) => {
  const conversationStage = person.outreachConversationStage;

  if (!isNonEmptyString(conversationStage) || conversationStage === 'NONE') {
    return '';
  }

  return (
    OUTREACH_CONVERSATION_STAGE_LABELS[
      conversationStage as keyof typeof OUTREACH_CONVERSATION_STAGE_LABELS
    ] ?? conversationStage
  );
};

const getStageLabel = (person: OutreachPersonRow) =>
  person.isInOutreachSequence === true
    ? (OUTREACH_STAGE_LABELS[person.stage] ?? person.stage)
    : '';

const getChatStatus = (person: OutreachPersonRow) => {
  const definition = getCandidateConversationStatusDefinition(
    person.candConversationStatus,
  );

  return {
    label: definition?.label ?? '',
    color: (definition?.color ?? 'gray') as ThemeColor,
    isStarted: definition !== null && definition.group !== 'not_started',
  };
};

const getRunStatusLabel = (person: OutreachPersonRow) =>
  isNonEmptyString(person.workflowRunStatus)
    ? (WORKFLOW_RUN_STATUS_LABELS[person.workflowRunStatus] ??
      person.workflowRunStatus)
    : '';

export const getOutreachPeopleTableColumns = ({
  companiesByTabId,
  ownerNameByCandidateId = {},
  onOpenPerson,
}: {
  companiesByTabId: Record<string, OutreachCompanyRow>;
  ownerNameByCandidateId?: Record<string, string>;
  onOpenPerson: (person: OutreachPersonRow) => void;
}): OutreachRecordTableColumn<OutreachPersonRow>[] => [
  {
    id: 'name',
    label: 'Name',
    Icon: IconUser,
    width: 200,
    sortValue: (person) => person.name,
    render: (person) => {
      const hasPhone = isNonEmptyString(person.contactPhone);
      const hasEmail = isNonEmptyString(
        person.contactEmail || person.email.trim(),
      );
      const chatStatus = getChatStatus(person);
      const chatTitle = t`Chat: ${chatStatus.label}`;

      return (
        <OutreachRecordChipCell
          name={person.name}
          avatarType="rounded"
          onClick={() => onOpenPerson(person)}
          rightComponent={
            (hasPhone || hasEmail || chatStatus.isStarted) && (
              <StyledContactIcons>
                {hasPhone && (
                  <span
                    role="img"
                    aria-label={t`Phone number available`}
                    title={t`Phone number available`}
                  >
                    <IconPhone size={12} aria-hidden="true" />
                  </span>
                )}
                {hasEmail && (
                  <span
                    role="img"
                    aria-label={t`Email address available`}
                    title={t`Email address available`}
                  >
                    <IconMail size={12} aria-hidden="true" />
                  </span>
                )}
                {chatStatus.isStarted && (
                  <span
                    role="img"
                    aria-label={chatTitle}
                    title={chatTitle}
                    style={{
                      color: themeCssVariables.tag.text[chatStatus.color],
                    }}
                  >
                    <IconMessageCircle size={12} aria-hidden="true" />
                  </span>
                )}
              </StyledContactIcons>
            )
          }
        />
      );
    },
  },
  {
    id: 'title',
    label: 'Job title',
    Icon: IconBriefcase,
    width: 180,
    sortValue: (person) => person.title,
    render: (person) => <OutreachTextCell value={person.title} />,
  },
  {
    id: 'company',
    label: 'Company',
    Icon: IconBuildingSkyscraper,
    width: 180,
    sortValue: (person) => person.companyName,
    render: (person) =>
      isNonEmptyString(person.companyName) ? (
        <OutreachRecordChipCell
          name={person.companyName}
          avatarType="squared"
          avatarUrl={getLogoUrlFromDomainName(
            companiesByTabId[person.companyId]?.domain,
            REACT_APP_SERVER_BASE_URL,
          )}
        />
      ) : null,
  },
  // Stage / run / next sit next to identity so CRM progress is not buried
  // behind Owner + Location while discovery Redis rows still say Queued.
  {
    id: 'candConversationStatus',
    label: 'Chat status',
    Icon: IconMessageCircle,
    width: 160,
    sortValue: (person) => getChatStatus(person).label,
    render: (person) => {
      const { label, color } = getChatStatus(person);

      return <OutreachTagCell label={label} color={color} />;
    },
  },
  {
    id: 'stage',
    label: 'Outreach stage',
    Icon: IconProgressCheck,
    width: 170,
    sortValue: getStageLabel,
    render: (person) => (
      <OutreachTagCell
        label={getStageLabel(person)}
        color={getOutreachStageTagColor(person.stage)}
      />
    ),
  },
  {
    id: 'runStatus',
    label: 'Run status',
    Icon: IconSettingsAutomation,
    width: 130,
    sortValue: getRunStatusLabel,
    render: (person) => (
      <OutreachTagCell
        label={getRunStatusLabel(person)}
        color={getWorkflowRunStatusTagColor(person.workflowRunStatus)}
      />
    ),
  },
  {
    id: 'next',
    label: 'Next',
    Icon: IconArrowRight,
    width: 170,
    sortValue: (person) => person.nextStepLabel,
    render: (person) => (
      <OutreachTextCell value={person.nextStepLabel} isMuted />
    ),
  },
  {
    id: 'owner',
    label: 'Owner',
    Icon: IconUser,
    width: 150,
    sortValue: (person) =>
      ownerNameByCandidateId[person.candidateId ?? ''] ?? '',
    render: (person) => (
      <OutreachTextCell
        value={ownerNameByCandidateId[person.candidateId ?? ''] ?? ''}
      />
    ),
  },
  {
    id: 'source',
    label: 'Source',
    Icon: IconDatabase,
    width: 150,
    sortValue: resolveOutreachPersonSourceLabel,
    render: (person) => (
      <OutreachTextCell value={resolveOutreachPersonSourceLabel(person)} />
    ),
  },
  {
    id: 'location',
    label: 'Location',
    Icon: IconMap,
    width: 170,
    sortValue: (person) => person.locationName,
    render: (person) => <OutreachTextCell value={person.locationName} />,
  },
  {
    id: 'intent',
    label: 'Intent',
    Icon: IconSparkles,
    width: 170,
    sortValue: getConversationStageLabel,
    render: (person) => (
      <OutreachTagCell
        label={getConversationStageLabel(person)}
        color={getOutreachConversationStageTagColor(
          person.outreachConversationStage,
        )}
      />
    ),
  },
  {
    id: 'messages',
    label: 'Messages',
    Icon: IconMessage,
    width: 100,
    sortValue: (person) => getTranscriptLines(person).length,
    render: (person) => {
      const messageCount = getTranscriptLines(person).length;

      return messageCount > 0 ? (
        <OutreachTextCell value={String(messageCount)} />
      ) : null;
    },
  },
  {
    id: 'latestMessage',
    label: 'Latest message',
    Icon: IconMessageCircle,
    width: 240,
    sortValue: getLatestMessage,
    render: (person) => (
      <OutreachTextCell value={getLatestMessage(person)} isMuted />
    ),
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    Icon: IconBrandLinkedin,
    width: 150,
    // Also what the CSV export reads; columns without a sortValue are skipped
    sortValue: (person) => person.linkedinUrl,
    render: (person) => <OutreachLinkCell url={person.linkedinUrl} />,
  },
  {
    id: 'createdAt',
    label: 'Added',
    Icon: IconCalendar,
    width: 130,
    valueType: 'date',
    sortValue: (person) => person.createdAt,
    render: (person) => <OutreachRelativeDateCell value={person.createdAt} />,
  },
  {
    id: 'updatedAt',
    label: 'Last update',
    Icon: IconClock,
    width: 130,
    valueType: 'date',
    sortValue: (person) => person.updatedAt,
    render: (person) => <OutreachRelativeDateCell value={person.updatedAt} />,
  },
];

// Phone card: who, where they work, and where the sequence stands
export const getOutreachPersonMobileCard = (
  person: OutreachPersonRow,
): OutreachRecordCard => {
  const intentLabel = getConversationStageLabel(person);
  const chatStatus = getChatStatus(person);
  const latestMessage = getLatestMessage(person);
  const footerText = isNonEmptyString(person.nextStepLabel)
    ? `Next: ${person.nextStepLabel}`
    : latestMessage;

  return {
    title: person.name,
    avatarType: 'rounded',
    subtitle: [person.title, person.companyName]
      .filter((part) => isNonEmptyString(part))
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
    footer:
      isNonEmptyString(intentLabel) || isNonEmptyString(footerText) ? (
        <>
          {isNonEmptyString(intentLabel) && (
            <OutreachTagCell
              label={intentLabel}
              color={getOutreachConversationStageTagColor(
                person.outreachConversationStage,
              )}
            />
          )}
          {isNonEmptyString(footerText) && (
            <OutreachTextCell value={footerText} isMuted />
          )}
        </>
      ) : undefined,
  };
};
