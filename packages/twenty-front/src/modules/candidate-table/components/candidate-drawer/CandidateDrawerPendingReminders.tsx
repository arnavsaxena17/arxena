import { styled } from '@linaria/react';
import { formatDistance } from 'date-fns';
import { useEffect, useState } from 'react';
import { parseCandidateFlags } from 'twenty-shared/arx';
import { type RecordGqlOperationFilter } from 'twenty-shared/types';
import { IconClock } from 'twenty-ui/icon';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { formatDrawerDateTime } from '@/candidate-table/utils/candidateDrawerStatus';
import {
  getAgentReminders,
  getChatReminders,
  sortUpcomingReminders,
  type AgentTaskTarget,
} from '@/candidate-table/utils/pendingBotReminders';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';

// Same pace as the rest of the drawer
const REFRESH_INTERVAL_MS = 30_000;

// shortcut: a project with over 200 open reminders can hide the latest ones,
// move this to a server query if that happens
const MAX_REMINDERS = 200;

const StyledSection = styled.section`
  border: 1px solid ${themeCssVariables.border.color.light};
  border-radius: ${themeCssVariables.border.radius.md};
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
  margin-top: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[3]};
`;

const StyledTitle = styled.div`
  align-items: center;
  color: ${themeCssVariables.font.color.primary};
  display: flex;
  font-weight: ${themeCssVariables.font.weight.medium};
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledReminder = styled.div`
  color: ${themeCssVariables.font.color.primary};
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
  line-height: ${themeCssVariables.text.lineHeight.lg};
  overflow-wrap: anywhere;
  white-space: pre-wrap;
`;

const StyledMeta = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
`;

type CandidateDrawerPendingRemindersProps = {
  candidateId: string;
  projectId: string | null;
  candidateFlags: unknown;
};

export const CandidateDrawerPendingReminders = ({
  candidateId,
  projectId,
  candidateFlags,
}: CandidateDrawerPendingRemindersProps) => {
  const [openedAt] = useState(() => new Date().toISOString());
  const [now, setNow] = useState(() => Date.now());

  const { records, loading, error, refetch } =
    useFindManyRecords<AgentTaskTarget>({
      objectNameSingular: 'taskTarget',
      filter: {
        and: [
          {
            or: [
              { targetCandidateId: { eq: candidateId } },
              ...(projectId === null
                ? []
                : [{ targetProjectId: { eq: projectId } }]),
            ],
          },
          {
            task: {
              status: { eq: 'TODO' },
              dueAt: { gt: openedAt },
              assigneeId: { is: 'NULL' },
              createdBy: { source: { eq: 'AGENT' } },
            },
          },
        ],
      } as RecordGqlOperationFilter,
      recordGqlFields: {
        id: true,
        task: {
          id: true,
          title: true,
          dueAt: true,
          // Without it the server returns taskTargets empty
          deletedAt: true,
          bodyV2: true,
          taskTargets: { id: true, targetCandidateId: true },
        },
      },
      limit: MAX_REMINDERS,
      // The cache cannot match records against a filter on a related record
      fetchPolicy: 'no-cache',
    });

  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
      void refetch().catch(() => undefined);
    }, REFRESH_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [refetch]);

  const isChatStopped = parseCandidateFlags(candidateFlags)?.stopChat === true;
  const reminders = sortUpcomingReminders(
    [
      ...getChatReminders(candidateFlags),
      ...getAgentReminders(records, candidateId),
    ],
    now,
  );

  return (
    <StyledSection aria-label="What the bot plans to do next">
      <StyledTitle>
        <IconClock size={16} />
        What the bot plans to do next
      </StyledTitle>
      {isChatStopped && (
        <StyledMeta>
          The chat is stopped, so the bot will not follow up with this candidate
          on its own.
        </StyledMeta>
      )}
      {reminders.map((reminder) => (
        <StyledReminder key={reminder.id}>
          <StyledMeta>
            {formatDrawerDateTime(reminder.at)} (
            {formatDistance(new Date(reminder.at), now, { addSuffix: true })}) ·{' '}
            {reminder.who}
          </StyledMeta>
          {reminder.text}
        </StyledReminder>
      ))}
      {error !== undefined ? (
        <StyledMeta>Could not load the main agent's reminders.</StyledMeta>
      ) : reminders.length > 0 ? (
        <StyledMeta>
          The bot checks where things stand first, so it may change or skip a
          step.
        </StyledMeta>
      ) : (
        !isChatStopped && (
          <StyledMeta>
            {loading ? 'Loading reminders…' : 'No reminders set.'}
          </StyledMeta>
        )
      )}
    </StyledSection>
  );
};
