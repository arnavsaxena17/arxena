import { z } from 'zod';

export const SaveCompaniesToCrmInputZodSchema = z.object({
  projectId: z
    .string()
    .min(1)
    .describe(
      'Project.id from the outreachCommand browsing context. Required.',
    ),
  companyIds: z
    .array(z.string())
    .optional()
    .describe(
      'Ephemeral Companies-tab ids to save (selected rows). Omit to save every row on the tab.',
    ),
});

export type SaveCompaniesToCrmToolInput = z.infer<
  typeof SaveCompaniesToCrmInputZodSchema
>;
