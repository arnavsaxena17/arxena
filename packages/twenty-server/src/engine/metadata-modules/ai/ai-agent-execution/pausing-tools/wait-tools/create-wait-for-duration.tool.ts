import { z } from 'zod';

import {
  WAIT_FOR_DURATION_TOOL_NAME,
  type PendingWakeUpCondition,
} from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';

export { WAIT_FOR_DURATION_TOOL_NAME };

const MAX_DURATION_IN_MINUTES = 60 * 24 * 365;

export const waitForDurationInputSchema = z.object({
  durationInMinutes: z
    .number()
    .int()
    .positive()
    .max(MAX_DURATION_IN_MINUTES)
    .describe('How long to wait, in minutes (e.g. 1440 for one day).'),
});

export type WaitForDurationInput = z.infer<typeof waitForDurationInputSchema>;

// Only one wait per run: a second one would queue behind the first and the
// model would be resumed twice for the same turn
export type AgentWaitSlot = { isTaken: boolean };

export const buildWaitPendingOutput = ({
  message,
  wait,
}: {
  message: string;
  wait: PendingWakeUpCondition;
}) => ({
  success: true as const,
  message,
  result: { status: 'pending' as const, wait },
});

export const buildSecondWaitRefusalOutput = () => ({
  success: false as const,
  message:
    'A wait is already scheduled for this turn. Only one wait can be scheduled at a time.',
  error:
    'Only one wait can be scheduled per turn. Finish this turn and wait again on the next one.',
});

export const createWaitForDurationTool = (
  waitSlot: AgentWaitSlot,
  options?: {
    // A transport that cannot hold a turn open (WhatsApp) caps the wait, so the
    // reply still lands inside its delivery window
    maxDurationInMinutes?: number;
  },
) => ({
  description:
    'Pause for a while, for example before following up. You continue once the time has passed.',
  inputSchema: waitForDurationInputSchema,
  execute: async ({ durationInMinutes }: WaitForDurationInput) => {
    if (waitSlot.isTaken) {
      return buildSecondWaitRefusalOutput();
    }

    const maxDurationInMinutes = options?.maxDurationInMinutes;

    if (
      isDefined(maxDurationInMinutes) &&
      durationInMinutes > maxDurationInMinutes
    ) {
      return {
        success: false as const,
        message: `A wait on this channel can be at most ${maxDurationInMinutes} minutes. For anything longer, schedule a Task with create_one_task.`,
        error: `durationInMinutes exceeds the ${maxDurationInMinutes}-minute limit for this channel.`,
      };
    }

    waitSlot.isTaken = true;

    const resumeAt = new Date(
      Date.now() + durationInMinutes * 60 * 1000,
    ).toISOString();

    return buildWaitPendingOutput({
      message: `Waiting until ${resumeAt}.`,
      wait: { type: 'TIME', resumeAt },
    });
  },
});
