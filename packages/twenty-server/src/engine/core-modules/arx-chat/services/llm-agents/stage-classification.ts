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
  // Free text for a closing status, null otherwise
  rejectionReason: z.string().nullable(),
});

export type ConversationStageClassification = {
  status: CandidateConversationStatus;
  rejectionReason: string | null;
};

// Project prompts were copied onto each project with the status list of the
// time. This section is generated from the shared list, so new statuses reach
// every project without rewriting stored prompts.
const STATUS_LIST_SECTION = `

## Status list (authoritative)
This list replaces any status list above. Return exactly one of these values. Where rules above disagree with a description here, the description here wins.

${buildCandidateConversationStatusGlossary({ classifiableOnly: true })}

Priority when several fit: CANDIDATE_OPTED_OUT > WRONG_CONTACT > CONVERSATION_CLOSED > INTERVIEW_RESCHEDULE_REQUESTED > INTERVIEW_SCHEDULED > CANDIDATE_HAS_QUESTION_FOR_RECRUITER > CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT > SCREENING_COMPLETE > the rest.

With CONVERSATION_CLOSED, CANDIDATE_OPTED_OUT or WRONG_CONTACT, also write rejectionReason: a detailed explanation in your own words for the recruiter. Give every reason involved, what the candidate actually said (quote the key words), the figures or places mentioned, how they compare with what this project asks for, and anything that could change their mind. State only what the conversation shows. For every other status rejectionReason is null.`;

// The lane seeds a stage with a placeholder user message ("startChat",
// "startMeetingSchedulingChat"). It is not something the candidate said, and
// the classifier read it as a status change.
const PLACEHOLDER_MESSAGES = new Set([
  'startChat',
  'startMeetingSchedulingChat',
  'startVideoInterviewChat',
]);

export const buildHumanReadableConversation = (
  messages: ChatHistoryItem[],
): string =>
  messages
    .slice(2)
    .filter(
      (message) =>
        !PLACEHOLDER_MESSAGES.has(String(message?.content ?? '').trim()),
    )
    .map((message) => {
      const role = message.role === 'user' ? 'Candidate' : 'Recruiter';

      return `${role}: ${message?.content}`;
    })
    .join('\n\n');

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
  ): Promise<ConversationStageClassification | null> {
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
    ).buildChatHistory(messages, candidateId);

    const humanReadableConversation =
      buildHumanReadableConversation(mostRecentMessageArr);

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    // The project's own budget and requirements are the only salary band the
    // classifier may judge against; without them it falls back to a stale
    // hard-coded range and closes in-band candidates.
    let projectContext = '';

    if (workspaceId) {
      try {
        const schema =
          this.workspaceQueryService.getDataSourceSchema(workspaceId);
        const rows = await this.workspaceQueryService.executeWorkspaceRawQuery<
          Array<{
            name: string | null;
            jobLocation: string | null;
            clientRequirements: string | null;
            specificCriteria: string | null;
          }>
        >(
          `SELECT name, "jobLocation", "clientRequirements", "specificCriteria"
           FROM "${schema}"."_project" WHERE id = $1 LIMIT 1`,
          [projectId],
          workspaceId,
        );
        const project = rows[0];

        if (project) {
          projectContext = `

## This project (authoritative for fitment)
Role: ${project.name ?? ''}
Location: ${project.jobLocation ?? ''}
Requirements: ${project.clientRequirements ?? ''}
Instructions: ${project.specificCriteria ?? ''}

Judge salary, location and experience fit ONLY against the requirements above.`;
        }
      } catch (error) {
        console.error('Could not load project context for classification:', error);
      }
    }

    // mostRecentMessageArr[0] = { role: 'system', content: stagePrompt };
    const messagesToLLM: ChatCompletionMessageParam[] = [
      {
        role: 'system',
        content: `${localStagePrompt ?? ''}${projectContext}${STATUS_LIST_SECTION}`,
      },
      {
        role: 'user',
        content: humanReadableConversation,
      },
    ];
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
          rejectionReason?: string | null;
        };

        if (conversationStage && conversationStage.stageOfTheConversation) {
          console.log(
            'This is the stage that is arrived at:::',
            conversationStage.stageOfTheConversation,
          );

          return {
            status: conversationStage.stageOfTheConversation,
            rejectionReason: conversationStage.rejectionReason ?? null,
          };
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
