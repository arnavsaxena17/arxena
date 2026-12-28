import { type CandidateInterviewSlot } from 'twenty-shared/arx';

// The readable time is the one to write to the candidate. The chat used to see
// only the exact values, and pasted them into its messages.
export const formatInterviewSlot = ({
  start,
  end,
  timeZone,
}: CandidateInterviewSlot): string => {
  try {
    const readable = new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone,
      timeZoneName: 'short',
    }).formatRange(new Date(start), new Date(end));

    return `${readable} (exact values, for schedule_meeting only: start ${start}, end ${end}, time zone ${timeZone})`;
  } catch {
    return `${start} → ${end} (${timeZone})`;
  }
};
