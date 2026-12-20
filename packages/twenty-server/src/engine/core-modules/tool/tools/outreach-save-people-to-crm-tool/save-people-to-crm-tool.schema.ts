import { z } from 'zod';

import { PEOPLE_TAB_OUTCOMES } from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';

export const SavePeopleToCrmInputZodSchema = z.object({
  projectId: z
    .string()
    .min(1)
    .describe('Project.id whose People tab holds the rows. Required.'),
  rowIds: z
    .array(z.string())
    .optional()
    .describe(
      'People-tab row ids to save (e.g. from read_project_people). Omit to save every row whose judge outcome is in outcomes.',
    ),
  outcomes: z
    .array(z.enum(PEOPLE_TAB_OUTCOMES))
    .optional()
    .describe(
      'Judge outcomes to save when rowIds is omitted. Default ["pass","unknown","unjudged"]: rows the judge failed stay on the tab. Pass ["pass"] for qualified rows only.',
    ),
});

export type SavePeopleToCrmToolInput = z.infer<
  typeof SavePeopleToCrmInputZodSchema
>;
