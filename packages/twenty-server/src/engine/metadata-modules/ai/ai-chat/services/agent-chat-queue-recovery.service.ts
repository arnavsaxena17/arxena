import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';

const SWEEP_INTERVAL_MS = 60_000;
// Older than this is history: answering it now would surprise the user
const MAX_AGE_HOURS = 2;
const FRESH_INTERRUPTION_MINUTES = 10;

type StrandedThreadRow = {
  id: string;
  workspaceId: string;
  userWorkspaceId: string;
  activeStreamId: string | null;
  lastStreamId: string | null;
  title: string | null;
};

// A worker that dies mid-turn leaves its thread claimed and its message
// unanswered; one that shuts down in order only records the interruption. The
// job that watched the turn may have died too, so this sweep looks from
// outside: it runs the message again, then the queue behind it moves on.
@Injectable()
export class AgentChatQueueRecoveryService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(AgentChatQueueRecoveryService.name);
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly agentChatStreamingService: AgentChatStreamingService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async sweep(): Promise<number> {
    let restarted = 0;

    try {
      const threads: StrandedThreadRow[] = await this.dataSource.query(
        `SELECT t.id, t."workspaceId", t."userWorkspaceId", t."activeStreamId", t.title,
                t."lastStreamError"->>'streamId' AS "lastStreamId"
           FROM core."agentChatThread" t
          WHERE t."deletedAt" IS NULL
            AND (t."activeStreamId" IS NOT NULL
              OR (t."lastStreamError"->>'code' = 'STREAM_INTERRUPTED'
                AND (t."lastStreamError"->>'failedAt')::timestamptz
                  > now() - interval '${FRESH_INTERRUPTION_MINUTES} minutes'))
            AND EXISTS (
              SELECT 1 FROM core."agentMessage" m
               WHERE m."threadId" = t.id
                 AND m.role = 'user'
                 AND m."createdAt" > now() - interval '${MAX_AGE_HOURS} hours'
            )`,
      );

      for (const thread of threads) {
        // Null while the turn is alive, and for all but one of the processes
        // sweeping at the same time
        if (
          thread.activeStreamId !== null &&
          (await this.agentChatStreamingService.reapDeadStream({
            thread,
            workspaceId: thread.workspaceId,
          })) === null
        ) {
          continue;
        }

        const outcome =
          await this.agentChatStreamingService.recoverInterruptedTurn({
            threadId: thread.id,
            userWorkspaceId: thread.userWorkspaceId,
            workspaceId: thread.workspaceId,
            hasTitle: thread.title !== null && thread.title !== '',
            deadStreamId:
              thread.activeStreamId ?? thread.lastStreamId ?? undefined,
          });

        restarted += 1;
        this.logger.warn(
          `Thread ${thread.id}: its turn died with the worker; ${outcome === 'resumed' ? 'running the message again' : 'started the next queued one'}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Chat queue recovery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return restarted;
  }
}
