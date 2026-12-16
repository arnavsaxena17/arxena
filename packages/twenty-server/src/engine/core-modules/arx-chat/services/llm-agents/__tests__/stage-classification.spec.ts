import { buildHumanReadableConversation } from 'src/engine/core-modules/arx-chat/services/llm-agents/stage-classification';

// The lane seeds a stage with a placeholder user message. The classifier read
// it as the candidate saying something and flagged false status changes.
describe('buildHumanReadableConversation', () => {
  it('drops the startChat placeholder and keeps real turns', () => {
    const conversation = buildHumanReadableConversation([
      { role: 'system', content: 'prompt' },
      { role: 'assistant', content: 'first message' },
      { role: 'user', content: 'startChat' },
      { role: 'user', content: 'Yes, I am interested' },
    ] as never);

    expect(conversation).not.toContain('startChat');
    expect(conversation).toContain('Candidate: Yes, I am interested');
  });

  it('drops the startMeetingSchedulingChat placeholder', () => {
    const conversation = buildHumanReadableConversation([
      { role: 'system', content: 'prompt' },
      { role: 'assistant', content: 'first message' },
      { role: 'user', content: 'startMeetingSchedulingChat' },
    ] as never);

    expect(conversation).toBe('');
  });
});
