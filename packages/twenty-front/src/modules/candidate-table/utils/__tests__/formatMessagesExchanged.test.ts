import {
  formatLastInboundMessage,
  formatMessagesExchanged,
  isAgentInstructionMessage,
  resolveLastChatMessage,
} from '@/candidate-table/utils/formatMessagesExchanged';

describe('formatMessagesExchanged', () => {
  it('formats recruiter and candidate messages in chronological order', () => {
    const formatted = formatMessagesExchanged(
      {
        edges: [
          {
            node: {
              name: 'candidateMessage',
              message: 'Yes, send a deck',
              createdAt: '2026-08-01T11:00:00.000Z',
            },
          },
          {
            node: {
              name: 'botMessage',
              message: 'Hi — are you hiring?',
              createdAt: '2026-08-01T10:00:00.000Z',
            },
          },
        ],
      },
      { outboundSenderFirstName: 'Naresh' },
    );

    expect(formatted).toContain('Naresh: Hi — are you hiring?');
    expect(formatted).toContain('Candidate: Yes, send a deck');
    expect(formatted.indexOf('Hi — are you hiring?')).toBeLessThan(
      formatted.indexOf('Yes, send a deck'),
    );
    expect(formatted).toMatch(/\[\d{1,2}\/\d{1,2}\/\d{2}, \d{1,2}:\d{2}/);
    expect(formatted).not.toMatch(/\d{1,2}:\d{2}:\d{2}/);
  });

  it('falls back to Recruiter when no sender first name is provided', () => {
    const formatted = formatMessagesExchanged({
      edges: [
        {
          node: {
            name: 'botMessage',
            message: 'Hi — are you hiring?',
            createdAt: '2026-08-01T10:00:00.000Z',
          },
        },
      ],
    });

    expect(formatted).toContain('Recruiter: Hi — are you hiring?');
  });

  it('expands unexpanded LinkedIn transcript rows', () => {
    const formatted = formatMessagesExchanged(
      {
        edges: [
          {
            node: {
              name: 'LINKEDIN abc',
              message: 'latest',
              createdAt: '2026-08-01T00:00:00.000Z',
              messageObj: [
                {
                  role: 'assistant',
                  content: 'Hi — are you hiring?',
                  timestamp: '2026-08-01T10:00:00.000Z',
                },
                {
                  role: 'user',
                  content: 'Yes, send a deck',
                  timestamp: '2026-08-01T11:00:00.000Z',
                },
              ],
            },
          },
        ],
      },
      { outboundSenderFirstName: 'Naresh' },
    );

    expect(formatted).toContain('Naresh: Hi — are you hiring?');
    expect(formatted).toContain('Candidate: Yes, send a deck');
  });

  it('labels agent instructions distinctly in the transcript', () => {
    const formatted = formatMessagesExchanged(
      {
        edges: [
          {
            node: {
              name: 'candidateMessage',
              message:
                '[Arxena] The recruiter asked you to tell the candidate: hi',
              createdAt: '2026-08-01T10:00:00.000Z',
            },
          },
        ],
      },
      { outboundSenderFirstName: 'Naresh' },
    );

    expect(formatted).toContain('Agent instruction: [Arxena]');
    expect(formatted).not.toContain('Candidate:');
  });

  it('returns an empty string when there are no messages', () => {
    expect(formatMessagesExchanged({ edges: [] })).toBe('');
    expect(formatMessagesExchanged(undefined)).toBe('');
  });
});

describe('isAgentInstructionMessage', () => {
  it('matches [Arxena] prompts and control keywords', () => {
    expect(
      isAgentInstructionMessage(
        '[Arxena] The recruiter asked you to tell the candidate: hi',
      ),
    ).toBe(true);
    expect(isAgentInstructionMessage('startChat')).toBe(true);
    expect(isAgentInstructionMessage('firstInterviewReminder')).toBe(true);
  });

  it('does not match real candidate messages', () => {
    expect(isAgentInstructionMessage('Yes, 2pm works.')).toBe(false);
    expect(isAgentInstructionMessage('CV Received')).toBe(false);
    expect(isAgentInstructionMessage(undefined)).toBe(false);
  });
});

describe('formatLastInboundMessage', () => {
  it('skips agent instructions when picking the last candidate message', () => {
    expect(
      formatLastInboundMessage({
        edges: [
          {
            node: {
              name: 'candidateMessage',
              message: 'Yes, 2pm works.',
              createdAt: '2026-08-01T10:00:00.000Z',
            },
          },
          {
            node: {
              name: 'candidateMessage',
              message:
                '[Arxena] The recruiter asked you to tell the candidate: hi',
              createdAt: '2026-08-01T11:00:00.000Z',
            },
          },
        ],
      }),
    ).toBe('Yes, 2pm works.');
  });

  it('returns the latest candidate message only', () => {
    expect(
      formatLastInboundMessage({
        edges: [
          {
            node: {
              name: 'botMessage',
              message: 'Hi — are you hiring?',
              createdAt: '2026-08-01T10:00:00.000Z',
            },
          },
          {
            node: {
              name: 'candidateMessage',
              message: 'Yes, send a deck',
              createdAt: '2026-08-01T11:00:00.000Z',
            },
          },
          {
            node: {
              name: 'candidateMessage',
              message: 'Earlier reply',
              createdAt: '2026-08-01T09:00:00.000Z',
            },
          },
        ],
      }),
    ).toBe('Yes, send a deck');
  });
});

describe('resolveLastChatMessage', () => {
  it('should skip agent instructions and do-not-respond markers', () => {
    const node = (name: string, message: string, createdAt: string) => ({
      node: { name, message, createdAt },
    });

    expect(
      resolveLastChatMessage({
        edges: [
          node('botMessage', '#DONTRESPOND#', '2027-01-02T12:00:00Z'),
          node('candidateMessage', '[Arxena] Ask', '2027-01-02T11:00:00Z'),
          node('candidateMessage', 'Sure', '2027-01-02T10:00:00Z'),
          node('botMessage', 'Hello', '2027-01-02T09:00:00Z'),
        ],
      }),
    ).toEqual({
      text: 'Sure',
      isFromCandidate: true,
      at: '2027-01-02T10:00:00Z',
    });
    expect(resolveLastChatMessage(null)).toBeNull();
  });
});
