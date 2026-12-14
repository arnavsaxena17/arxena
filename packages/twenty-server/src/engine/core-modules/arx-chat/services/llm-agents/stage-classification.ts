import { ChatCompletionMessageParam } from 'openai/resources';
import { ChatHistoryItem } from 'twenty-shared';
import {
  buildCandidateConversationStatusGlossary,
  CLASSIFIABLE_CANDIDATE_CONVERSATION_STATUS_VALUES,
  type CandidateConversationStatus,
} from 'twenty-shared/arx';
import { z } from 'zod';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { toChatCompletionResponseFormat } from 'src/engine/core-modules/llm-chat-model/utils/to-chat-completion-response-format.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

const conversationStageSchema = z.object({
  stageOfTheConversation: z.enum(
    CLASSIFIABLE_CANDIDATE_CONVERSATION_STATUS_VALUES,
  ),
});

// Project prompts were copied onto each project with the status list of the
// time. This section is generated from the shared list, so new statuses reach
// every project without rewriting stored prompts.
const STATUS_LIST_SECTION = `

## Status list (authoritative)
This list replaces any status list above. Return exactly one of these values. Where rules above disagree with a description here, the description here wins.

${buildCandidateConversationStatusGlossary({ classifiableOnly: true })}

Priority when several fit: CANDIDATE_OPTED_OUT > WRONG_CONTACT > CANDIDATE_DECLINED_OPPORTUNITY > CANDIDATE_SALARY_OUT_OF_RANGE > CANDIDATE_REFUSES_TO_RELOCATE > INTERVIEW_RESCHEDULE_REQUESTED > INTERVIEW_SCHEDULED > CANDIDATE_HAS_QUESTION_FOR_RECRUITER > CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT > CONVERSATION_CLOSED_TO_BE_CONTACTED > the rest.`;

export class StageWiseClassification {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {}

  async getChatPromptFromWorksPageMember(
    _currentWorkspaceMemberId: any,
    _apiToken: string,
  ) {
    throw new Error(
      'Workspace-member prompts were folded into project.prompts; look up the prompt on the project instead.',
    );
  }

  async getChatStageFromChatHistory(
    messages: any,
    candidateId: string,
    projectId: string,
    apiToken: string,
  ): Promise<CandidateConversationStatus | null> {
    // const stagePrompt = await new PromptingAgents(this.workspaceQueryService).getStagePrompt();
    console.log('Getting stage from projectIdy:::', projectId);
    console.log('Getting stage from candidateId:::', candidateId);
    const localStagePrompt = await new PromptingAgents(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getPromptByProjectIdAndName(
      projectId,
      'PROMPT_FOR_CHAT_CLASSIFICATION',
      apiToken,
    );

    const mostRecentMessageArr: ChatHistoryItem[] = new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getMostRecentMessageFromMessagesList(messages);

    function generateHumanReadableConversation(
      messages: ChatHistoryItem[],
    ): string {
      return messages
        .slice(2)
        .map((message) => {
          const role = message.role === 'user' ? 'Candidate' : 'Recruiter';

          return `${role}: ${message?.content}`;
        })
        .join('\n\n');
    }
    const humanReadableConversation =
      generateHumanReadableConversation(mostRecentMessageArr);

    // mostRecentMessageArr[0] = { role: 'system', content: stagePrompt };
    const messagesToLLM: ChatCompletionMessageParam[] = [
      {
        role: 'system',
        content: `${localStagePrompt ?? ''}${STATUS_LIST_SECTION}`,
      },
      {
        role: 'user',
        content: humanReadableConversation,
      },
    ];

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const chatClient =
      await this.workspaceQueryService.getWorkspaceChatCompletionClient(
        workspaceId,
      );

    if (!chatClient) {
      console.error(
        'No chat-completions provider is configured for this workspace; skipping stage classification',
      );

      return null;
    }

    try {
      const completion = await chatClient.client.chat.completions.create({
        model: chatClient.model,
        messages: messagesToLLM,
        response_format: toChatCompletionResponseFormat(
          conversationStageSchema,
          'conversationStage',
          chatClient.supportsStructuredOutputs,
        ),
        ...chatClient.reasoningParams,
      });

      if (!completion || !completion.choices || !completion.choices[0]) {
        console.error('Invalid completion response from OpenAI');
        return null;
      }

      const content = completion.choices[0].message.content;

      if (!content) {
        console.log('No content in completion response');
        return null;
      }

      try {
        // A failed or empty classification returns null so the stored status
        // is kept; it used to reset the candidate to "No Conversation"
        const conversationStage = JSON.parse(content) as {
          stageOfTheConversation: CandidateConversationStatus;
        };

        if (conversationStage && conversationStage.stageOfTheConversation) {
          console.log(
            'This is the stage that is arrived at:::',
            conversationStage.stageOfTheConversation,
          );

          return conversationStage.stageOfTheConversation;
        } else {
          console.log('Invalid conversation stage structure');
          return null;
        }
      } catch (parseError) {
        console.error('Error parsing conversation stage JSON:', parseError);
        return null;
      }
    } catch (error) {
      console.error(
        'Error calling OpenAI API for stage classification:',
        error,
      );
      return null;
    }
  }
}
