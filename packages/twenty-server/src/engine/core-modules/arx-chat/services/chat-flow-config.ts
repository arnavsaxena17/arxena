import {
  isWithinCandidateSendWindow,
  resolveCandidateTimeZone,
} from 'src/engine/core-modules/arx-chat/utils/candidate-send-window.util';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import {
  CandidateNode,
  ChatControlsObjType,
  type CandidateFlagFilterSpec,
  chatControlType,
  getCandidateChatControlValue,
  getCandidateFlag,
  getCandidateLastEngagementChatControl,
  isCandidateFlagTrue,
  isChatControlCompleted,
} from 'twenty-shared';

import { TimeManagement } from 'src/engine/core-modules/arx-chat/services/time-management';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';

export interface ChatFlowConfig {
  order: number;
  type: chatControlType;
  filterLogic: (candidate: CandidateNode) => boolean;
  preProcessing?: (
    candidates: CandidateNode[],
    chatControl: ChatControlsObjType,
    apiToken: string,
    workspaceQueryService: WorkspaceQueryService,
  ) => Promise<void>;
  chatFilters: () => CandidateFlagFilterSpec[];
  isEligibleForEngagement: (candidate: CandidateNode) => boolean;
  statusUpdate?: {
    isWithinAllowedTime: () => boolean;
    filter: CandidateFlagFilterSpec;
    orderBy?: Array<Record<string, any>>;
  };
  filter: CandidateFlagFilterSpec;
  orderBy: Array<Record<string, any>>;
  templateConfig: {
    defaultTemplate: string;
    messageSetup: (isFirstMessage: boolean) => {
      whatsappTemplate: string;
      requiresSystemPrompt: boolean;
      userContent: string;
    };
  };
}

export class ChatFlowConfigBuilder {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {}

  baseTemplateConfig = {
    defaultTemplate: 'application03_any_source_passive_chat_any',
    messageSetup: (isFirstMessage: boolean, chatType: string) => ({
      whatsappTemplate: 'application03_any_source_passive_chat_any',
      requiresSystemPrompt: isFirstMessage,
      userContent: chatType,
    }),
  };

  private baseFilters: CandidateFlagFilterSpec = { stopChat: { eq: false } };

  private getOrderNumber(
    type: chatControlType,
    chatFlowOrder: chatControlType[],
  ): number {
    return chatFlowOrder.indexOf(type) + 1;
  }

  private getStagesByOrder(
    currentOrder: number,
    direction: 'before' | 'after',
    chatFlowOrder: chatControlType[],
  ): string[] {
    const stages = [...chatFlowOrder];
    const currentIndex = currentOrder - 1;

    return direction === 'before'
      ? stages.slice(0, currentIndex)
      : stages.slice(currentIndex + 1);
  }

  baseEngagementChecks = (
    candidate: CandidateNode,
    chatControlTypeValue: chatControlType,
    chatFlowOrder: chatControlType[],
  ) => {
    console.log(
      'These are the base engagement checks for candidate::',
      candidate.name,
      'for chatControlType::',
      chatControlTypeValue,
      'for chatFlowOrder::',
      chatFlowOrder,
    );

    if (!candidate) {
      console.log(
        'Candidate:: Unknown is not eligible for engagement because candidate is null',
      );
      return false;
    }

    console.log('Candidate properties for', candidate.name, ':', {
      project: candidate.project,
      isActive: candidate.project?.isActive,
      startChat: isCandidateFlagTrue(candidate, 'startChat'),
      startChatCompleted: isCandidateFlagTrue(candidate, 'startChatCompleted'),
      chatCount: candidate.chatCount,
      updatedAt: candidate.updatedAt,
    });

    const isActive = candidate.project?.isActive;
    if (!isActive) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because jobs?.isActive is false',
      );
      return false;
    }

    const order = this.getOrderNumber(chatControlTypeValue, chatFlowOrder);
    const previousStages = this.getStagesByOrder(
      order,
      'before',
      chatFlowOrder,
    );
    const nextStages = this.getStagesByOrder(order, 'after', chatFlowOrder);

    const hasCompletedPreviousStages =
      previousStages.length === 0 ||
      previousStages.every((stage) => isChatControlCompleted(candidate, stage));
    if (!hasCompletedPreviousStages) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because hasCompletedPreviousStages is false',
      );
      return false;
    }

    const hasStartedNextStages = nextStages.some((stage) =>
      getCandidateChatControlValue(candidate, stage),
    );
    if (hasStartedNextStages) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because hasStartedNextStages is true',
      );
      return false;
    }

    const isCurrentStageStarted = getCandidateChatControlValue(
      candidate,
      chatControlTypeValue,
    );
    if (!isCurrentStageStarted) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because isCurrentStageStarted is false',
      );
      return false;
    }

    const isCurrentStageCompleted = isChatControlCompleted(
      candidate,
      chatControlTypeValue,
    );
    if (isCurrentStageCompleted) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because isCurrentStageCompleted is true',
      );
      return false;
    }

    const isFirstMessageAfterStartChat =
      chatControlTypeValue === 'startChat' && candidate.chatCount === 1;
    console.log('isFirstMessageAfterStartChat::', isFirstMessageAfterStartChat);

    if (!isFirstMessageAfterStartChat) {
      const lastMessageTime = new Date(candidate.updatedAt).getTime();
      const currentTime = new Date().getTime();
      const timeDifferential =
        TimeManagement.timeDifferentials
          .timeDifferentialinMinutesToCheckTimeDifferentialBetweenlastMessage *
        60 *
        1000;
      const timeDifference = currentTime - lastMessageTime;
      const hasEnoughTimePassedSinceLastMessage =
        timeDifference > timeDifferential;

      console.log('Time calculation details for', candidate.name, ':', {
        lastMessageTime: new Date(lastMessageTime).toISOString(),
        currentTime: new Date(currentTime).toISOString(),
        timeDifferentialMinutes:
          TimeManagement.timeDifferentials
            .timeDifferentialinMinutesToCheckTimeDifferentialBetweenlastMessage,
        timeDifferentialMs: timeDifferential,
        timeDifferenceMs: timeDifference,
        timeDifferenceMinutes: timeDifference / (60 * 1000),
        hasEnoughTimePassedSinceLastMessage,
      });

      if (!hasEnoughTimePassedSinceLastMessage) {
        console.log(
          'Candidate::',
          candidate.name,
          'is not eligible for engagement because hasEnoughTimePassedSinceLastMessage is false',
        );
        return false;
      }
    }

    console.log(
      'Candidate::',
      candidate.name,
      'is eligible for engagement - all checks passed',
    );
    return true;
  };

  createIsEligibleForEngagement = (
    candidate: CandidateNode,
    chatControlTypeValue: chatControlType,
    order: number,
    chatFlowOrder,
  ) => {
    console.log(
      'These are the eligibility checks for candidate::',
      candidate.name,
      'for chatControlType::',
      chatControlTypeValue,
      'for order::',
      order,
      'for chatFlowOrder::',
      chatFlowOrder,
    );

    console.log('Candidate properties at start for', candidate.name, ':', {
      engagementStatus: isCandidateFlagTrue(candidate, 'engagementStatus'),
      startChat: isCandidateFlagTrue(candidate, 'startChat'),
      startChatCompleted: isCandidateFlagTrue(candidate, 'startChatCompleted'),
      chatCount: candidate.chatCount,
      updatedAt: candidate.updatedAt,
      project: candidate.project,
    });

    if (!isCandidateFlagTrue(candidate, 'engagementStatus')) {
      console.log(
        'Candidate::',
        candidate.name,
        'is not eligible for engagement because engagementStatus is false',
      );
      return false;
    }
    console.log(
      'Candidate::',
      candidate.name,
      'is eligible for engagement because engagementStatus is true',
    );
    const currentIndex = chatFlowOrder.indexOf(chatControlTypeValue);

    if (currentIndex === 0) {
      console.log(
        'This is the currentIndex for candidate::',
        candidate.name,
        'is::',
        currentIndex,
      );
      const currentStageStarted = getCandidateChatControlValue(
        candidate,
        chatControlTypeValue,
      );
      console.log(
        'This is the currentStageStarted for candidate::',
        candidate.name,
        'is::',
        currentStageStarted,
      );
      const currentStageCompleted = isChatControlCompleted(
        candidate,
        chatControlTypeValue,
      );
      console.log(
        'This is the currentStageCompleted for candidate::',
        candidate.name,
        'is::',
        currentStageCompleted,
      );
      if (currentStageStarted && !currentStageCompleted) {
        console.log(
          'Candidate::',
          candidate.name,
          'is eligible for engagement because currentStageStarted is true and currentStageCompleted is false',
        );
        const isEligibleForEngagement = this.baseEngagementChecks(
          candidate,
          chatControlTypeValue,
          chatFlowOrder,
        );
        console.log(
          'isEligibleForEngagement for candidate::',
          candidate.name,
          'is::',
          isEligibleForEngagement,
        );
        return isEligibleForEngagement;
      }
      return false;
    } else {
      console.log(
        'This is the currentIndex and it is not 0 for candidate::',
        candidate.name,
        'is::',
        currentIndex,
      );
      console.log(
        'This is the chatFlowOrder for candidate::',
        candidate.name,
        'is::',
        chatFlowOrder,
      );
    }
    if (currentIndex > 0) {
      console.log(
        'This is the currentIndex and it is greater than 0 for candidate::',
        candidate.name,
        'is::',
        currentIndex,
      );
      const previousStages = chatFlowOrder.slice(0, currentIndex);
      console.log(
        'This is the previousStages for candidate::',
        candidate.name,
        'is::',
        previousStages,
      );
      const allPreviousStagesCompleted = previousStages?.every((stage) =>
        isChatControlCompleted(candidate, stage),
      );
      console.log(
        'allPreviousStagesCompleted for candidate::',
        candidate.name,
        'is::',
        allPreviousStagesCompleted,
      );
      const currentStageStarted = getCandidateChatControlValue(
        candidate,
        chatControlTypeValue,
      );
      console.log(
        'This is the currentStageStarted for candidate::',
        candidate.name,
        'is::',
        currentStageStarted,
      );
      const currentStageCompleted = isChatControlCompleted(
        candidate,
        chatControlTypeValue,
      );
      console.log(
        'This is the currentStageCompleted for candidate::',
        candidate.name,
        'is::',
        currentStageCompleted,
      );
      if (candidate.updatedAt) {
        console.log(
          'candidate.updatedAt for candidate::',
          candidate.name,
          'is::',
          candidate.updatedAt,
        );
        // E3: quiet hours in the candidate's zone, not the server's
        const candidateTimeZone = resolveCandidateTimeZone(
          candidate as Parameters<typeof resolveCandidateTimeZone>[0],
        );

        if (
          !isChatSimulationEnabled() &&
          !isWithinCandidateSendWindow({ timeZone: candidateTimeZone })
        ) {
          console.log(
            'Candidate::',
            candidate.name,
            `is not eligible for engagement: it is between 11 PM and 7 AM in ${candidateTimeZone}`,
          );
          return false;
        }
        console.log(
          'Candidate::',
          candidate.name,
          `is eligible for engagement: outside quiet hours in ${candidateTimeZone}`,
        );
        const waitingPeriodInMinutes =
          TimeManagement.timeDifferentials
            .timeDifferentialinMinutesToCheckTimeDifferentialBetweenlastMessage;
        console.log(
          'waitingPeriodInMinutes for candidate::',
          candidate.name,
          'is::',
          waitingPeriodInMinutes,
        );
        const waitTime = waitingPeriodInMinutes * 60 * 1000;
        console.log(
          'waitTime for candidate::',
          candidate.name,
          'is::',
          waitTime,
        );
        const cutoffTime = new Date(Date.now() - waitTime).toISOString();
        console.log(
          'cutoffTime for candidate::',
          candidate.name,
          'is::',
          cutoffTime,
        );

        const candidateUpdatedAtISO = new Date(
          candidate.updatedAt,
        ).toISOString();
        const timeComparison = candidateUpdatedAtISO > cutoffTime;
        const hasMultipleMessages = candidate.chatMessages?.edges?.length !== 1;

        console.log('Time comparison details for', candidate.name, ':', {
          candidateUpdatedAt: candidate.updatedAt,
          candidateUpdatedAtISO,
          cutoffTime,
          timeComparison,
          hasMultipleMessages,
          chatMessagesCount: candidate.chatMessages?.edges?.length,
        });

        if (
          !isChatSimulationEnabled() &&
          timeComparison &&
          hasMultipleMessages
        ) {
          console.log(
            `Waiting period not elapsed for candidate ${candidate.name} for ${chatControlTypeValue}, and last chat control is ${getCandidateLastEngagementChatControl(candidate)} and waiting period is ${waitingPeriodInMinutes} minutes, last updated at ${candidate.updatedAt} and cutoff time is ${cutoffTime}`,
          );
          console.log(
            'Candidate::',
            candidate.name,
            'is not eligible for engagement because waiting period not elapsed',
          );
          return false;
        } else {
          console.log(
            `Waiting period elapsed for candidate ${candidate.name} for ${chatControlTypeValue}`,
          );
          console.log(
            'Candidate::',
            candidate.name,
            'is eligible for engagement because waiting period elapsed',
          );
        }
      } else {
        console.log(
          `Candidate ${candidate.name} does not have updatedAt field`,
        );
        console.log(
          'Candidate::',
          candidate.name,
          'is not eligible for engagement because candidate does not have updatedAt field',
        );
      }
      if (
        allPreviousStagesCompleted &&
        (!currentStageStarted ||
          (currentStageStarted && !currentStageCompleted))
      ) {
        console.log(
          'allPreviousStagesCompleted for candidate::',
          candidate.name,
          'is::',
          allPreviousStagesCompleted,
        );
        console.log(
          'currentStageStarted for candidate::',
          candidate.name,
          'is::',
          currentStageStarted,
        );
        console.log(
          'currentStageCompleted for candidate::',
          candidate.name,
          'is::',
          currentStageCompleted,
        );
        const isEligibleForEngagement = this.baseEngagementChecks(
          candidate,
          chatControlTypeValue,
          chatFlowOrder,
        );
        console.log(
          'isEligibleForEngagement for candidate::',
          candidate.name,
          'is::',
          isEligibleForEngagement,
        );
        return isEligibleForEngagement;
      }
    }

    return false;
  };

  private createFilterLogic(
    currentOrder: number,
    chatFlowOrder: chatControlType[],
  ) {
    return (candidate: CandidateNode) => {
      if (currentOrder === 1) {
        return (
          isCandidateFlagTrue(candidate, 'startChat') &&
          candidate.chatMessages?.edges.length === 0
        );
      }

      const previousStages = this.getStagesByOrder(
        currentOrder,
        'before',
        chatFlowOrder,
      );
      const previousStage = previousStages[previousStages.length - 1];
      const baseConditions =
        isCandidateFlagTrue(candidate, 'startChat') &&
        candidate.chatMessages?.edges.length > 0 &&
        getCandidateLastEngagementChatControl(candidate) === previousStage;
      const hasCompletedPreviousStages = previousStages.every((stage) =>
        getCandidateChatControlValue(candidate, stage),
      );

      return baseConditions && hasCompletedPreviousStages;
    };
  }

  private createChatFilters(
    config: {
      type: chatControlType;
      filter: CandidateFlagFilterSpec;
    },
    chatFlowOrder: chatControlType[],
  ): CandidateFlagFilterSpec[] {
    const currentIndex = chatFlowOrder.indexOf(config.type);

    if (currentIndex > 0) {
      const previousStage = chatFlowOrder[currentIndex - 1];
      const completedKey =
        `${previousStage}Completed` as keyof CandidateFlagFilterSpec;
      const completedFilterKey =
        `${config.type}Completed` as keyof CandidateFlagFilterSpec;

      return [
        {
          stopChat: { eq: false },
          [completedKey]: { eq: true },
          [config.type]: { eq: true },
          [completedFilterKey]: { eq: false },
        },
        {
          stopChat: { eq: false },
          [completedKey]: { eq: true },
          [config.type]: { eq: false },
        },
      ];
    }

    return [{ stopChat: { eq: false }, [config.type]: { eq: true } }];
  }

  createStatusUpdate = (
    order: number,
    type: chatControlType,
    chatFlowOrder: chatControlType[],
  ): ChatFlowConfig['statusUpdate'] => {
    const baseStatusUpdate = {
      // Not called anywhere today; kept on the workspace zone rather than the
      // server clock so it is right if it is wired in
      isWithinAllowedTime: () =>
        isWithinCandidateSendWindow({
          timeZone: resolveCandidateTimeZone(null),
          startHour: 8,
          endHour: 21,
        }),
      filter: {} as CandidateFlagFilterSpec,
      orderBy: [] as Array<Record<string, any>>,
    };
    const currentIndex = chatFlowOrder.indexOf(type);
    const previousStage =
      currentIndex > 0 ? chatFlowOrder[currentIndex - 1] : null;

    if (previousStage) {
      return {
        ...baseStatusUpdate,
        filter: {
          [`${previousStage}Completed`]: { eq: true },
          [type]: { eq: false },
        },
      };
    }
    const futureStages = this.getStagesByOrder(order, 'after', chatFlowOrder);
    const futureStageFilters = Object.fromEntries(
      futureStages.map((stage) => [stage, { eq: false }]),
    );

    if (type === 'startChat') {
      return {
        ...baseStatusUpdate,
        filter: {
          startChat: { eq: true },
          ...futureStageFilters,
        },
        orderBy: [{ position: 'AscNullsFirst' }],
      };
    }
    const previousStages = this.getStagesByOrder(
      order,
      'before',
      chatFlowOrder,
    );
    const previousStageFilters = Object.fromEntries(
      previousStages.map((stage) => [`${stage}Completed`, { eq: true }]),
    );

    return {
      ...baseStatusUpdate,
      filter: {
        ...previousStageFilters,
        ...futureStageFilters,
        [type]: { eq: false },
      },
    };
  };

  private createBaseChatFlowConfig(
    type: chatControlType,
    order: number,
    chatFlowOrder: chatControlType[],
  ): ChatFlowConfig {
    const filter: CandidateFlagFilterSpec = {
      ...this.baseFilters,
      [type]: { eq: true },
    };

    return {
      order,
      type,
      filterLogic: this.createFilterLogic(order, chatFlowOrder),
      filter,
      chatFilters: () =>
        this.createChatFilters({ type, filter }, chatFlowOrder),
      isEligibleForEngagement: (candidate) =>
        this.createIsEligibleForEngagement(
          candidate,
          type,
          order,
          chatFlowOrder,
        ),
      templateConfig: {
        ...this.baseTemplateConfig,
        messageSetup: (isFirstMessage: boolean) =>
          this.baseTemplateConfig.messageSetup(isFirstMessage, type),
      },
      statusUpdate: this.createStatusUpdate(order, type, chatFlowOrder),
      orderBy: [{ createdAt: 'DESC' }],
    };
  }

  private applySpecificConfig(
    type: chatControlType,
    baseConfig: ChatFlowConfig,
  ): ChatFlowConfig {
    const specificConfigs: Record<
      chatControlType,
      (baseConfig: ChatFlowConfig) => ChatFlowConfig
    > = {
      startChat: (config) => ({ ...config }),
      // The video interview is a tool inside startChat now, so this stage has
      // no preProcessing of its own. It is kept only so a project whose
      // chatFlowOrder still names it keeps working until the fold command
      // rewrites the order.
      startVideoInterviewChat: (config) => ({ ...config }),
      startMeetingSchedulingChat: (config) => ({ ...config }),
      allStartedAndStoppedChats: (config) => config,
    };

    return specificConfigs[type](baseConfig);
  }

  public getDefaultChatFlowOrder(): chatControlType[] {
    return ['startChat'] as const;
  }

  public buildChatFlowConfig(
    chatFlowOrder?: chatControlType[],
  ): Record<chatControlType, ChatFlowConfig> {
    const order = chatFlowOrder || this.getDefaultChatFlowOrder();

    return Object.fromEntries(
      order.map((type) => {
        const orderNum = this.getOrderNumber(type, order);
        const baseConfig = this.createBaseChatFlowConfig(type, orderNum, order);

        return [type, this.applySpecificConfig(type, baseConfig)];
      }),
    ) as Record<chatControlType, ChatFlowConfig>;
  }
}
