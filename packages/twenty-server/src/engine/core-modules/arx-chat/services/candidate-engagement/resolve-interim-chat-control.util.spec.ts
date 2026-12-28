import { determineActiveChatControl } from './resolve-interim-chat-control.util';

describe('determineActiveChatControl', () => {
  it.each([
    'startChat',
    'startMeetingSchedulingChat',
    'startVideoInterviewChat',
  ])('should run the one chat when %s is on', (field) => {
    expect(
      determineActiveChatControl({ candidateFlags: { [field]: true } }),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should keep answering once an old stage is marked complete', () => {
    expect(
      determineActiveChatControl({
        candidateFlags: { startChat: true, startChatCompleted: true },
      }),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should return null when no chat was started', () => {
    expect(determineActiveChatControl({ candidateFlags: {} })).toBeNull();
  });
});
