import {
  buildStageTransitionPatch,
  DEFAULT_STAGE_TRANSITIONS,
  resolveStageTransitions,
} from 'src/engine/core-modules/recruiter-agent/utils/stage-transitions.util';

describe('stage transitions', () => {
  it('should close startChat when screening completes', () => {
    expect(
      buildStageTransitionPatch('CONVERSATION_CLOSED_TO_BE_CONTACTED'),
    ).toEqual({ startChatCompleted: true });
  });

  it('should close startChat when the candidate asks for a call', () => {
    expect(
      buildStageTransitionPatch('CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT'),
    ).toEqual({ startChatCompleted: true });
  });

  it('should stop the chat on an opt-out', () => {
    expect(buildStageTransitionPatch('CANDIDATE_OPTED_OUT')).toEqual({
      startChatCompleted: true,
      stopChat: true,
      wakeUps: [],
    });
  });

  it('should move nothing for a status the table does not mention', () => {
    expect(buildStageTransitionPatch('CANDIDATE_IS_KEEN_TO_CHAT')).toBeNull();
  });

  it('should let a project override one rule without losing the rest', () => {
    const transitions = resolveStageTransitions([
      { when: 'CANDIDATE_IS_KEEN_TO_CHAT', completes: 'startChat' },
    ]);

    expect(
      transitions.find((entry) => entry.when === 'CANDIDATE_IS_KEEN_TO_CHAT'),
    ).toBeDefined();
    expect(
      transitions.find(
        (entry) => entry.when === 'CONVERSATION_CLOSED_TO_BE_CONTACTED',
      ),
    ).toBeDefined();
  });

  it('should fall back to the default table for a malformed override', () => {
    expect(resolveStageTransitions('nonsense')).toEqual(
      DEFAULT_STAGE_TRANSITIONS,
    );
  });
});
