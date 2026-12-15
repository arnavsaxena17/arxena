import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';

// C4: re-queue wake jobs for open agent tasks on startup. Runs in the
// background so a slow scan never delays boot; the schedule claim stops
// duplicates when server and worker both run it.
@Injectable()
export class AgentTaskWakeRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentTaskWakeRecoveryService.name);

  constructor(private readonly agentTaskWakeService: AgentTaskWakeService) {}

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_AGENT_TASK_WAKE_RECOVERY === 'true') {
      return;
    }

    void this.agentTaskWakeService
      .recoverPendingWakes()
      .then((queued) => {
        if (queued > 0) {
          this.logger.log(`Re-queued ${queued} agent task wake(s)`);
        }
      })
      .catch((error) => {
        this.logger.error(
          `Agent task wake recovery failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }
}
