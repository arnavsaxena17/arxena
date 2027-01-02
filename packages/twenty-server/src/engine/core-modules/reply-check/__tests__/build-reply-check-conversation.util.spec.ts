import { buildReplyCheckConversation } from 'src/engine/core-modules/reply-check/utils/build-reply-check-conversation.util';

describe('buildReplyCheckConversation', () => {
  it('should label who said what and leave out what the person never saw', () => {
    expect(
      buildReplyCheckConversation([
        { role: 'system', content: 'PROMPT' },
        { role: 'user', content: 'startChat' },
        {
          role: 'assistant',
          content: 'Hi, a role for you\n\n— Send failed: not configured',
        },
        { role: 'assistant', content: 'Hello, is this a good time?' },
        { role: 'user', content: 'Yes' },
        {
          role: 'assistant',
          content: 'Let me share the file',
          tool_calls: [{ id: 'a' }],
        },
        { role: 'tool', content: 'shared' },
        { role: 'assistant', content: '[JD shared: role.pdf]' },
        { role: 'assistant', content: '#DONTRESPOND#' },
        {
          role: 'user',
          content: '[Arxena] Ask once, or answer #DONTRESPOND#',
        },
      ]),
    ).toEqual([
      { from: 'recruiter_instruction', text: 'startChat' },
      { from: 'us', text: 'Hello, is this a good time?' },
      { from: 'them', text: 'Yes' },
      { from: 'attachment', text: '[JD shared: role.pdf]' },
      {
        from: 'recruiter_instruction',
        text: '[Arxena] Ask once, or answer #DONTRESPOND#',
      },
    ]);
  });
});
