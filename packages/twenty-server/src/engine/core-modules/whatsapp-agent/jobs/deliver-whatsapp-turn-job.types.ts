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
  // The stream of the turn being waited for; a different one means it ended
  turnStreamId?: string | null;
  routedBy: AgentMessageRoute;
  // Simulator mode: the lab is the transport, so the reply is captured and
  // sent to the lab phone rather than a bound userWorkspace number.
  simulation?: boolean;
  phone?: string | null;
};
