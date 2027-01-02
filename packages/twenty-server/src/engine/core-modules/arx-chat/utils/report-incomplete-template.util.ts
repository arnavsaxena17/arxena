import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

export const describeIncompleteTemplate = (
  templateName: string,
  missing: string[],
): string =>
  `Not sent: the WhatsApp template "${templateName}" has no value for ${missing.join(', ')}.`;

// Returns why the message was held, for the failed turn
export const reportIncompleteTemplate = async ({
  workspaceId,
  candidateId,
  templateName,
  missing,
}: {
  workspaceId: string;
  candidateId: string;
  templateName: string;
  missing: string[];
}): Promise<string> => {
  const reason = describeIncompleteTemplate(templateName, missing);

  try {
    await getCandidateLane()?.reportIncompleteTemplate({
      workspaceId,
      candidateId,
      reason,
    });
  } catch (error) {
    // The message stays held either way
    console.error(
      `Could not report an incomplete template for candidate ${candidateId}:`,
      error,
    );
  }

  return reason;
};
