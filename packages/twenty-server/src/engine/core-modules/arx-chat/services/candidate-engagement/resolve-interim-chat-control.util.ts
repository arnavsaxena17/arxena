import {
  CANDIDATE_CHAT_START_CONTROL_FIELDS,
  type CandidateChatStartControlField,
  type CandidateWithFlags,
  type ChatControlsObjType,
  type chatControlType,
  getCandidateChatControlValue,
  isChatControlCompleted,
} from 'twenty-shared';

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
      chatControlType: requestedChatControlType as chatControlType,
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
      return { chatControlType: chatControlTypeValue as chatControlType };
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
      return { chatControlType: nextStage as chatControlType };
    }
  }

  return null;
};
