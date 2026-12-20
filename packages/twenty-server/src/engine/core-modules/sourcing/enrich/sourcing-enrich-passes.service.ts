import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';
import { In } from 'typeorm';

import { UnipileSearchAccountResolver } from 'src/engine/core-modules/linkedin-search/services/unipile-search-account.resolver';
import { LinkedinUnipileRequestService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile-request.service';
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { ExtensionSocketGateway } from 'src/engine/core-modules/extension-bridge/extension-socket.gateway';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import {
  naukriSandboxEnrichingKey,
  naukriSandboxPagingKey,
  SOURCING_ENRICH_PASSES_JOB_NAME,
  type SourcingEnrichPassesJobData,
} from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.constants';
import {
  OutreachPeopleCacheService,
  type OutreachEphemeralPerson,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { SaveOutreachPeopleToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { extractLinkedinProfileId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';
import { AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

export const NAUKRI_PROFILE_CREDITS_DEFAULT = 50;
// The CRM save is queued: wait for it, a minute at a time
const MAX_ATTEMPTS = 10;
const RETRY_DELAY_MS = 60_000;
// Unipile pool accounts have daily profile-view limits; the rest wait for the
// next page's job
const LINKEDIN_FETCHES_PER_RUN = 25;
const TABS_PER_BATCH = 10;
const SANDBOX_CONNECT_WAIT_MS = 20_000;
// Seconds the extension needs per opened profile, so paging waits for it
const SECONDS_PER_OPENED_PROFILE = 12;

const projectLockKey = (workspaceId: string, projectId: string): string =>
  `sourcing-enrich-lock:${workspaceId}:${projectId}`;

type EnrichEvent = Extract<SourcingLedgerEvent, { kind: 'enrich' }>;

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const dataSourceOf = (row: OutreachEphemeralPerson): string =>
  text(row.otherFields?.dataSource);

const isNaukriRow = (row: OutreachEphemeralPerson): boolean =>
  dataSourceOf(row).endsWith('_naukri');

// The page the extension opens to read phone, email and CV: the Resdex
// preview or the Hiring application
const naukriProfileUrl = (row: OutreachEphemeralPerson): string =>
  text(row.otherFields?.hiringNaukriUrl) || text(row.otherFields?.profileUrl);

// Passing rows: saved to the CRM through upload-profiles, then their full
// profile fetched. LinkedIn rows read the profile from a Unipile pool account
// and send it through upload-profiles again, which fills what the record is
// missing. Naukri rows are opened by arx-crx in the recruiter's sandbox
// browser, which reads phone, email and CV and posts them to update-contact.
@Injectable()
export class SourcingEnrichPassesService {
  private readonly logger = new Logger(SourcingEnrichPassesService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.contactEnrichmentQueue)
    private readonly queue: MessageQueueService,
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly saveOutreachPeopleToCrmService: SaveOutreachPeopleToCrmService,
    private readonly unipileSearchAccountResolver: UnipileSearchAccountResolver,
    private readonly linkedinUnipileRequestService: LinkedinUnipileRequestService,
    private readonly naukriSandboxBrowserService: NaukriSandboxBrowserService,
    private readonly accessTokenService: AccessTokenService,
    private readonly extensionSocketGateway: ExtensionSocketGateway,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  async enqueue(
    data: SourcingEnrichPassesJobData,
    delayMs?: number,
  ): Promise<void> {
    if (data.rowKeys.length === 0) {
      return;
    }

    await this.queue.add<SourcingEnrichPassesJobData>(
      SOURCING_ENRICH_PASSES_JOB_NAME,
      data,
      { retryLimit: 1, ...(delayMs !== undefined && { delay: delayMs }) },
    );
  }

  async run(data: SourcingEnrichPassesJobData): Promise<void> {
    const { workspaceId, projectId } = data;
    const lockKey = projectLockKey(workspaceId, projectId);

    // Two pages' jobs on one project would save and open the same rows twice
    if (isDefined(await this.cache.get<string>(lockKey))) {
      await this.enqueue(data, RETRY_DELAY_MS);

      return;
    }

    await this.cache.set(lockKey, 'running', 10 * 60_000);

    try {
      await this.enrich(data);
    } finally {
      await this.cache.del(lockKey);
    }
  }

  private async enrich(data: SourcingEnrichPassesJobData): Promise<void> {
    const { workspaceId, projectId } = data;
    const events = await this.sourcingLedgerService.read(
      workspaceId,
      projectId,
    );
    const enrichEvents = events.filter(
      (event): event is EnrichEvent => event.kind === 'enrich',
    );
    const saved = new Set(enrichEvents.flatMap((event) => event.savedToCrm));
    const linkedinDone = new Set(
      enrichEvents.flatMap((event) => event.linkedinFetched),
    );
    const naukriDone = new Set(
      enrichEvents.flatMap((event) => event.naukriOpened),
    );
    // Rows an earlier run left waiting (no live sandbox, CRM save pending)
    const carried = enrichEvents.at(-1)?.pending ?? [];
    const wanted = new Set([...data.rowKeys, ...carried]);
    const tab = await this.outreachPeopleCacheService.get(
      workspaceId,
      projectId,
    );
    const rows = (tab?.people ?? []).filter((row) => wanted.has(row.id));

    if (rows.length === 0) {
      return;
    }

    const toSave = rows.filter((row) => !saved.has(row.id));

    if (toSave.length > 0) {
      const result = await this.saveOutreachPeopleToCrmService.execute({
        workspaceId,
        input: { projectId, rowIds: toSave.map((row) => row.id) },
      });

      if (!result.success) {
        this.logger.warn(
          `enrich: CRM save failed for project ${projectId}: ${result.error}`,
        );

        return;
      }
    }

    const linkedinFetched = await this.enrichLinkedin(
      workspaceId,
      projectId,
      rows.filter(
        (row) =>
          !isNaukriRow(row) &&
          !linkedinDone.has(row.id) &&
          isNonEmptyString(extractLinkedinProfileId(row.linkedinUrl)),
      ),
    );
    const naukri = await this.enrichNaukri(
      data,
      events,
      enrichEvents,
      rows.filter(
        (row) =>
          isNaukriRow(row) &&
          !naukriDone.has(row.id) &&
          naukriProfileUrl(row) !== '',
      ),
    );

    await this.sourcingLedgerService.append(workspaceId, projectId, {
      kind: 'enrich',
      at: new Date().toISOString(),
      savedToCrm: toSave.map((row) => row.id),
      linkedinFetched,
      naukriOpened: naukri.opened,
      resdexCredits: naukri.resdexCredits,
      pending: naukri.pending,
      ...(naukri.note !== undefined && { note: naukri.note }),
    });

    const attempt = data.attempt ?? 0;

    if (naukri.retry && naukri.pending.length > 0 && attempt < MAX_ATTEMPTS) {
      await this.enqueue(
        { ...data, rowKeys: naukri.pending, attempt: attempt + 1 },
        RETRY_DELAY_MS,
      );
    }
  }

  private async enrichLinkedin(
    workspaceId: string,
    projectId: string,
    rows: OutreachEphemeralPerson[],
  ): Promise<string[]> {
    if (rows.length === 0) {
      return [];
    }

    const account = await this.unipileSearchAccountResolver
      .resolvePoolAccount()
      .catch(() => null);

    if (!isDefined(account)) {
      this.logger.warn('enrich: no Unipile pool account for profile reads');

      return [];
    }

    const fetchedKeys: string[] = [];
    const profiles: Record<string, unknown>[] = [];

    for (const row of rows.slice(0, LINKEDIN_FETCHES_PER_RUN)) {
      // notify: false, so the candidate never sees a profile view
      const profile = await this.linkedinUnipileRequestService
        .fetchLinkedinUserProfile(
          account.accountId,
          extractLinkedinProfileId(row.linkedinUrl),
          { notify: false },
        )
        .catch(() => null);

      if (isDefined(profile)) {
        fetchedKeys.push(row.id);
        profiles.push(profile);
      }
    }

    await this.saveOutreachPeopleToCrmService.queueFullProfiles({
      workspaceId,
      projectId,
      profiles,
      dataSource: 'linkedin_premium',
    });

    return fetchedKeys;
  }

  private async enrichNaukri(
    data: SourcingEnrichPassesJobData,
    events: SourcingLedgerEvent[],
    enrichEvents: EnrichEvent[],
    rows: OutreachEphemeralPerson[],
  ): Promise<{
    opened: string[];
    resdexCredits: number;
    pending: string[];
    note?: string;
    retry: boolean;
  }> {
    const idle = { opened: [], resdexCredits: 0, retry: false };
    const keys = rows.map((row) => row.id);

    if (rows.length === 0) {
      return { ...idle, pending: [] };
    }

    const { workspaceId, projectId, workspaceMemberId, userId } = data;

    if (
      !isNonEmptyString(workspaceMemberId) ||
      !isNonEmptyString(userId) ||
      !this.naukriSandboxBrowserService.isEnabled()
    ) {
      return {
        ...idle,
        pending: keys,
        note: 'Naukri passes wait for the recruiter’s sandbox browser',
      };
    }

    const sessionId = buildComputerSessionId({
      workspaceId,
      workspaceMemberId,
      threadId: data.threadId,
    });

    if (!isDefined(sessionId)) {
      return { ...idle, pending: keys, note: 'no sandbox session' };
    }

    // The paging script and the extension's tabs share one browser
    if (isDefined(await this.cache.get(naukriSandboxPagingKey(sessionId)))) {
      return { ...idle, pending: keys, retry: true, note: 'sandbox paging' };
    }

    // Open a profile only once its Candidate exists: otherwise the extension's
    // update-contact would create a second Candidate for the same person
    const ready = await this.rowsWithCandidates(workspaceId, rows);
    const waiting = keys.filter((key) => !ready.has(key));

    const brief = latestBriefForThread(events, data.threadId);
    const creditCap =
      brief?.naukriProfileCredits ?? NAUKRI_PROFILE_CREDITS_DEFAULT;
    let creditsLeft =
      creditCap -
      enrichEvents.reduce((sum, event) => sum + event.resdexCredits, 0);
    const toOpen: OutreachEphemeralPerson[] = [];
    const overCap: string[] = [];

    for (const row of rows.filter((candidate) => ready.has(candidate.id))) {
      if (dataSourceOf(row) !== 'resdex_naukri') {
        toOpen.push(row);
      } else if (creditsLeft > 0) {
        toOpen.push(row);
        creditsLeft -= 1;
      } else {
        overCap.push(row.id);
      }
    }

    if (toOpen.length === 0) {
      return {
        ...idle,
        pending: [...waiting, ...overCap],
        retry: waiting.length > 0,
        ...(overCap.length > 0 && {
          note: `Resdex credit cap (${creditCap}) reached; raise naukriProfileCredits on the brief to open the rest`,
        }),
      };
    }

    const connected = await this.connectSandboxExtension(
      data,
      sessionId,
      workspaceMemberId,
      userId,
    );

    if (!connected) {
      return {
        ...idle,
        pending: keys,
        retry: true,
        note: 'arx-crx is not connected in the sandbox browser',
      };
    }

    await this.cache.set(
      naukriSandboxEnrichingKey(sessionId),
      'opening',
      toOpen.length * SECONDS_PER_OPENED_PROFILE * 1000,
    );

    const opened: string[] = [];

    for (let index = 0; index < toOpen.length; index += TABS_PER_BATCH) {
      const batch = toOpen.slice(index, index + TABS_PER_BATCH);
      const sent = await this.extensionSocketGateway.emitToSandbox(
        workspaceMemberId,
        'openAllTabsResdex',
        { urls: batch.map(naukriProfileUrl), current_table_id: projectId },
      );

      if (!sent) {
        break;
      }

      opened.push(...batch.map((row) => row.id));
    }

    const openedSet = new Set(opened);

    return {
      opened,
      // Counted when the tab opens: Naukri charges the view, CV or not
      resdexCredits: toOpen.filter(
        (row) => openedSet.has(row.id) && dataSourceOf(row) === 'resdex_naukri',
      ).length,
      pending: [
        ...waiting,
        ...overCap,
        ...toOpen.filter((row) => !openedSet.has(row.id)).map((row) => row.id),
      ],
      retry: waiting.length > 0 || opened.length < toOpen.length,
      ...(overCap.length > 0 && {
        note: `Resdex credit cap (${creditCap}) reached; raise naukriProfileCredits on the brief to open the rest`,
      }),
    };
  }

  // Seeds arx-crx with a fresh member token (access tokens last 30 minutes,
  // so every run reseeds) and waits for its socket in the sandbox room
  private async connectSandboxExtension(
    data: SourcingEnrichPassesJobData,
    sessionId: string,
    workspaceMemberId: string,
    userId: string,
  ): Promise<boolean> {
    const project = await this.projectOf(data.workspaceId, data.projectId);
    const { token } = await this.accessTokenService.generateAccessToken({
      userId,
      workspaceId: data.workspaceId,
      authProvider: AuthProviderEnum.Password,
    });
    const seeded = await this.naukriSandboxBrowserService.seedExtension(
      {
        arx_agent_mode: true,
        auth_token: token,
        workspaceMemberId,
        origin: this.twentyConfigService.get('SERVER_URL'),
        popup_data: {
          projectId: data.projectId,
          job_id: data.projectId,
          twenty_job_id: data.projectId,
          job_name: project?.name ?? 'Project',
          projectName: project?.name ?? 'Project',
          recruiterId: workspaceMemberId,
        },
      },
      sessionId,
    );

    if (!seeded.ok) {
      this.logger.warn(
        `enrich: could not seed arx-crx (${seeded.error}${seeded.detail !== undefined ? `: ${seeded.detail}` : ''})`,
      );

      return false;
    }

    const deadline = Date.now() + SANDBOX_CONNECT_WAIT_MS;

    while (Date.now() < deadline) {
      if (
        await this.extensionSocketGateway.hasSandboxExtension(workspaceMemberId)
      ) {
        return true;
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    return false;
  }

  private async rowsWithCandidates(
    workspaceId: string,
    rows: OutreachEphemeralPerson[],
  ): Promise<Set<string>> {
    const keyByUnique = new Map<string, string>(
      rows
        .map((row): [string, string] => [
          text(row.otherFields?.uniqueStringKey),
          row.id,
        ])
        .filter(([unique]) => unique !== ''),
    );

    if (keyByUnique.size === 0) {
      return new Set();
    }

    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const personRepository =
          await this.globalWorkspaceOrmManager.getRepository<{
            id: string;
            uniqueStringKey?: string | null;
          }>(workspaceId, 'person', { shouldBypassPermissionChecks: true });
        const candidateRepository =
          await this.globalWorkspaceOrmManager.getRepository<{
            id: string;
            peopleId?: string | null;
          }>(workspaceId, 'candidate', { shouldBypassPermissionChecks: true });
        const people = await personRepository.find({
          where: { uniqueStringKey: In([...keyByUnique.keys()]) },
          select: ['id', 'uniqueStringKey'],
        });
        const candidates = await candidateRepository.find({
          where: { peopleId: In(people.map((person) => person.id)) },
          select: ['id', 'peopleId'],
        });
        const withCandidate = new Set(
          candidates.map((candidate) => candidate.peopleId),
        );

        return new Set(
          people
            .filter((person) => withCandidate.has(person.id))
            .map((person) => keyByUnique.get(person.uniqueStringKey ?? ''))
            .filter(isNonEmptyString),
        );
      },
      buildSystemAuthContext(workspaceId),
    );
  }

  private async projectOf(
    workspaceId: string,
    projectId: string,
  ): Promise<{ name?: string | null } | null> {
    return this.globalWorkspaceOrmManager
      .executeInWorkspaceContext(async () => {
        const repository = await this.globalWorkspaceOrmManager.getRepository<{
          id: string;
          name?: string | null;
        }>(workspaceId, 'project', { shouldBypassPermissionChecks: true });

        return repository.findOne({ where: { id: projectId } });
      }, buildSystemAuthContext(workspaceId))
      .catch(() => null);
  }
}
