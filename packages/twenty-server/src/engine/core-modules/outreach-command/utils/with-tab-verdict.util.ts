const VERDICT_KEYS = [
  'fitmentOutcome',
  'fitmentScore',
  'fitmentReason',
  'fitmentStage',
  'fitmentPreviousOutcome',
  'fitmentCriteria',
  'fitmentBreakdown',
  'fitmentSubscores',
];
const STAGES = ['snapshot', 'profile', 'cv', 'conversation'];

const stageRank = (fields: Record<string, unknown> | undefined): number =>
  STAGES.indexOf(String(fields?.fitmentStage ?? ''));

// A saved candidate keeps the verdict it was saved with, or none, while the
// tab row is judged again when the brief changes. The tab's verdict is shown
// unless the CRM one rests on later evidence, such as a CV or a conversation.
export const withTabVerdict = (
  savedFields: Record<string, unknown>,
  tabFields: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  // A rerun search refreshes the Resdex link on the tab row only, and the
  // agent needs the link together with its age
  const crmFields =
    tabFields?.profileLinkReadAt === undefined
      ? savedFields
      : {
          ...savedFields,
          profileUrl: tabFields.profileUrl,
          profileLinkReadAt: tabFields.profileLinkReadAt,
        };

  if (
    tabFields?.fitmentOutcome === undefined ||
    stageRank(crmFields) > stageRank(tabFields)
  ) {
    return crmFields;
  }

  return Object.fromEntries([
    ...Object.entries(crmFields).filter(([key]) => !VERDICT_KEYS.includes(key)),
    ...VERDICT_KEYS.filter((key) => tabFields[key] !== undefined).map((key) => [
      key,
      tabFields[key],
    ]),
  ]);
};
