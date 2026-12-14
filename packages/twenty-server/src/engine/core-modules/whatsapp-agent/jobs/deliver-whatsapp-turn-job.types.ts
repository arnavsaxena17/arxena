import { type AgentMessageRoute } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';

// A turn that outlives the webhook handler's hold window is handed to this
// job, which keeps waiting and sends the reply when it lands.
export type DeliverWhatsappTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  // ISO time the turn started; only text written after it is sent
  since: string;
  // ISO time after which the job stops waiting and gives up
  deadline: string;
  replyToMessageId: string | null;
  routedBy: AgentMessageRoute;
};
