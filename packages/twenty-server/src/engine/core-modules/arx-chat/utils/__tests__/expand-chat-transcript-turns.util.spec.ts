import { type MessageNode } from 'twenty-shared';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';

import { expandChatTranscriptRows } from '../expand-chat-transcript-turns.util';

const baseRow = {
  id: 'row-1',
  message: 'latest',
  name: 'LINKEDIN abcd1234',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  position: 1,
  whatsappDeliveryStatus: 'sent',
  typeOfMessage: 'linkedin',
  messageObj: [
    {
      role: 'assistant',
      content: 'Hi — are you hiring?',
      id: 'out-1',
      timestamp: '2026-08-01T10:00:00.000Z',
    },
    {
      role: 'user',
      content: 'Yes, send a deck',
      id: 'in-1',
      timestamp: '2026-08-01T11:00:00.000Z',
    },
  ],
};

describe('expandChatTranscriptRows', () => {
  it('expands GTM LinkedIn transcripts into sent and received bubbles', () => {
    const expanded = expandChatTranscriptRows([baseRow]);

    expect(expanded).toHaveLength(2);
    expect(expanded[0]).toMatchObject({
      id: 'out-1',
      message: 'Hi — are you hiring?',
      name: 'botMessage',
      position: 1,
    });
    expect(expanded[1]).toMatchObject({
      id: 'in-1',
      message: 'Yes, send a deck',
      name: 'candidateMessage',
      position: 2,
    });
  });

  it('expands email transcripts the same way so the drawer shows the whole thread', () => {
    const emailRow = {
      ...baseRow,
      id: 'email-row',
      name: 'EMAIL cand1234',
      typeOfMessage: 'email',
    };

    const expanded = expandChatTranscriptRows([emailRow]);

    expect(expanded.map((row) => row.message)).toEqual([
      'Hi — are you hiring?',
      'Yes, send a deck',
    ]);
    expect(expanded.map((row) => row.name)).toEqual([
      'botMessage',
      'candidateMessage',
    ]);
  });

  it('expands rows stored with the CRM channel enum as typeOfMessage', () => {
    const enumRows = [
      { ...baseRow, typeOfMessage: 'LINKEDIN_CONNECT' },
      { ...baseRow, typeOfMessage: 'EMAIL' },
    ];

    expect(expandChatTranscriptRows(enumRows)).toHaveLength(4);
  });

  it('leaves WhatsApp rows unchanged', () => {
    const whatsapp = {
      ...baseRow,
      typeOfMessage: 'whatsapp-unipile',
      name: 'botMessage',
      message: 'Hello',
      messageObj: [{ role: 'assistant', content: 'Hello' }],
    };

    expect(expandChatTranscriptRows([whatsapp])).toEqual([whatsapp]);
  });

  it('leaves single-turn LinkedIn rows from the chat agent unchanged', () => {
    const botRow = { ...baseRow, name: 'botMessage' };

    expect(expandChatTranscriptRows([botRow])).toEqual([botRow]);
  });

  it('hides system notes stored on an outreach thread', () => {
    const withNote = {
      ...baseRow,
      messageObj: [
        ...baseRow.messageObj,
        { role: 'system', content: 'Deck was handed off' },
      ],
    };

    expect(expandChatTranscriptRows([withNote])).toHaveLength(2);
  });
});

describe('FilterCandidates.buildChatHistory', () => {
  const at = (minute: number) =>
    new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
  const toolTurns = [
    { role: 'assistant', content: null, tool_calls: [{ id: 'call-1' }] },
    { role: 'tool', content: 'JD shared', tool_call_id: 'call-1' },
    { role: 'assistant', content: 'first answer' },
  ];
  const row = (overrides: object) => ({
    ...baseRow,
    candidateId: 'candidate-1',
    ...overrides,
  });
  const build = (rows: object[]) =>
    new FilterCandidates({} as never, {} as never).buildChatHistory(
      expandChatTranscriptRows(rows as never[]) as MessageNode[],
      'candidate-1',
    );

  it.each(['LINKEDIN', 'WHATSAPP'])(
    'should interleave %s thread replies with the bot rows in time order',
    (channel) => {
      const history = build([
        row({ name: 'botMessage', createdAt: at(3), messageObj: toolTurns }),
        row({
          name: `${channel} candidat`,
          createdAt: at(1),
          messageObj: [
            { role: 'assistant', content: 'outreach', timestamp: at(1) },
            { role: 'user', content: 'Yes', timestamp: at(2) },
            { role: 'user', content: 'Yes', timestamp: at(5) },
          ],
        }),
      ]);

      expect(history.map(({ content }) => content)).toEqual([
        'outreach',
        'Yes',
        null,
        'JD shared',
        'first answer',
        'Yes',
      ]);
      expect(history.slice(2, 5)).toEqual(toolTurns);
    },
  );

  it('should ignore old snapshots, event rows and other candidates', () => {
    const user = { role: 'user', content: 'hello' };

    expect(
      build([
        row({ name: 'candidateMessage', messageObj: [user] }),
        row({
          name: 'botMessage',
          messageObj: [{ role: 'system', content: 'prompt' }, user],
        }),
        row({ name: 'botMessage', messageObj: { to: 'someone' } }),
        row({
          name: 'candidateMessage',
          candidateId: 'candidate-2',
          messageObj: [user],
        }),
      ]),
    ).toEqual([user]);
  });
});
