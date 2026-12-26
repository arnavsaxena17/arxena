import {
  CANDIDATE_CHAT_START_CONTROL_FIELDS,
  type CandidateChatStartControlField,
  type CandidateWithFlags,
  type ChatControlsObjType,
  type chatControlType,
  getCandidateChatControlValue,
  isChatControlCompleted,
} from 'twenty-shared';

// For a project that does not say which chats it runs
export const DEFAULT_CHAT_FLOW_ORDER: chatControlType[] = ['startChat'];

// The video interview stopped being a stage: it is a tool inside startChat. A
// project whose chatFlowOrder has not been folded yet still names it, and the
// lane no longer has a prompt for it, so it resolves to startChat.
export const normalizeChatControlType = (value: string): chatControlType =>
  value === 'startVideoInterviewChat'
    ? 'startChat'
    : (value as chatControlType);

// An interim prompt names the stage it belongs to. Honouring it is what makes a
// meeting-scheduling turn run the scheduling prompt instead of falling back to
// the first open stage (startChat), which is what a candidate who has already
// been screened would otherwise get.
export const resolveInterimChatControl = (
  candidate: CandidateWithFlags | null | undefined,
  chatFlowOrder: string[],
  requestedChatControlType?: string,
): ChatControlsObjType | null => {
  if (
    requestedChatControlType &&
    CANDIDATE_CHAT_START_CONTROL_FIELDS.includes(
      requestedChatControlType as CandidateChatStartControlField,
    )
  ) {
    return {
      chatControlType: normalizeChatControlType(requestedChatControlType),
    };
  }

  return determineActiveChatControl(candidate, chatFlowOrder);
};

// The first stage that has started and not finished, else the stage after the
// last finished one.
export const determineActiveChatControl = (
  candidate: CandidateWithFlags | null | undefined,
  chatFlowOrder: string[],
): ChatControlsObjType | null => {
  for (const chatControlTypeValue of chatFlowOrder) {
    if (
      getCandidateChatControlValue(candidate, chatControlTypeValue) &&
      !isChatControlCompleted(candidate, chatControlTypeValue)
    ) {
      return {
        chatControlType: normalizeChatControlType(chatControlTypeValue),
      };
    }
  }

  for (let index = 0; index < chatFlowOrder.length - 1; index++) {
    const currentStage = chatFlowOrder[index];
    const nextStage = chatFlowOrder[index + 1];

    const isCurrentStageCompleted = isChatControlCompleted(
      candidate,
      currentStage,
    );
    const hasNextStageStarted = getCandidateChatControlValue(
      candidate,
      nextStage,
    );

    if (isCurrentStageCompleted && !hasNextStageStarted) {
      return { chatControlType: normalizeChatControlType(nextStage) };
    }
  }

  return null;
};
