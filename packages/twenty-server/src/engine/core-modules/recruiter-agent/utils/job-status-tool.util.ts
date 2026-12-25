import { z } from 'zod';

import {
  type JobChoice,
  type ProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

// The same input for the recruiter and the client. Who is asking comes from
// the thread and is never an argument the model can set.
export const getJobStatusSchema = z.object({
  job: z
    .string()
    .optional()
    .describe('The job as the user named it, e.g. "ops head"'),
  projectId: z.string().uuid().optional().describe('The project id, if known'),
});

export const toJobStatusOutput = <
  TStatus extends { job: { name: string; status: ProjectStatus } },
>(
  outcome:
    | { kind: 'status'; status: TStatus }
    | {
        kind: 'choose';
        jobs: JobChoice[];
      }
    | { kind: 'not_found' },
): ToolOutput => {
  if (outcome.kind === 'not_found') {
    return {
      success: false,
      message: 'No such job',
      error: 'No job matches. Ask which job they mean; do not guess.',
    };
  }

  if (outcome.kind === 'choose') {
    return {
      success: true,
      message: `${outcome.jobs.length} jobs match. Ask which one they mean, and give the location (and candidate count if present) so they can tell them apart. No other lookup is needed.`,
      result: { jobs: outcome.jobs },
    };
  }

  return {
    success: true,
    message: `${outcome.status.job.name}: ${outcome.status.job.status}.`,
    result: outcome.status,
  };
};
