import { Injectable, Logger } from '@nestjs/common';

import { toCanonicalOtherFieldsKey } from 'twenty-shared/utils';

import { OtherFieldKeyEntity } from 'src/engine/core-modules/other-field-key/other-field-key.entity';
import { OtherFieldKeyModelMatcherService } from 'src/engine/core-modules/other-field-key/services/other-field-key-model-matcher.service';
import {
  type OtherFieldKeyProposal,
  type OtherFieldKeyResolution,
  type OtherFieldKeyScope,
  type OtherFieldKeySource,
} from 'src/engine/core-modules/other-field-key/types/other-field-key.types';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { type WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';
import {
  addToOtherFieldKeyIndex,
  areOtherFieldKeyTypesCompatible,
  buildOtherFieldKeyIndex,
  isCodeOwnedOtherFieldKey,
  matchOtherFieldKeyDeterministically,
  shortlistOtherFieldKeyCandidates,
} from 'src/engine/core-modules/other-field-key/utils/match-other-field-key.util';

export type ObservedOtherFieldKey = {
  key: string;
  label?: string;
  type?: string;
};

@Injectable()
export class OtherFieldKeyRegistryService {
  private readonly logger = new Logger(OtherFieldKeyRegistryService.name);

  constructor(
    @InjectWorkspaceScopedRepository(OtherFieldKeyEntity)
    private readonly otherFieldKeyRepository: WorkspaceScopedRepository<OtherFieldKeyEntity>,
    private readonly modelMatcher: OtherFieldKeyModelMatcherService,
  ) {}

  // Maps each proposed key to the key it must be written under: an existing
  // column holding the same fact when there is one, else a newly registered
  // key. observed lists AI columns already on the rows (most filled first), so
  // columns written before the registry existed are reused too.
  async resolve({
    workspaceId,
    scope,
    proposals,
    observed = [],
    source,
    useModel = true,
  }: {
    workspaceId: string;
    scope: OtherFieldKeyScope;
    proposals: OtherFieldKeyProposal[];
    observed?: ObservedOtherFieldKey[];
    source: OtherFieldKeySource;
    useModel?: boolean;
  }): Promise<OtherFieldKeyResolution[]> {
    const entries = await this.otherFieldKeyRepository.find(workspaceId, {
      where: { scope },
      order: { createdAt: 'ASC' },
    });
    const index = buildOtherFieldKeyIndex(entries);
    const changed = new Set<OtherFieldKeyEntity>();
    const created: OtherFieldKeyEntity[] = [];

    const register = (
      proposal: OtherFieldKeyProposal,
      entrySource: OtherFieldKeySource,
    ): OtherFieldKeyEntity => {
      const entry = Object.assign(new OtherFieldKeyEntity(), {
        workspaceId,
        scope,
        key: toCanonicalOtherFieldsKey(proposal.key),
        label: proposal.label ?? null,
        description: proposal.description ?? null,
        type: proposal.type ?? null,
        aliases: [],
        source: entrySource,
      });

      entries.push(entry);
      created.push(entry);
      addToOtherFieldKeyIndex(index, entry);

      return entry;
    };

    const addAlias = (entryKey: string, spelling: string): void => {
      const entry = entries.find((candidate) => candidate.key === entryKey);

      if (
        !entry ||
        entry.key === spelling ||
        entry.aliases.includes(spelling)
      ) {
        return;
      }

      entry.aliases = [...entry.aliases, spelling];
      addToOtherFieldKeyIndex(index, entry);

      if (!created.includes(entry)) {
        changed.add(entry);
      }
    };

    for (const observedKey of observed) {
      if (isCodeOwnedOtherFieldKey(observedKey.key)) {
        continue;
      }

      const match = matchOtherFieldKeyDeterministically(observedKey, index);

      if (match) {
        addAlias(match.key, observedKey.key);
      } else {
        register(observedKey, 'observed');
      }
    }

    const resolutions: OtherFieldKeyResolution[] = [];
    const unmatched: OtherFieldKeyProposal[] = [];
    // Two proposals in one batch never share a key: two fitment criteria
    // folded into one column would lose one of the verdicts
    const claimedKeys = new Set<string>();

    const accept = (
      proposal: OtherFieldKeyProposal,
      match: Pick<OtherFieldKeyResolution, 'key' | 'matchedBy'> | null,
    ): boolean => {
      if (!match || claimedKeys.has(match.key)) {
        return false;
      }

      claimedKeys.add(match.key);
      addAlias(match.key, proposal.key);
      resolutions.push({ proposedKey: proposal.key, ...match });

      return true;
    };

    for (const proposal of proposals) {
      if (isCodeOwnedOtherFieldKey(proposal.key)) {
        resolutions.push({
          proposedKey: proposal.key,
          key: proposal.key,
          matchedBy: 'exact',
        });
        continue;
      }

      if (
        !accept(proposal, matchOtherFieldKeyDeterministically(proposal, index))
      ) {
        unmatched.push(proposal);
      }
    }

    const modelMatches = useModel
      ? await this.matchWithModel({
          workspaceId,
          scope,
          proposals: unmatched,
          candidates: [...entries],
        })
      : new Map<string, string>();

    for (const proposal of unmatched) {
      const modelEntry = entries.find(
        (entry) => entry.key === modelMatches.get(proposal.key),
      );

      if (
        modelEntry &&
        areOtherFieldKeyTypesCompatible(modelEntry.type, proposal.type) &&
        accept(proposal, { key: modelEntry.key, matchedBy: 'model' })
      ) {
        continue;
      }

      // A proposal earlier in this batch may have registered the same words
      if (
        accept(proposal, matchOtherFieldKeyDeterministically(proposal, index))
      ) {
        continue;
      }

      const entry = register(
        {
          ...proposal,
          key: this.unclaimedKey(proposal.key, claimedKeys, entries),
        },
        source,
      );

      claimedKeys.add(entry.key);
      resolutions.push({
        proposedKey: proposal.key,
        key: entry.key,
        matchedBy: 'new',
      });
    }

    await this.persist(workspaceId, created, [...changed]);

    return resolutions;
  }

  private unclaimedKey(
    proposedKey: string,
    claimedKeys: Set<string>,
    entries: OtherFieldKeyEntity[],
  ): string {
    const base = toCanonicalOtherFieldsKey(proposedKey);
    const taken = (key: string) =>
      claimedKeys.has(key) || entries.some((entry) => entry.key === key);

    if (!taken(base)) {
      return base;
    }

    let suffix = 2;

    while (taken(`${base}${suffix}`)) {
      suffix += 1;
    }

    return `${base}${suffix}`;
  }

  private async matchWithModel(
    params: Parameters<OtherFieldKeyModelMatcherService['match']>[0],
  ): Promise<Map<string, string>> {
    if (params.proposals.length === 0 || params.candidates.length === 0) {
      return new Map();
    }

    try {
      return await this.modelMatcher.match({
        ...params,
        candidates: shortlistOtherFieldKeyCandidates(
          params.proposals.map((proposal) => proposal.key),
          params.candidates,
        ),
      });
    } catch (error) {
      // Matching by words already ran; a failed model call only means a
      // reworded duplicate may get through, not that the write stops
      this.logger.warn(
        `Key matching by model failed for workspace ${params.workspaceId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return new Map();
    }
  }

  private async persist(
    workspaceId: string,
    created: OtherFieldKeyEntity[],
    changed: OtherFieldKeyEntity[],
  ): Promise<void> {
    if (created.length > 0) {
      // Another writer may have registered the same key meanwhile; theirs stays
      await this.otherFieldKeyRepository
        .createQueryBuilder()
        .insert()
        .into(OtherFieldKeyEntity)
        .values(
          created.map((entry) => ({
            workspaceId,
            scope: entry.scope,
            key: entry.key,
            label: entry.label,
            description: entry.description,
            type: entry.type,
            aliases: entry.aliases,
            source: entry.source,
          })),
        )
        .orIgnore()
        .execute();
    }

    for (const entry of changed) {
      await this.otherFieldKeyRepository.update(
        workspaceId,
        { id: entry.id },
        { aliases: entry.aliases },
      );
    }
  }
}
