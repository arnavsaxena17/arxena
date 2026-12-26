import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { CANDIDATE_NEWS_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { CandidateNewsDebounceService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news-debounce.service';
import { type CandidateNewsTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';

const MAX_POSTPONEMENTS = 20;

// The one turn a burst of candidate and client news produces. It drains the buffer and
// sends every line as a single message, so the agent sees the batch at once and
// can answer with one list instead of one reply per candidate.
@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class CandidateNewsTurnJob {
  private readonly logger = new Logger(CandidateNewsTurnJob.name);

  constructor(
    private readonly candidateNewsDebounceService: CandidateNewsDebounceService,
    private readonly whatsappAgentService: WhatsappAgentService,
  ) {}

  @Process(CANDIDATE_NEWS_TURN_JOB_NAME)
  async handle(data: CandidateNewsTurnJobData): Promise<void> {
    const run = async () => {
      // Queued behind a running turn, news would be stuck if that turn ends in
      // a question. The limit keeps a turn that died from holding it forever.
      if (
        (data.timesPostponed ?? 0) < MAX_POSTPONEMENTS &&
        (await this.whatsappAgentService.isThreadBusy(data.threadId))
      ) {
        await this.candidateNewsDebounceService.postpone(data);

        return;
      }

      const lines = await this.candidateNewsDebounceService.drain(
        data.threadId,
      );

      if (lines.length === 0) {
        return;
      }

      try {
        await this.whatsappAgentService.runAgentTurn({
          workspaceId: data.workspaceId,
          userWorkspaceId: data.userWorkspaceId,
          threadId: data.threadId,
          text: lines.join('\n'),
        });
      } finally {
        // A line that arrived while this turn was running has no job of its own
        await this.candidateNewsDebounceService.rescheduleIfBuffered(data);
      }
    };

    if (data.simulation || isChatSimulationEnabled()) {
      await runInChatSimulation(run, { phone: data.phone ?? null });
    } else {
      await run();
    }
  }
}
