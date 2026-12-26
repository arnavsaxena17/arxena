// The approved frames that carry any chaser once the 24-hour window has closed.
// The agent writes {{3}}, so a new kind of chaser needs no new template.
//
// Meta approves a utility template only when it is non-promotional and about
// something the person already started. The fixed lines say what that is, so
// keep them specific, and never use a frame for a first contact.
export type ChaserTemplate = {
  name: string;
  body: string;
  // Sample values Meta's reviewers see, in the order of the placeholders
  example: [string, string, string];
};

export type ChaserAudience = 'client' | 'candidate';

export const CHASER_TEMPLATES: Record<ChaserAudience, ChaserTemplate> = {
  client: {
    name: 'client_hiring_request_update',
    body: [
      'Hi {{1}}, this is an update on your open hiring request with us: {{2}}.',
      '{{3}}',
      'Please reply to this message so we can continue with your request.',
    ].join('\n\n'),
    example: [
      'Asha',
      'Plant Head, Pune',
      'We are waiting for the signed copy of the service agreement we sent on Monday. Could you share it here?',
    ],
  },
  candidate: {
    name: 'candidate_application_update',
    body: [
      'Hi {{1}}, this is an update on your ongoing application with us for the role of {{2}}.',
      '{{3}}',
      'Please reply to this message to continue, or tell us if you want to withdraw.',
    ].join('\n\n'),
    example: [
      'Rohit',
      'Plant Head',
      'We are waiting for your updated CV to complete your application. Could you share it here?',
    ],
  },
};
