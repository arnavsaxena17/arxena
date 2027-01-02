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
  parseCandidateFlags,
  Project,
} from 'twenty-shared';

import { CandidateEngagementArx } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement';
import { ChatControls } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/chat-controls';
import { CandidateEngagementDataUpdateService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement-data-update.service';
import { LANE_TOOL_DEFINITIONS } from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-tool-definitions';
import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { type CandidateChatSendOutcome } from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import { type ReplyAttempt } from 'src/engine/core-modules/reply-check/types/reply-check.type';
import { buildReplyCheckConversation } from 'src/engine/core-modules/reply-check/utils/build-reply-check-conversation.util';
import { getReplyCheck } from 'src/engine/core-modules/reply-check/utils/reply-check-registry.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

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
      ).getSystemPrompt(this.candidate, candidateJob, apiToken);

      if (!newSystemPrompt) {
        console.log('No system prompt was available for this stage.');

        return {
          sent: false,
          reason: 'No system prompt was available for this stage.',
        };
      }
      const systemTurn: ChatHistoryItem = {
        role: 'system',
        content: newSystemPrompt,
      };

      mostRecentMessageArr.unshift(systemTurn);
      const turnStart = mostRecentMessageArr.length;
      const tools = await new ChatControls(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
        this.calendarEmailService,
      ).getTools();
      const responseMessage = await this.getResponseMessageFromLLM(
        mostRecentMessageArr,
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
        console.log('The candidate chat model returned no reply');

        return {
          sent: false,
          reason: 'The candidate chat model returned no reply.',
        };
      }

      const sendTurn = (text: string) =>
        new MessagingControls(
          this.workspaceQueryService,
          this.staticGraphQLService,
          this.workspaceMemberUnipileService,
        ).sendWhatsappMessageToCandidate(
          text,
          this.candidate,
          candidateJob,
          [systemTurn, ...mostRecentMessageArr.slice(turnStart)],
          'createCompletion',
          chatControl,
          apiToken,
          isChatEnabled,
        );

      if (responseMessage.tool_calls && isChatEnabled) {
        try {
          await this.runToolCalls(
            responseMessage,
            candidateJob,
            mostRecentMessageArr,
            chatControl,
            apiToken,
          );
        } catch (error) {
          // The tools already ran, so record them without messaging the candidate
          mostRecentMessageArr.push({
            role: 'assistant',
            content: '#DONTRESPOND#',
          });
          await sendTurn('#DONTRESPOND#');
          throw error;
        }
      }
      // A model that only called send_document writes no text, so the turn
      // would fail with "produced no message" and the lane would retry. Send
      // the caption as the message instead.
      const lastContent = mostRecentMessageArr.slice(-1)[0].content || '';

      const draft = lastContent || this.getDocumentCaption(responseMessage);
      const replyCheck = isChatEnabled ? getReplyCheck() : null;
      const reply = replyCheck
        ? await replyCheck.improve({
            workspaceId:
              await this.workspaceQueryService.getWorkspaceIdFromToken(
                apiToken,
              ),
            lane: 'candidate',
            draft,
            getConversation: this.captureConversation(mostRecentMessageArr),
            write: (attempt) =>
              this.writeAgain(
                attempt,
                mostRecentMessageArr,
                turnStart,
                tools,
                candidateJob,
                chatControl,
                apiToken,
              ),
          })
        : draft;

      // What is sent and saved is the last turn, not the text passed along
      if (
        reply &&
        !(
          this.endsWithReply(mostRecentMessageArr) &&
          mostRecentMessageArr.at(-1)?.content === reply
        )
      ) {
        this.dropUnsentReply(mostRecentMessageArr);
        mostRecentMessageArr.push({ role: 'assistant', content: reply });
      }

      return await sendTurn(reply);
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

  // The chat answered a candidate without saving where things stand. Asks for
  // that alone; the candidate is sent nothing.
  async recordStatus(
    messages: ChatHistoryItem[],
    candidateJob: Project,
    apiToken: string,
  ): Promise<void> {
    const systemPrompt = await new CandidateEngagementArx(
      this.workspaceQueryService,
      this.staticGraphQLService,
      undefined,
      this.workspaceMemberUnipileService,
      this.calendarEmailService,
    ).getSystemPrompt(this.candidate, candidateJob, apiToken);

    if (!systemPrompt) {
      return;
    }

    const note = parseCandidateFlags(this.candidate.candidateFlags)?.statusNote;
    const response = await this.getResponseMessageFromLLM(
      [
        { role: 'system', content: systemPrompt },
        ...messages,
        {
          role: 'user',
          content: `[Arxena] The candidate's last message was answered, but the status was not saved. Call "set_conversation_status" now with where this conversation stands. It is ${this.candidate.candConversationStatus || 'not set'}${note ? `, with the note "${note}"` : ''}. If that still holds, save the same status again and keep what still matters in the note.`,
        },
      ],
      [LANE_TOOL_DEFINITIONS.set_conversation_status],
      apiToken,
      'required',
    );
    const toolCall = response?.tool_calls?.find(
      (call) => call.function?.name === 'set_conversation_status',
    );

    if (!toolCall) {
      return;
    }

    await new ToolCallingAgents(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
      this.calendarEmailService,
    ).setConversationStatus(
      JSON.parse(toolCall.function.arguments),
      this.candidate,
      apiToken,
    );
  }

  async getResponseMessageFromLLM(
    mostRecentMessageArr: ChatHistoryItem[],
    tools: any,
    apiToken: string,
    toolChoice: 'auto' | 'none' | 'required' = 'auto',
  ): Promise<ChatCompletionMessage | null> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const chatClient =
        await this.workspaceQueryService.getWorkspaceChatCompletionClient(
          workspaceId,
        );

      if (!chatClient) {
        console.log(
          'getResponseMessageFromLLM: no chat-completions provider is configured for this workspace; skipping LLM call',
        );

        return null;
      }

      const response = await chatClient.client.complete({
        model: chatClient.model,
        messages: this.buildChatCompletionMessages(mostRecentMessageArr),
        tools: tools,
        tool_choice: toolChoice,
        ...chatClient.reasoningParams,
      });

      return response.choices[0].message;
    } catch (error) {
      console.log('Error getting the candidate chat reply:', error);
      await new CandidateEngagementDataUpdateService(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).notifyIfCreditsDepleted(
        error,
        apiToken,
        this.candidate?.project?.recruiterId,
      );

      return null;
    }
  }

  // Taken now: the history changes while a check runs in the background
  private captureConversation(messages: ChatHistoryItem[]) {
    const conversation = buildReplyCheckConversation(
      this.endsWithReply(messages) ? messages.slice(0, -1) : messages,
    );

    return () => conversation;
  }

  private endsWithReply(messages: ChatHistoryItem[]): boolean {
    const last = messages.at(-1);

    return last?.role === 'assistant' && !last.tool_calls?.length;
  }

  private dropUnsentReply(messages: ChatHistoryItem[]): void {
    if (this.endsWithReply(messages)) {
      messages.pop();
    }
  }

  // Another try at a reply the check rejected. Only what the tools did is kept
  // in the history: a rejected draft left there is copied by later turns.
  private async writeAgain(
    attempt: ReplyAttempt,
    mostRecentMessageArr: ChatHistoryItem[],
    turnStart: number,
    tools: unknown,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<string> {
    this.dropUnsentReply(mostRecentMessageArr);

    // Leaked tool markup usually is a call that never happened, so the model
    // may still make it. Once a tool has run, nothing may be done twice.
    const mayUseTools = !mostRecentMessageArr
      .slice(turnStart)
      .some(({ role }) => role === 'tool');
    const messages: ChatHistoryItem[] = [
      ...mostRecentMessageArr,
      ...(attempt.kind === 'revise'
        ? [{ role: 'assistant' as const, content: attempt.draft }]
        : []),
      { role: 'user', content: attempt.note },
    ];
    const attemptStart = messages.length;
    const response = await this.getResponseMessageFromLLM(
      messages,
      tools,
      apiToken,
      mayUseTools ? 'auto' : 'none',
    );

    if (!mayUseTools || !response?.tool_calls?.length) {
      return response?.content ?? '';
    }

    messages.push(response);

    try {
      await this.runToolCalls(
        response,
        candidateJob,
        messages,
        chatControl,
        apiToken,
      );

      return String(messages.at(-1)?.content ?? '');
    } finally {
      const added = messages.slice(attemptStart);

      this.dropUnsentReply(added);
      mostRecentMessageArr.push(...added);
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

    return toolCalls.some(
      (toolCall) => toolCall.function?.name === 'send_document',
    )
      ? 'Sharing the document'
      : '';
  }

  // Answers every tool call and asks the model again until it stops calling
  // tools. Appends to mostRecentMessageArr.
  private async runToolCalls(
    responseMessage: ChatCompletionMessage,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<void> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const chatClient =
      await this.workspaceQueryService.getWorkspaceChatCompletionClient(
        workspaceId,
      );

    if (!chatClient) {
      throw new Error('No chat-completions provider is configured');
    }

    const availableFunctions = new ToolCallingAgents(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
      this.calendarEmailService,
    ).getAvailableFunctions(candidateJob, apiToken);
    const tools = await new ChatControls(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
      this.calendarEmailService,
    ).getTools();
    let toolCalls = responseMessage.tool_calls;

    while (toolCalls?.length) {
      for (const toolCall of toolCalls) {
        const functionName = toolCall.function.name;
        let content: string;

        // Providers reject a call that has no result, so an unknown or failed
        // tool is answered too
        try {
          content = Object.hasOwn(availableFunctions, functionName)
            ? await availableFunctions[
                functionName as keyof typeof availableFunctions
              ](
                JSON.parse(toolCall.function.arguments),
                this.candidate,
                candidateJob,
                chatControl,
                apiToken,
              )
            : `The tool "${functionName}" is not available here. Answer the candidate without it.`;
        } catch (error) {
          console.error(`Candidate chat tool ${functionName} failed:`, error);
          content = `The tool "${functionName}" failed. Do not tell the candidate it succeeded.`;
        }

        mostRecentMessageArr.push({
          tool_call_id: toolCall.id,
          role: 'tool',
          name: functionName,
          content,
        });
      }

      const response = await chatClient.client.complete({
        model: chatClient.model,
        messages: this.buildChatCompletionMessages(mostRecentMessageArr),
        tools,
        tool_choice: 'auto',
        ...chatClient.reasoningParams,
      });

      mostRecentMessageArr.push(response.choices[0].message);
      toolCalls = response.choices[0].message.tool_calls;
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
          // A turn that only called tools has no text. Filling it in would show
          // the model bracketed text as its own words, and it copies them.
          const assistantMessage: ChatCompletionAssistantMessageParam = {
            role: 'assistant',
            content: item.tool_calls?.length && !item.content ? null : content,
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
