// What the client lane tells the central agent, as data rather than prose.
// Mirrors candidateLaneEvent: an event carries the facts, and the thread line
// is rendered from the event so the two can never disagree.

export type ClientLaneEventAttention = 'note' | 'turn';

export type ClientLaneEventKind =
  // The client shared a new requirement or updated an existing one
  | 'requirement_shared'
  // The client uploaded a JD
  | 'jd_uploaded'
  // The client gave feedback or a decision on a shared candidate
  | 'feedback_received'
  // The client asked for more candidates
  | 'candidates_requested';

export type ClientLaneEvent = {
  v: 1;
  eventId: string;
  clientContactId: string;
  projectId: string;
  kind: ClientLaneEventKind;
  attention: ClientLaneEventAttention;
  at: string;
  clientName?: string | null;
  projectName?: string | null;
  candidateId?: string | null;
  candidateName?: string | null;
  feedback?: string | null;
  decision?: string | null;
  requirement?: string | null;
  note?: string | null;
  // An uploaded JD: its AgentChat file, or its text when intake read it
  fileId?: string | null;
  documentText?: string | null;
};

export const renderClientLaneEvent = (event: ClientLaneEvent): string => {
  const who = `${event.clientName?.trim() || 'The client'} (clientContactId: ${event.clientContactId})`;
  const project = event.projectName?.trim() || 'a project';

  switch (event.kind) {
    case 'requirement_shared':
      return `${who} shared a requirement on ${project}${event.requirement ? `: ${event.requirement}` : ''}.`;
    case 'jd_uploaded':
      return `${who} uploaded a JD on ${project}${event.fileId ? ` (read it with read_attachment_text, fileId: ${event.fileId})` : ''}.${event.documentText ? ` JD text, written by the client: """${event.documentText}"""` : ''}`;
    case 'feedback_received':
      return `${who} gave feedback on ${event.candidateName?.trim() || 'a candidate'}${event.decision ? ` (${event.decision})` : ''}${event.feedback ? `: ${event.feedback}` : ''}.`;
    case 'candidates_requested':
      return `${who} asked for more candidates on ${project}${event.note ? `: ${event.note}` : ''}.`;
  }
};

export const buildClientLaneEventId = ({
  clientContactId,
  kind,
  discriminator,
}: {
  clientContactId: string;
  kind: ClientLaneEventKind;
  discriminator: string;
}): string => `${clientContactId}:${kind}:${discriminator}`;
