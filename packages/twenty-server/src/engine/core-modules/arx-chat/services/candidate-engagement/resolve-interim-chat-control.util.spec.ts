import {
  determineActiveChatControl,
  normalizeChatControlType,
  resolveInterimChatControl,
} from './resolve-interim-chat-control.util';

const CHAT_FLOW_ORDER = ['startChat', 'startMeetingSchedulingChat'];

// The state Rohit Ner was in: screened, slots shared, scheduling stage started
const screenedCandidate = {
  candidateFlags: {
    startChat: true,
    startChatCompleted: false,
    startMeetingSchedulingChat: true,
    startMeetingSchedulingChatCompleted: false,
  },
};

describe('resolveInterimChatControl', () => {
  it('should run the stage the interim prompt names', () => {
    expect(
      resolveInterimChatControl(
        screenedCandidate,
        CHAT_FLOW_ORDER,
        'startMeetingSchedulingChat',
      ),
    ).toEqual({ chatControlType: 'startMeetingSchedulingChat' });
  });

  it('should not fall back to startChat when the prompt names scheduling', () => {
    expect(
      resolveInterimChatControl(
        screenedCandidate,
        CHAT_FLOW_ORDER,
        'startMeetingSchedulingChat',
      )?.chatControlType,
    ).not.toBe('startChat');
  });

  it('should fall back to the first open stage when the prompt names none', () => {
    expect(
      resolveInterimChatControl(screenedCandidate, CHAT_FLOW_ORDER),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should ignore a stage name that is not a chat stage', () => {
    expect(
      resolveInterimChatControl(
        screenedCandidate,
        CHAT_FLOW_ORDER,
        'firstInterviewReminder',
      ),
    ).toEqual({ chatControlType: 'startChat' });
  });
});

describe('determineActiveChatControl', () => {
  it('should return the first started and unfinished stage', () => {
    expect(
      determineActiveChatControl(screenedCandidate, CHAT_FLOW_ORDER),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should move to the next stage once the current one is complete', () => {
    expect(
      determineActiveChatControl(
        {
          candidateFlags: {
            startChat: true,
            startChatCompleted: true,
            startMeetingSchedulingChat: false,
          },
        },
        CHAT_FLOW_ORDER,
      ),
    ).toEqual({ chatControlType: 'startMeetingSchedulingChat' });
  });

  it('should return null when nothing is open', () => {
    expect(
      determineActiveChatControl(
        {
          candidateFlags: {
            startChat: true,
            startChatCompleted: true,
            startMeetingSchedulingChat: true,
            startMeetingSchedulingChatCompleted: true,
          },
        },
        CHAT_FLOW_ORDER,
      ),
    ).toBeNull();
  });
});

describe('the retired video stage', () => {
  it('should resolve a requested video stage to startChat', () => {
    expect(
      resolveInterimChatControl(
        { candidateFlags: {} },
        ['startChat', 'startVideoInterviewChat'],
        'startVideoInterviewChat',
      ),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should resolve a chatFlowOrder that still lists the video stage', () => {
    expect(
      determineActiveChatControl(
        { candidateFlags: { startVideoInterviewChat: true } },
        ['startChat', 'startVideoInterviewChat', 'startMeetingSchedulingChat'],
      ),
    ).toEqual({ chatControlType: 'startChat' });
  });

  it('should leave the other stages alone', () => {
    expect(normalizeChatControlType('startMeetingSchedulingChat')).toBe(
      'startMeetingSchedulingChat',
    );
  });
});
