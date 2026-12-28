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
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';
import { AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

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
// A Resdex preview link dies some time after its search page was read, and a
// dead link still spends a credit from the cap
const RESDEX_LINK_FRESH_MS = 20 * 60_000;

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

const isResdexRow = (row: OutreachEphemeralPerson): boolean =>
  dataSourceOf(row) === 'resdex_naukri';

const isPassRow = (row: OutreachEphemeralPerson): boolean =>
  text(row.otherFields?.fitmentOutcome) === 'pass';

const hasFreshLink = (row: OutreachEphemeralPerson): boolean => {
  if (!isResdexRow(row)) {
    return true;
  }

  const readAt = Date.parse(text(row.otherFields?.profileLinkReadAt));

  return !Number.isNaN(readAt) && Date.now() - readAt < RESDEX_LINK_FRESH_MS;
};

const groupByNaukriAccount = (
  rows: OutreachEphemeralPerson[],
): Map<string | undefined, OutreachEphemeralPerson[]> => {
  const groups = new Map<string | undefined, OutreachEphemeralPerson[]>();

  for (const row of rows) {
    const accountId = text(row.otherFields?.naukriAccountId) || undefined;

    groups.set(accountId, [...(groups.get(accountId) ?? []), row]);
  }

  return groups;
};

type CandidateContact = { phone: boolean; email: boolean; cv: boolean };

export type PassedProfilesStatus = {
  passes: number;
  savedToCrm: number;
  withPhone: number;
  withEmail: number;
  withCv: number;
  withPhoneEmailAndCv: number;
  neverOpened: number;
  openedButMissingPhoneOrCv: number;
  needFreshSearch: number;
  opening: boolean;
  resdexCreditsUsed: number;
  resdexCreditCap: number;
  lastNote?: string;
};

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
    private readonly naukriAccountService: NaukriAccountService,
  ) {}

  async enqueue(
    data: SourcingEnrichPassesJobData,
    delayMs?: number,
  ): Promise<void> {
    if (data.rowKeys.length + (data.refreshKeys ?? []).length === 0) {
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
    const naukriOpenedUrls = new Set(
      enrichEvents.flatMap((event) => event.naukriOpenedUrls ?? []),
    );
    // Only a row this project opened before is reopened, and only through a
    // link it has not opened yet
    const refresh = new Set(
      (data.refreshKeys ?? []).filter((key) => naukriDone.has(key)),
    );
    // Rows an earlier run left waiting (no live sandbox, CRM save pending)
    const carried = enrichEvents.at(-1)?.pending ?? [];
    const isPaidOnly = data.paidLimit !== undefined;
    const wanted = new Set(
      isPaidOnly ? refresh : [...data.rowKeys, ...refresh, ...carried],
    );
    const tab = await this.outreachPeopleCacheService.get(
      workspaceId,
      projectId,
    );
    const wantedRows = (tab?.people ?? []).filter((row) => wanted.has(row.id));
    // A reopened profile spends a credit: only one still missing its phone or
    // CV is worth it
    const contacts = await this.contactsOf(
      workspaceId,
      wantedRows.filter((row) => refresh.has(row.id)),
    );
    const rows = wantedRows.filter((row) => {
      const contact = contacts.get(row.id);

      return !(refresh.has(row.id) && contact?.phone && contact.cv);
    });

    if (rows.length === 0) {
      return;
    }

    const toSave = rows.filter(
      (row) => !saved.has(row.id) && !refresh.has(row.id),
    );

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
          naukriProfileUrl(row) !== '' &&
          (!naukriDone.has(row.id) ||
            (refresh.has(row.id) &&
              (!isResdexRow(row) ||
                !naukriOpenedUrls.has(naukriProfileUrl(row))))),
      ),
    );

    const last = enrichEvents.at(-1);
    // A retry that did nothing and left the same rows waiting is not news
    const isUnchanged =
      isDefined(last) &&
      toSave.length + linkedinFetched.length + naukri.opened.length === 0 &&
      last.note === naukri.note &&
      [...last.pending].sort().join() === [...naukri.pending].sort().join();

    if (!isUnchanged) {
      await this.sourcingLedgerService.append(workspaceId, projectId, {
        kind: 'enrich',
        at: new Date().toISOString(),
        savedToCrm: toSave.map((row) => row.id),
        linkedinFetched,
        naukriOpened: naukri.opened,
        naukriOpenedUrls: rows
          .filter((row) => naukri.opened.includes(row.id))
          .map(naukriProfileUrl),
        resdexCredits: naukri.resdexCredits,
        // A paid-only run leaves the others waiting as they were
        pending: isPaidOnly ? carried : naukri.pending,
        ...(naukri.note !== undefined && { note: naukri.note }),
      });
    }

    const attempt = data.attempt ?? 0;

    // Every page queues a job and each carries all the waiting rows, so one
    // retry covers them all
    if (
      naukri.retry &&
      naukri.pending.length > 0 &&
      attempt < MAX_ATTEMPTS &&
      (isPaidOnly ||
        (await this.cache.acquireLock(
          `sourcing-enrich-retry:${workspaceId}:${projectId}`,
          RETRY_DELAY_MS - 5_000,
        )))
    ) {
      await this.enqueue(
        {
          ...data,
          ...(!isPaidOnly && { rowKeys: naukri.pending }),
          attempt: attempt + 1,
        },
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

    const { workspaceId, workspaceMemberId, userId } = data;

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

    // Open a profile only once its Candidate exists: otherwise the extension's
    // update-contact would create a second Candidate for the same person
    const ready = await this.rowsWithCandidates(workspaceId, rows);
    const waiting = keys.filter((key) => !ready.has(key));
    const openedBefore = new Set(
      enrichEvents.flatMap((event) => event.naukriOpened),
    );
    // New passes get the credits before profiles opened once already
    const candidates = rows
      .filter((row) => ready.has(row.id))
      .sort(
        (left, right) =>
          Number(openedBefore.has(left.id)) -
          Number(openedBefore.has(right.id)),
      );
    const expired = candidates
      .filter((row) => !hasFreshLink(row))
      .map((row) => row.id);

    const brief = latestBriefForThread(events, data.threadId);
    const creditCap = brief?.naukriProfileCredits ?? 0;
    let creditsLeft =
      data.paidLimit ??
      creditCap -
        enrichEvents.reduce((sum, event) => sum + event.resdexCredits, 0);
    const toOpen: OutreachEphemeralPerson[] = [];
    const overCap: string[] = [];

    for (const row of candidates.filter(hasFreshLink)) {
      if (dataSourceOf(row) !== 'resdex_naukri') {
        toOpen.push(row);
      } else if (creditsLeft > 0) {
        toOpen.push(row);
        creditsLeft -= 1;
      } else {
        overCap.push(row.id);
      }
    }

    const note = [
      overCap.length > 0 && data.paidLimit === undefined
        ? creditCap === 0
          ? `${overCap.length} Resdex profile(s) not opened: no number of Naukri credits is agreed. Ask the recruiter, record naukriProfileCredits on the brief, then call open_passed_profiles`
          : `Resdex credit cap (${creditCap}) reached; raise naukriProfileCredits on the brief, then call open_passed_profiles to open the rest`
        : '',
      expired.length > 0
        ? `${expired.length} Resdex link(s) expired unopened; run their search again for fresh links`
        : '',
    ]
      .filter(isNonEmptyString)
      .join('. ');

    if (toOpen.length === 0) {
      return {
        ...idle,
        pending: [...waiting, ...overCap, ...expired],
        retry: waiting.length > 0,
        ...(note !== '' && { note }),
      };
    }

    const opened: string[] = [];
    const accountNotes = new Set<string>();
    let isBlocked = false;

    // A link opens only in the account that found it, so each account's rows
    // go to its own desktop; one that is busy or gone does not hold up the rest
    for (const [rowAccountId, accountRows] of groupByNaukriAccount(toOpen)) {
      const result = await this.openInNaukriAccount({
        data,
        workspaceMemberId,
        userId,
        rowAccountId,
        rows: accountRows,
      });

      opened.push(...result.opened);
      isBlocked = isBlocked || result.retry;

      if (result.note !== undefined) {
        accountNotes.add(result.note);
      }
    }

    const openedSet = new Set(opened);
    const fullNote = [note, ...accountNotes]
      .filter(isNonEmptyString)
      .join('. ');

    return {
      opened,
      // Counted when the tab opens: Naukri charges the view, CV or not
      resdexCredits: toOpen.filter(
        (row) => openedSet.has(row.id) && dataSourceOf(row) === 'resdex_naukri',
      ).length,
      pending: [
        ...waiting,
        ...overCap,
        ...expired,
        ...toOpen.filter((row) => !openedSet.has(row.id)).map((row) => row.id),
      ],
      retry: waiting.length > 0 || isBlocked,
      ...(fullNote !== '' && { note: fullNote }),
    };
  }

  private async openInNaukriAccount({
    data,
    workspaceMemberId,
    userId,
    rowAccountId,
    rows,
  }: {
    data: SourcingEnrichPassesJobData;
    workspaceMemberId: string;
    userId: string;
    // Absent on rows read before accounts were recorded
    rowAccountId: string | undefined;
    rows: OutreachEphemeralPerson[];
  }): Promise<{ opened: string[]; retry: boolean; note?: string }> {
    const resolution = await this.naukriAccountService.resolve({
      workspaceId: data.workspaceId,
      workspaceMemberId,
      threadId: data.threadId,
      accountId: rowAccountId,
    });

    // Trying again changes nothing until the recruiter picks or stores a login
    if (resolution.outcome === 'NOT_FOUND') {
      return {
        opened: [],
        retry: false,
        note: `${rows.length} profile(s) wait: the Naukri login that found them is no longer stored; run their search again with another account`,
      };
    }

    if (resolution.outcome === 'AMBIGUOUS') {
      return {
        opened: [],
        retry: false,
        note: `${rows.length} profile(s) wait: several Naukri logins are stored and none is chosen in this chat`,
      };
    }

    const accountId =
      resolution.outcome === 'RESOLVED' ? resolution.account.id : undefined;
    const sessionId = buildComputerSessionId({
      workspaceId: data.workspaceId,
      workspaceMemberId,
      naukriAccountId: accountId,
    });

    if (!isDefined(sessionId)) {
      return { opened: [], retry: false, note: 'no sandbox session' };
    }

    // The paging script and the extension's tabs share one browser. Asked only
    // when there is someone to open: with no credits left there is nothing to
    // wait for.
    if (isDefined(await this.cache.get(naukriSandboxPagingKey(sessionId)))) {
      return { opened: [], retry: true, note: 'sandbox paging' };
    }

    const connected = await this.connectSandboxExtension(
      data,
      sessionId,
      workspaceMemberId,
      userId,
      accountId,
    );

    if (!connected) {
      return {
        opened: [],
        retry: true,
        note: /localhost|127\.0\.0\.1/.test(this.sandboxServerUrl())
          ? `arx-crx is not connected in the sandbox browser: it is pointed at ${this.sandboxServerUrl()}, which the cloud sandbox cannot reach. Set COMPUTER_SANDBOX_SERVER_URL to a public URL of this server.`
          : 'arx-crx is not connected in the sandbox browser',
      };
    }

    await this.cache.set(
      naukriSandboxEnrichingKey(sessionId),
      'opening',
      rows.length * SECONDS_PER_OPENED_PROFILE * 1000,
    );

    const opened: string[] = [];

    for (let index = 0; index < rows.length; index += TABS_PER_BATCH) {
      const batch = rows.slice(index, index + TABS_PER_BATCH);
      const sent = await this.extensionSocketGateway.emitToSandbox(
        workspaceMemberId,
        'openAllTabsResdex',
        {
          urls: batch.map(naukriProfileUrl),
          current_table_id: data.projectId,
        },
        accountId,
      );

      if (!sent) {
        break;
      }

      opened.push(...batch.map((row) => row.id));
    }

    return { opened, retry: opened.length < rows.length };
  }

  // Seeds arx-crx with a fresh member token (access tokens last 30 minutes,
  // so every run reseeds) and waits for its socket in the sandbox room
  // The cloud sandbox cannot reach a localhost server
  private sandboxServerUrl(): string {
    return (
      this.twentyConfigService.get('COMPUTER_SANDBOX_SERVER_URL') ||
      this.twentyConfigService.get('SERVER_URL')
    );
  }

  // What the passes on a project still miss, and what may be opened now. The
  // agent reads this instead of piecing it together from ledger events.
  async status(
    workspaceId: string,
    projectId: string,
    threadId?: string,
    // Only these rows, whatever their verdict; absent, every pass
    rowIds?: string[],
  ): Promise<{
    status: PassedProfilesStatus;
    neverOpenedKeys: string[];
    needFreshPaidRows: OutreachEphemeralPerson[];
    needFreshRows: OutreachEphemeralPerson[];
    reopenKeys: string[];
  }> {
    const [events, tab, running] = await Promise.all([
      this.sourcingLedgerService.read(workspaceId, projectId),
      this.outreachPeopleCacheService.get(workspaceId, projectId),
      this.cache.get<string>(projectLockKey(workspaceId, projectId)),
    ]);
    const enrichEvents = events.filter(
      (event): event is EnrichEvent => event.kind === 'enrich',
    );
    const opened = new Set(enrichEvents.flatMap((event) => event.naukriOpened));
    const openedUrls = new Set(
      enrichEvents.flatMap((event) => event.naukriOpenedUrls ?? []),
    );
    const chosen = rowIds === undefined ? undefined : new Set(rowIds);
    const passes = (tab?.people ?? []).filter((row) =>
      chosen === undefined ? isPassRow(row) : chosen.has(row.id),
    );
    const contacts = await this.contactsOf(workspaceId, passes);
    const known = [...contacts.values()];
    const openable = passes.filter(
      (row) => isNaukriRow(row) && naukriProfileUrl(row) !== '',
    );
    const neverOpened = openable.filter((row) => !opened.has(row.id));
    const incomplete = openable.filter((row) => {
      const contact = contacts.get(row.id);

      return opened.has(row.id) && !(contact?.phone && contact.cv);
    });
    const canReopen = (row: OutreachEphemeralPerson) =>
      hasFreshLink(row) &&
      (!isResdexRow(row) || !openedUrls.has(naukriProfileUrl(row)));
    const reopen = incomplete.filter(canReopen);
    const lastNote = enrichEvents.at(-1)?.note;

    return {
      status: {
        passes: passes.length,
        savedToCrm: known.length,
        withPhone: known.filter(({ phone }) => phone).length,
        withEmail: known.filter(({ email }) => email).length,
        withCv: known.filter(({ cv }) => cv).length,
        withPhoneEmailAndCv: known.filter(
          ({ phone, email, cv }) => phone && email && cv,
        ).length,
        neverOpened: neverOpened.length,
        openedButMissingPhoneOrCv: incomplete.length,
        needFreshSearch:
          neverOpened.filter((row) => !hasFreshLink(row)).length +
          (incomplete.length - reopen.length),
        opening: isDefined(running),
        resdexCreditsUsed: enrichEvents.reduce(
          (sum, event) => sum + event.resdexCredits,
          0,
        ),
        resdexCreditCap:
          latestBriefForThread(events, threadId)?.naukriProfileCredits ?? 0,
        ...(lastNote !== undefined && { lastNote }),
      },
      neverOpenedKeys: neverOpened.filter(hasFreshLink).map((row) => row.id),
      reopenKeys: reopen.map((row) => row.id),
      needFreshPaidRows: incomplete.filter(
        (row) => isResdexRow(row) && !canReopen(row),
      ),
      needFreshRows: [
        ...neverOpened.filter((row) => !hasFreshLink(row)),
        ...incomplete.filter((row) => isResdexRow(row) && !canReopen(row)),
      ],
    };
  }

  private async contactsOf(
    workspaceId: string,
    rows: OutreachEphemeralPerson[],
  ): Promise<Map<string, CandidateContact>> {
    const keyByUnique = new Map(
      rows
        .map((row): [string, string] => [
          text(row.otherFields?.uniqueStringKey),
          row.id,
        ])
        .filter(([unique]) => unique !== ''),
    );

    if (keyByUnique.size === 0) {
      return new Map();
    }

    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const bypass = { shouldBypassPermissionChecks: true } as const;
        const personRepository =
          await this.globalWorkspaceOrmManager.getRepository<{
            id: string;
            uniqueStringKey?: string | null;
            phones?: { primaryPhoneNumber?: string | null } | null;
            emails?: { primaryEmail?: string | null } | null;
          }>(workspaceId, 'person', bypass);
        const candidateRepository =
          await this.globalWorkspaceOrmManager.getRepository<{
            id: string;
            peopleId?: string | null;
          }>(workspaceId, 'candidate', bypass);
        const attachmentRepository =
          await this.globalWorkspaceOrmManager.getRepository<{
            id: string;
            targetCandidateId?: string | null;
          }>(workspaceId, 'attachment', bypass);
        const people = await personRepository.find({
          where: { uniqueStringKey: In([...keyByUnique.keys()]) },
        });
        const candidates = await candidateRepository.find({
          where: { peopleId: In(people.map(({ id }) => id)) },
          select: ['id', 'peopleId'],
        });
        const attachments = await attachmentRepository.find({
          where: { targetCandidateId: In(candidates.map(({ id }) => id)) },
          select: ['id', 'targetCandidateId'],
        });
        const candidatesWithCv = new Set(
          attachments.map(({ targetCandidateId }) => targetCandidateId),
        );
        const contacts = new Map<string, CandidateContact>();

        for (const person of people) {
          const key = keyByUnique.get(person.uniqueStringKey ?? '');
          const own = candidates.filter(
            ({ peopleId }) => peopleId === person.id,
          );

          if (key !== undefined && own.length > 0) {
            contacts.set(key, {
              phone: isNonEmptyString(person.phones?.primaryPhoneNumber),
              email: isNonEmptyString(person.emails?.primaryEmail),
              cv: own.some(({ id }) => candidatesWithCv.has(id)),
            });
          }
        }

        return contacts;
      },
      buildSystemAuthContext(workspaceId),
    );
  }

  // The token also tells the socket gateway which account's sandbox connects
  private async sandboxToken(
    workspaceId: string,
    userId: string,
    naukriAccountId: string | undefined,
  ): Promise<string | undefined> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { token } = await this.accessTokenService.generateAccessToken({
        userId,
        workspaceId,
        authProvider: AuthProviderEnum.Password,
      });

      if (
        !isDefined(naukriAccountId) ||
        (await this.extensionSocketGateway.registerSandboxToken(
          token,
          naukriAccountId,
        ))
      ) {
        return token;
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    return undefined;
  }

  private async connectSandboxExtension(
    data: SourcingEnrichPassesJobData,
    sessionId: string,
    workspaceMemberId: string,
    userId: string,
    naukriAccountId: string | undefined,
  ): Promise<boolean> {
    const project = await this.projectOf(data.workspaceId, data.projectId);
    const token = await this.sandboxToken(
      data.workspaceId,
      userId,
      naukriAccountId,
    );

    if (!isDefined(token)) {
      return false;
    }

    const seeded = await this.naukriSandboxBrowserService.seedExtension(
      {
        arx_agent_mode: true,
        auth_token: token,
        workspaceMemberId,
        origin: this.sandboxServerUrl(),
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
        await this.extensionSocketGateway.hasSandboxExtension(
          workspaceMemberId,
          naukriAccountId,
        )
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
