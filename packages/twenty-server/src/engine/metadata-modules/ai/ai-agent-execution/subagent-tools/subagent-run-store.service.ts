import { Injectable } from '@nestjs/common';

import { type ModelMessage } from 'ai';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';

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

export type SubagentRunStore = {
  get: (params: {
    workspaceId: string;
    threadId: string;
    runId: string;
  }) => Promise<SubagentRun | undefined>;
  save: (run: SubagentRun) => Promise<void>;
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

@Injectable()
export class SubagentRunStoreService implements SubagentRunStore {
  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineSubagentRuns)
    private readonly cacheStorageService: CacheStorageService,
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
}
