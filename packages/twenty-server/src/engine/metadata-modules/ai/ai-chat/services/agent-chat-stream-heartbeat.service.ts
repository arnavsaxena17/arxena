import { Injectable } from '@nestjs/common';

import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';

const CLAIM_TTL_SECONDS = 600;
const RUNNING_TTL_SECONDS = 30;
const REFRESH_INTERVAL_MS = 5_000;
const RESUME_TTL_SECONDS = 6 * 60 * 60;

@Injectable()
export class AgentChatStreamHeartbeatService {
  constructor(private readonly redisClientService: RedisClientService) {}

  private getKey(streamId: string): string {
    return `agent-chat-stream-alive:${streamId}`;
  }

  async markClaimed(streamId: string): Promise<void> {
    await this.redisClientService
      .getClient()
      .set(this.getKey(streamId), '1', 'EX', CLAIM_TTL_SECONDS);
  }

  startRunning(streamId: string): () => void {
    const refresh = () => {
      this.redisClientService
        .getClient()
        .set(this.getKey(streamId), '1', 'EX', RUNNING_TTL_SECONDS)
        .catch(() => {});
    };

    refresh();
    const interval = setInterval(refresh, REFRESH_INTERVAL_MS);

    return () => clearInterval(interval);
  }

  async isAlive(streamId: string): Promise<boolean> {
    try {
      const exists = await this.redisClientService
        .getClient()
        .exists(this.getKey(streamId));

      return exists === 1;
    } catch {
      return true;
    }
  }

  // Counts the times a turn was started again, so one that keeps killing its
  // worker is not restarted forever
  async countResume(turnId: string): Promise<void> {
    const client = this.redisClientService.getClient();
    const key = `agent-chat-turn-resumes:${turnId}`;

    await client.incr(key);
    await client.expire(key, RESUME_TTL_SECONDS);
  }

  async resumesOf(turnId: string): Promise<number> {
    return Number(
      (await this.redisClientService
        .getClient()
        .get(`agent-chat-turn-resumes:${turnId}`)) ?? 0,
    );
  }

  // Whoever waits on the dead stream can find the one that replaced it
  async markResumed(deadStreamId: string, streamId: string): Promise<void> {
    await this.redisClientService
      .getClient()
      .set(
        `agent-chat-stream-resumed:${deadStreamId}`,
        streamId,
        'EX',
        RESUME_TTL_SECONDS,
      );
  }

  async resumedAs(streamId: string): Promise<string | null> {
    return this.redisClientService
      .getClient()
      .get(`agent-chat-stream-resumed:${streamId}`)
      .catch(() => null);
  }

  // True for the first caller only: two waiters may hold the same answer
  async claimDelivery(messageId: string): Promise<boolean> {
    const claimed = await this.redisClientService
      .getClient()
      .set(
        `agent-chat-delivered:${messageId}`,
        '1',
        'EX',
        RESUME_TTL_SECONDS,
        'NX',
      )
      .catch(() => 'OK');

    return claimed === 'OK';
  }

  async clear(streamId: string): Promise<void> {
    await this.redisClientService
      .getClient()
      .del(this.getKey(streamId))
      .catch(() => {});
  }
}
