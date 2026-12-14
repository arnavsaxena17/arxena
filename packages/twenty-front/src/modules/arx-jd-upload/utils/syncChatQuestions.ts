import axios from 'axios';
import { type ParsedJD } from '../types/ParsedJD';

import { REACT_APP_SERVER_BASE_URL } from '~/config';

export const syncChatQuestionsToDatabase = async ({
  parsedJD,
  projectId,
  apiToken,
}: {
  parsedJD: ParsedJD;
  projectId: string;
  apiToken?: string;
}): Promise<void> => {
  const currentQuestions = (parsedJD.chatFlow?.questions ?? [])
    .map((question) => question.trim())
    .filter(Boolean);

  if (!apiToken) {
    return;
  }

  // The plan is the source of truth when there is one: it carries the order,
  // the rubric and the scoring, and the server syncs chatQuestions from it.
  if (parsedJD.screeningPlan) {
    await axios.post(
      `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/screening-plan/save`,
      {
        projectId,
        plan: parsedJD.screeningPlan,
      },
      {
        headers: {
          Authorization: `Bearer ${apiToken}`,
        },
      },
    );

    return;
  }

  if (currentQuestions.length === 0) {
    return;
  }

  await axios.post(
    `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/update-chat-questions`,
    {
      projectId,
      chatQuestions: currentQuestions,
      previousQuestions: parsedJD.existingChatQuestions ?? [],
    },
    {
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    },
  );
};
