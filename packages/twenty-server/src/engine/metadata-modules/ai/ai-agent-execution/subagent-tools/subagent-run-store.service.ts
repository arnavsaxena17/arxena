import { Injectable } from '@nestjs/common';

import { type ModelMessage } from 'ai';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { AgentChatStreamHeartbeatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-stream-heartbeat.service';

// Follow-ups to a delegated job usually land within the working day; after
// that the page, the ledger and the brief have moved on, and a fresh run with
// a new brief is the safer default.
export const SUBAGENT_RUN_TTL_MS = 24 * 60 * 60 * 1000;

export type SubagentRun = {
  runId: string;
  name: string;
  workspaceId: string;
  threadId: string;
  modelId: string;
  systemPrompt: string;
  grantedToolNames: string[];
  // The first message is the original task; resumes append to it.
  messages: ModelMessage[];
  resumeCount: number;
  createdAt: string;
  updatedAt: string;
};

// A subagent that is working now. Kept per recruiter, not per thread: the same
// person writes from a home chat and from project chats, and only the task text
// says which project a home-chat job is about.
export type LiveSubagent = {
  id: string;
  name: string;
  task: string;
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  streamId: string;
  startedAt: number;
  replacedBy?: string;
};

type LiveSubagentOwner = Pick<LiveSubagent, 'workspaceId' | 'userWorkspaceId'>;

export type SubagentRunStore = {
  get: (params: {
    workspaceId: string;
    threadId: string;
    runId: string;
  }) => Promise<SubagentRun | undefined>;
  save: (run: SubagentRun) => Promise<void>;
  listLive: (owner: LiveSubagentOwner) => Promise<LiveSubagent[]>;
  setLive: (subagent: LiveSubagent) => Promise<void>;
  removeLive: (subagent: LiveSubagent) => Promise<void>;
};

// Runs are scoped to the chat thread that started them, so a run ID from one
// conversation cannot be resumed from another.
const buildKey = ({
  workspaceId,
  threadId,
  runId,
}: {
  workspaceId: string;
  threadId: string;
  runId: string;
}) => `${workspaceId}:${threadId}:${runId}`;

const buildLiveKey = ({ workspaceId, userWorkspaceId }: LiveSubagentOwner) =>
  `live:${workspaceId}:${userWorkspaceId}`;

@Injectable()
export class SubagentRunStoreService implements SubagentRunStore {
  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineSubagentRuns)
    private readonly cacheStorageService: CacheStorageService,
    private readonly streamHeartbeatService: AgentChatStreamHeartbeatService,
  ) {}

  async get(params: {
    workspaceId: string;
    threadId: string;
    runId: string;
  }): Promise<SubagentRun | undefined> {
    return this.cacheStorageService.get<SubagentRun>(buildKey(params));
  }

  async save(run: SubagentRun): Promise<void> {
    await this.cacheStorageService.set<SubagentRun>(
      buildKey(run),
      run,
      SUBAGENT_RUN_TTL_MS,
    );
  }

  // A killed worker never removes its entry, so the turn's heartbeat decides
  async listLive(owner: LiveSubagentOwner): Promise<LiveSubagent[]> {
    const subagents = (
      await this.cacheStorageService.hashGetValues(buildLiveKey(owner))
    ).map((value) => JSON.parse(value) as LiveSubagent);
    const alive = await Promise.all(
      subagents.map(({ streamId }) =>
        this.streamHeartbeatService.isAlive(streamId),
      ),
    );

    return subagents.filter((_, index) => alive[index]);
  }

  async setLive(subagent: LiveSubagent): Promise<void> {
    await this.cacheStorageService.hashSetWithExpire({
      key: buildLiveKey(subagent),
      field: subagent.id,
      value: JSON.stringify(subagent),
      ttlMs: SUBAGENT_RUN_TTL_MS,
    });
  }

  async removeLive(subagent: LiveSubagent): Promise<void> {
    await this.cacheStorageService.hashDelete({
      key: buildLiveKey(subagent),
      field: subagent.id,
    });
  }
}
