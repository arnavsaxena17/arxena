import { z } from 'zod';

import { registerEvent } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/track';

export const CLIENT_LANE_EVENT = 'Client Lane Event' as const;

export const clientLaneEventSchema = z.strictObject({
  event: z.literal(CLIENT_LANE_EVENT),
  properties: z.strictObject({
    action: z.enum([
      'INBOUND',
      'OUTBOUND',
      'STAGE_STARTED',
      'SHORTLIST_SHARED',
      'OPTED_OUT',
      'RATE_LIMITED',
      'TOOL_CALLED',
    ]),
    clientContactId: z.string(),
    projectId: z.string().optional(),
    stage: z.string().optional(),
    toolName: z.string().optional(),
    candidateCount: z.number().optional(),
  }),
});

export type ClientLaneTrackEvent = z.infer<typeof clientLaneEventSchema>;

registerEvent(CLIENT_LANE_EVENT, clientLaneEventSchema);
