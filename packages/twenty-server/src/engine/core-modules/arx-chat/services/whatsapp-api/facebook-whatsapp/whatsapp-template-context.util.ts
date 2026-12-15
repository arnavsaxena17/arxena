export type WhatsappTemplateTimeContext = {
  dayText: string;
  meetingWeekdayDate: string;
  meetingShortDate: string;
};

// The approved templates say "today"/"tomorrow" and a meeting date. Both the
// registry sender and the legacy builder need the same values, so they are
// computed once here.
export const buildWhatsappTemplateTimeContext = (
  now: Date = new Date(),
): WhatsappTemplateTimeContext => {
  const currentISTTime = new Date(
    now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }),
  );
  const currentHour = currentISTTime.getHours();
  const dayText = currentHour < 17 ? 'today' : 'tomorrow';

  const meetingDate = new Date(now);
  meetingDate.setDate(meetingDate.getDate() + 2);
  while (meetingDate.getDay() === 0) {
    meetingDate.setDate(meetingDate.getDate() + 1);
  }

  return {
    dayText,
    meetingWeekdayDate: meetingDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
    meetingShortDate: meetingDate.toLocaleDateString('en-US', {
      day: 'numeric',
      month: 'short',
    }),
  };
};
