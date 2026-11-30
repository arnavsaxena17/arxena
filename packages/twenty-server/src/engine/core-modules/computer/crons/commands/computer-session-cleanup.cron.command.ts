import { Command, CommandRunner } from 'nest-commander';

import { COMPUTER_SESSION_CLEANUP_CRON_PATTERN } from 'src/engine/core-modules/computer/constants/computer-session-cleanup-cron-pattern.constant';
import { ComputerSessionCleanupCronJob } from 'src/engine/core-modules/computer/crons/jobs/computer-session-cleanup.cron.job';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';

@Command({
  name: 'cron:computer:session-cleanup',
  description: 'Starts a cron job to reclaim expired (abandoned) desktops',
})
export class ComputerSessionCleanupCronCommand extends CommandRunner {
  constructor(
    @InjectMessageQueue(MessageQueue.cronQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {
    super();
  }

  async run(): Promise<void> {
    await this.messageQueueService.addCron<undefined>({
      jobName: ComputerSessionCleanupCronJob.name,
      data: undefined,
      options: {
        repeat: {
          pattern: COMPUTER_SESSION_CLEANUP_CRON_PATTERN,
        },
      },
    });
  }
}
