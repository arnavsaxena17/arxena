import {
  ChatCompletionAssistantMessageParam,
  ChatCompletionMessage,
  ChatCompletionMessageParam,
  ChatCompletionSystemMessageParam,
  ChatCompletionToolMessageParam,
  ChatCompletionUserMessageParam,
} from 'openai/resources';
import {
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  Project,
} from 'twenty-shared';

import { CandidateEngagementArx } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement';
import { ChatControls } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/chat-controls';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { HumanLikeLLM } from 'src/engine/core-modules/arx-chat/services/llm-agents/human-or-bot-classification';
import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { type CandidateChatSendOutcome } from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

// import { Transformations } from '../candidate-engagement/transformations';

export class OpenAIArxMultiStepClient {
  constructor(
    private readonly candidate: CandidateNode,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    private readonly calendarEmailService?: CalendarEmailService,
    // private readonly googleContactsQueue: Queue,
  ) {}

  async createCompletion(
    mostRecentMessageArr: ChatHistoryItem[],
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
    isChatEnabled = true,
  ): Promise<CandidateChatSendOutcome> {
    try {
      const newSystemPrompt = await new CandidateEngagementArx(
        this.workspaceQueryService,
        this.staticGraphQLService,
        undefined,
        this.workspaceMemberUnipileService,
        this.calendarEmailService,
      ).getSystemPrompt(this.candidate, candidateJob, chatControl, apiToken);

      if (!newSystemPrompt) {
        console.log('No system prompt was available for this stage.');

        return {
          sent: false,
          reason: 'No system prompt was available for this stage.',
        };
      }
      const updatedMostRecentMessagesBasedOnNewSystemPrompt: ChatHistoryItem[] =
        await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateMostRecentMessagesBasedOnNewSystemPrompt(
          mostRecentMessageArr,
          newSystemPrompt,
        );
      const tools = await new ChatControls(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
        this.calendarEmailService,
      ).getTools(candidateJob, chatControl);
      const responseMessage = await this.getHumanLikeResponseMessageFromLLM(
        updatedMostRecentMessagesBasedOnNewSystemPrompt,
        tools,
        apiToken,
      );

      console.log(
        'BOT_MESSAGE in at::',
        new Date().toString(),
        ' ::: ',
        JSON.stringify(responseMessage),
      );
      if (responseMessage) {
        mostRecentMessageArr.push(responseMessage);
      } else {
        console.log(
          'Response message from get Human LikeResponse Message From LLM is null, so returning as it is',
        );

        return {
          sent: false,
          reason: 'The candidate chat model returned no reply.',
        };
      }

      let toolCallOutcome: CandidateChatSendOutcome | null = null;

      if (responseMessage?.tool_calls && isChatEnabled) {
        const toolCallResult =
          await this.addResponseAndToolCallsToMessageHistory(
            responseMessage,
            candidateJob,
            mostRecentMessageArr,
            chatControl,
            apiToken,
            isChatEnabled,
          );

        mostRecentMessageArr = toolCallResult.messages;
        toolCallOutcome = toolCallResult.outcome;
      }
      console.log(
        'Sending message to candidate from addResponseAndToolCallsToMessageHistory_stage1',
        mostRecentMessageArr.slice(-1)[0].content,
      );
      console.log(
        'Message text in stage 1 received based on which we will decide whether to send message or not::',
        mostRecentMessageArr.slice(-1)[0].content,
      );
      // A model that only called send_document writes no text, so the turn
      // would fail with "produced no message" and the lane would retry. Send
      // the caption as the message instead.
      const lastContent = mostRecentMessageArr.slice(-1)[0].content || '';
      const messageText =
        lastContent || this.getDocumentCaption(responseMessage);

      const stageOneOutcome = await new MessagingControls(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
      ).sendWhatsappMessageToCandidate(
        messageText,
        this.candidate,
        candidateJob,
        mostRecentMessageArr,
        'runCandidateFacingAgentsAlongWithToolCalls_stage1',
        chatControl,
        apiToken,
        isChatEnabled,
      );

      // A tool-call follow-up that went out is a sent turn even when the first
      // reply was suppressed
      if (stageOneOutcome.sent || toolCallOutcome?.sent) {
        return { sent: true };
      }

      return stageOneOutcome;
    } catch (error) {
      console.log(
        'There has been an error in runCandidateFacingAgentsAlongWithToolCalls::',
        error,
      );

      return {
        sent: false,
        reason:
          error instanceof Error
            ? error.message
            : 'Error running the candidate chat',
      };
    }
  }

  async getHumanLikeResponseMessageFromLLM(
    mostRecentMessageArr: ChatHistoryItem[],
    tools: any,
    apiToken: string,
  ): Promise<ChatCompletionMessage | null> {
    try {
      console.log('Going to get human like response from llm');
      const MAX_ATTEMPTS = 3;
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const chatClient =
        await this.workspaceQueryService.getWorkspaceChatCompletionClient(
          workspaceId,
        );

      if (!chatClient) {
        console.log(
          'getHumanLikeResponseMessageFromLLM: no chat-completions provider is configured for this workspace; skipping LLM call',
        );

        return null;
      }

      console.log('mostRecentMessageArr:::', mostRecentMessageArr);
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const response = await chatClient.client.chat.completions.create({
          model: chatClient.model,
          messages: this.buildChatCompletionMessages(mostRecentMessageArr),
          tools: tools,
          tool_choice: 'auto',
          ...chatClient.reasoningParams,
        });
        const responseMessage = response.choices[0].message;

        console.log(`Response from attempt ${attempt}:`, response.choices[0]);
        if (!responseMessage.content) {
          console.log('Response Message is mostly null');

          return responseMessage;
        }
        const responseMessageType = await new HumanLikeLLM(
          this.workspaceQueryService,
        ).checkIfResponseMessageSoundsHumanLike(responseMessage, apiToken);

        console.log(
          `Check if this sounds like a human message ${attempt} time:`,
          responseMessageType,
        );
        if (responseMessageType === 'seemsHumanMessage') {
          return responseMessage;
        }
        if (attempt === MAX_ATTEMPTS) {
          console.log(
            'Maximum attempts reached. Returning last response regardless of human-likeness',
          );

          return responseMessage;
        }
        console.log(
          `Attempt ${attempt} produced bot-like response, trying again...`,
        );
      }

      return null; // This line should never be reached due to the for loop structure
    } catch (error) {
      console.log('Error in getHumanLikeResponse:', error);

      return null;
    }
  }

  // The caption the model passed to send_document, used as the message when
  // the model wrote no text of its own.
  private getDocumentCaption(
    responseMessage: ChatCompletionMessage | null | undefined,
  ): string {
    const toolCalls = responseMessage?.tool_calls ?? [];

    for (const toolCall of toolCalls) {
      if (toolCall.function?.name !== 'send_document') {
        continue;
      }

      try {
        const args = JSON.parse(toolCall.function.arguments ?? '{}');

        if (typeof args?.caption === 'string' && args.caption.trim()) {
          return args.caption.trim();
        }
      } catch {
        // malformed arguments: fall through to the default caption
      }
    }

    return toolCalls.some((toolCall) => toolCall.function?.name === 'send_document')
      ? 'Sharing the document'
      : '';
  }

  async addResponseAndToolCallsToMessageHistory(
    responseMessage: ChatCompletionMessage,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
    isChatEnabled = true,
  ): Promise<{
    messages: ChatHistoryItem[];
    outcome: CandidateChatSendOutcome | null;
  }> {
    try {
      const toolCalls = responseMessage?.tool_calls;

      console.log(
        'We have made a total of ',
        toolCalls?.length,
        ' tool calls in current chatResponseMessage',
      );
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const chatClient =
        await this.workspaceQueryService.getWorkspaceChatCompletionClient(
          workspaceId,
        );

      if (!chatClient) {
        console.log(
          'addResponseAndToolCallsToMessageHistory: no chat-completions provider is configured for this workspace; skipping tool-call follow-up',
        );

        return { messages: mostRecentMessageArr, outcome: null };
      }

      if (toolCalls) {
        for (const toolCall of toolCalls) {
          const functionName = toolCall.function.name;

          console.log('Function name is:', functionName);
          const availableFunctions = new ToolCallingAgents(
            this.workspaceQueryService,
            this.staticGraphQLService,
            this.workspaceMemberUnipileService,
            this.calendarEmailService,
          ).getAvailableFunctions(candidateJob, apiToken);
          const functionToCall = Object.hasOwn(availableFunctions, functionName)
            ? availableFunctions[
                functionName as keyof typeof availableFunctions
              ]
            : undefined;

          // A model can name a tool that is not registered for this stage; a
          // thrown TypeError would fail the whole turn, so answer the call with
          // a message instead
          if (typeof functionToCall !== 'function') {
            mostRecentMessageArr.push({
              tool_call_id: toolCall.id,
              role: 'tool',
              name: functionName,
              content: `The tool "${functionName}" is not available here. Answer the candidate without it.`,
            });
            continue;
          }

          const functionArgs = JSON.parse(toolCall.function.arguments);
          const responseFromFunction = await functionToCall(
            functionArgs,
            this.candidate,
            candidateJob,
            chatControl,
            apiToken,
          );

          mostRecentMessageArr.push({
            tool_call_id: toolCall.id,
            role: 'tool',
            name: functionName,
            content: responseFromFunction,
          });
        }
        const tools = await new ChatControls(
          this.workspaceQueryService,
          this.staticGraphQLService,
          this.workspaceMemberUnipileService,
          this.calendarEmailService,
        ).getTools(candidateJob, chatControl);
        const response = await chatClient.client.chat.completions.create({
          model: chatClient.model,
          messages: this.buildChatCompletionMessages(mostRecentMessageArr),
          tools: tools,
          tool_choice: 'auto',
          ...chatClient.reasoningParams,
        });

        console.log(
          'BOT_MESSAGE in runCandidateFacingAgentsAlongWithToolCalls_stage2 :',
          'at::',
          new Date().toString(),
          ' ::: ',
          JSON.stringify(responseMessage),
        );
        mostRecentMessageArr.push(response.choices[0].message);
        const firstStageMessageArr = mostRecentMessageArr.slice(-1);
        let nestedOutcome: CandidateChatSendOutcome | null = null;

        if (response?.choices[0]?.message?.tool_calls) {
          console.log(
            'More Tool Calls inside of the addResponseAndToolCallsToMessageHistory. RECURSION Initiated:::: processorType::',
          );
          const nested = await this.addResponseAndToolCallsToMessageHistory(
            response.choices[0].message,
            candidateJob,
            mostRecentMessageArr,
            chatControl,
            apiToken,
            isChatEnabled,
          );

          mostRecentMessageArr = nested.messages;
          nestedOutcome = nested.outcome;
        } else {
          console.log(
            'No Tool Calls received this in sub-response of the big response::',
          );
        }
        const messageArr_stage2 = mostRecentMessageArr.slice(-1);

        if (messageArr_stage2[0].content != firstStageMessageArr[0].content) {
          console.log(
            'Sending message to candidate from addResponseAndToolCallsToMessageHistory_stage2',
            messageArr_stage2,
          );
          const stageTwoOutcome = await new MessagingControls(
            this.workspaceQueryService,
            this.staticGraphQLService,
            this.workspaceMemberUnipileService,
          ).sendWhatsappMessageToCandidate(
            response?.choices[0]?.message?.content ||
              this.getDocumentCaption(responseMessage),
            this.candidate,
            candidateJob,
            messageArr_stage2,
            'addResponseAndToolCallsToMessageHistory_stage2',
            chatControl,
            apiToken,
            isChatEnabled,
          );

          return {
            messages: mostRecentMessageArr,
            outcome: stageTwoOutcome.sent
              ? stageTwoOutcome
              : (nestedOutcome ?? stageTwoOutcome),
          };
        } else {
          console.log(
            'The message we tried to send but sending is is ::',
            messageArr_stage2[0].content,
            'processorType',
          );
        }

        return { messages: mostRecentMessageArr, outcome: nestedOutcome };
      } else {
        console.log('No tool calls in response message');
      }

      return { messages: mostRecentMessageArr, outcome: null };
    } catch (error) {
      console.log('Error in addResponseAndToolCallsToMessageHistory:', error);

      return {
        messages: mostRecentMessageArr,
        outcome: {
          sent: false,
          reason:
            error instanceof Error
              ? error.message
              : 'Error running the tool-call follow-up',
        },
      };
    }
  }

  private buildChatCompletionMessages(
    messages: ChatHistoryItem[],
  ): ChatCompletionMessageParam[] {
    return messages.reduce<ChatCompletionMessageParam[]>(
      (accumulator, item) => {
        const role =
          (item?.role?.toLowerCase() as
            | 'system'
            | 'user'
            | 'assistant'
            | 'tool') || 'user';
        const content = this.normalizeMessageContent(item?.content);

        if (role === 'assistant') {
          const assistantMessage: ChatCompletionAssistantMessageParam = {
            role: 'assistant',
            content,
          };

          if (item.tool_calls && item.tool_calls.length > 0) {
            assistantMessage.tool_calls = item.tool_calls;
          }

          accumulator.push(assistantMessage);
          return accumulator;
        }

        if (role === 'system') {
          const systemMessage: ChatCompletionSystemMessageParam = {
            role: 'system',
            content,
          };

          accumulator.push(systemMessage);
          return accumulator;
        }

        if (role === 'tool') {
          if (!item.tool_call_id) {
            console.warn(
              'Skipping tool message without tool_call_id in buildChatCompletionMessages',
              item,
            );

            return accumulator;
          }

          const toolMessage: ChatCompletionToolMessageParam = {
            role: 'tool',
            content,
            tool_call_id: item.tool_call_id,
          };

          accumulator.push(toolMessage);
          return accumulator;
        }

        const userMessage: ChatCompletionUserMessageParam = {
          role: 'user',
          content,
        };

        accumulator.push(userMessage);
        return accumulator;
      },
      [],
    );
  }

  private normalizeMessageContent(content: ChatHistoryItem['content']): string {
    if (content === null || content === undefined) {
      return '[message unavailable]';
    }

    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') {
            return part;
          }

          if (part && typeof part === 'object') {
            try {
              return JSON.stringify(part);
            } catch (error) {
              return String(part);
            }
          }

          return String(part ?? '');
        })
        .join('\n');
    }

    if (typeof content === 'object') {
      try {
        return JSON.stringify(content);
      } catch (error) {
        return String(content);
      }
    }

    return String(content);
  }
}
