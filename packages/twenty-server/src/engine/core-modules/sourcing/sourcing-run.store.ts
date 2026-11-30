import { Injectable } from '@nestjs/common';

import { type ModelMessage } from 'ai';

import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';
import { type TraceEvent } from 'src/engine/core-modules/sourcing/trace';

export type AgentRunState = {
  runId: string;
  prompt: string;
  messages: ModelMessage[];
  toolCallCount: number;
  status: 'running' | 'waiting' | 'finished';
  // how many wait/resume rounds this run has been through
  round?: number;
  pendingWait?: { toolCallId: string; resumeAt: string };
};

const RUN_TTL_SECONDS = 86400;

@Injectable()
export class SourcingRunStore {
  constructor(private readonly redisClientService: RedisClientService) {}

  private stateKey = (runId: string) => `sourcing:run:${runId}`;
  private traceKey = (runId: string) => `sourcing:trace:${runId}`;

  async save(state: AgentRunState): Promise<void> {
    await this.redisClientService
      .getClient()
      .set(
        this.stateKey(state.runId),
        JSON.stringify(state),
        'EX',
        RUN_TTL_SECONDS,
      );
  }

  async load(runId: string): Promise<AgentRunState | null> {
    const raw = await this.redisClientService
      .getClient()
      .get(this.stateKey(runId));

    return raw ? (JSON.parse(raw) as AgentRunState) : null;
  }

  async appendTrace(event: TraceEvent): Promise<void> {
    const client = this.redisClientService.getClient();

    await client.rpush(this.traceKey(event.runId), JSON.stringify(event));
    await client.expire(this.traceKey(event.runId), RUN_TTL_SECONDS);
  }

  async readTrace(runId: string): Promise<TraceEvent[]> {
    const raw = await this.redisClientService
      .getClient()
      .lrange(this.traceKey(runId), 0, -1);

    return raw.map((item) => JSON.parse(item) as TraceEvent);
  }
}
