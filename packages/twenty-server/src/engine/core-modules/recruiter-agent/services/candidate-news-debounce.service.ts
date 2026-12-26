import { Injectable, Logger } from '@nestjs/common';

import { type Milliseconds } from 'cache-manager';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { CANDIDATE_NEWS_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type CandidateNewsTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import {
  capSimulationDelay,
  isChatSimulationEnabled,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

// How long a burst of news is collected before the agent is woken. Long enough
// that a batch of screening completions lands in one turn, short enough that a
// single urgent question is not held noticeably.
export const CANDIDATE_NEWS_DEBOUNCE_MS = 90_000;

// A buffer that is never drained (the worker died between the write and the
// job) must not grow forever.
const CANDIDATE_NEWS_BUFFER_TTL_MS: Milliseconds = 60 * 60 * 1000;

// The most lines one turn is given. A batch larger than this is truncated
// rather than sent as an unbounded prompt.
const MAX_BUFFERED_LINES = 40;

const bufferKey = (threadId: string) => `candidate-news-buffer:${threadId}`;
const scheduledKey = (threadId: string) =>
  `candidate-news-scheduled:${threadId}`;

// D4: candidate news reaches the project thread. A turn event used to start its
// own main-agent turn, so sixty screening completions in twenty minutes were
// sixty sequential turns and sixty WhatsApp messages. The lines are buffered
// per thread instead and one delayed job drains them, which is what makes the
// "several candidates as one list" instruction in the prompt possible.
@Injectable()
export class CandidateNewsDebounceService {
  private readonly logger = new Logger(CandidateNewsDebounceService.name);

  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {}

  // Buffers the lines and makes sure exactly one drain is scheduled. The claim
  // is what guarantees it: the queue driver only dedupes waiting jobs, and a
  // delayed job is not waiting, so a second event inside the window would
  // otherwise add a second job.
  async enqueueTurn({
    workspaceId,
    userWorkspaceId,
    threadId,
    lines,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
    lines: string[];
  }): Promise<void> {
    if (lines.length === 0) {
      return;
    }

    await this.cache.listPush(
      bufferKey(threadId),
      lines.slice(0, MAX_BUFFERED_LINES),
      CANDIDATE_NEWS_BUFFER_TTL_MS,
    );

    await this.scheduleDrain({ workspaceId, userWorkspaceId, threadId });
  }

  // Takes everything buffered for the thread. The drain is atomic, so a job
  // that runs twice sends the lines once. The claim is released here: the job
  // it guarded has now run, so a line that arrives during this turn must be
  // able to schedule the next one.
  async drain(threadId: string): Promise<string[]> {
    try {
      const lines = await this.cache.listDrain(bufferKey(threadId));

      await this.cache.del(scheduledKey(threadId)).catch(() => undefined);

      return lines;
    } catch (error) {
      this.logger.warn(
        `Could not drain candidate news for thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return [];
    }
  }

  // A line written after the drain but before the claim expired would sit in
  // the buffer with no job coming for it. The job calls this after sending, so
  // that window closes.
  async rescheduleIfBuffered({
    workspaceId,
    userWorkspaceId,
    threadId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
  }): Promise<void> {
    const buffered = await this.cache.listLength(bufferKey(threadId));

    if (buffered === 0) {
      return;
    }

    await this.scheduleDrain({ workspaceId, userWorkspaceId, threadId });
  }

  // The thread is mid-turn: the lines stay buffered for the next window
  async postpone(data: CandidateNewsTurnJobData): Promise<void> {
    await this.cache.del(scheduledKey(data.threadId)).catch(() => undefined);
    await this.scheduleDrain({
      ...data,
      timesPostponed: (data.timesPostponed ?? 0) + 1,
    });
  }

  private async scheduleDrain({
    workspaceId,
    userWorkspaceId,
    threadId,
    timesPostponed,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
    timesPostponed?: number;
  }): Promise<void> {
    const delay = capSimulationDelay(CANDIDATE_NEWS_DEBOUNCE_MS);
    // The claim still covers the real window: a second event inside it must
    // not add a second job even though the lab job fires sooner
    const claimed = await this.cache.setIfAbsent(
      scheduledKey(threadId),
      true,
      CANDIDATE_NEWS_DEBOUNCE_MS,
    );

    if (!claimed) {
      return;
    }

    try {
      await this.messageQueueService.add<CandidateNewsTurnJobData>(
        CANDIDATE_NEWS_TURN_JOB_NAME,
        {
          workspaceId,
          userWorkspaceId,
          threadId,
          simulation: isChatSimulationEnabled(),
          phone: getChatSimulationPhone(),
          ...(timesPostponed !== undefined && { timesPostponed }),
        },
        { delay },
      );
    } catch (error) {
      // The claim would otherwise hold for the whole window with no job behind
      // it, and the buffered lines would wait for a drain that never comes.
      await this.cache.del(scheduledKey(threadId)).catch(() => undefined);

      throw error;
    }
  }
}
