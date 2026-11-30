import { Injectable, Logger } from '@nestjs/common';

import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import { COMPUTER_SESSION_CLEANUP_CRON_PATTERN } from 'src/engine/core-modules/computer/constants/computer-session-cleanup-cron-pattern.constant';
import { SentryCronMonitor } from 'src/engine/core-modules/cron/sentry-cron-monitor.decorator';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';

@Injectable()
@Processor(MessageQueue.cronQueue)
export class ComputerSessionCleanupCronJob {
  private readonly logger = new Logger(ComputerSessionCleanupCronJob.name);

  constructor(private readonly computerService: ComputerService) {}

  @Process(ComputerSessionCleanupCronJob.name)
  @SentryCronMonitor(
    ComputerSessionCleanupCronJob.name,
    COMPUTER_SESSION_CLEANUP_CRON_PATTERN,
  )
  async handle(): Promise<void> {
    if (!this.computerService.isEnabled()) {
      return;
    }

    const reclaimedCount = await this.computerService.sweepExpiredDesktops();

    if (reclaimedCount > 0) {
      this.logger.log(`Reclaimed ${reclaimedCount} expired desktop(s)`);
    }
  }
}
