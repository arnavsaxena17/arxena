import { Injectable, Logger } from '@nestjs/common';
import { v4 } from 'uuid';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';
import { type ObjectLiteral } from 'typeorm';

import {
  PEOPLE_TAB_DATA_SOURCE,
  type PeopleTabImportRow,
  resolvePeopleTabRowSource,
} from 'src/engine/core-modules/candidate-data-sources/services/data-sources/people-tab-transformer.service';
import { ProcessCandidatesService } from 'src/engine/core-modules/candidate-sourcing/jobs/process-candidates.service';
import { OUTREACH_TAB_MAX_ROWS } from 'src/engine/core-modules/outreach-command/constants/outreach-tab.constants';
import {
  type OutreachEphemeralPerson,
  OutreachPeopleCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { OutreachWorkspaceAuthTokenService } from 'src/engine/core-modules/outreach-command/services/outreach-workspace-auth-token.service';
import { readFitmentOutcome } from 'src/engine/core-modules/outreach-command/utils/outreach-selection-enrollment.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

export const PEOPLE_TAB_OUTCOMES = [
  'pass',
  'unknown',
  'fail',
  'unjudged',
] as const;

export type PeopleTabOutcome = (typeof PEOPLE_TAB_OUTCOMES)[number];

// Without a row selection, a row the judge failed is not worth a CRM record
const DEFAULT_OUTCOMES: PeopleTabOutcome[] = ['pass', 'unknown', 'unjudged'];

export type SaveOutreachPeopleToCrmInput = {
  projectId: string;
  // Ids from the People tab. Missing saves every row whose outcome is allowed.
  rowIds?: string[];
  // Judge outcomes to save; ignored for rows named in rowIds.
  outcomes?: PeopleTabOutcome[];
  // Outreach enrollment (the People-tab Enroll button) vs a plain CRM save
  enrollInOutreach?: boolean;
};

export type SaveOutreachPeopleToCrmResult = {
  success: boolean;
  error?: string;
  queued: number;
  // Candidate.source each queued row will get, e.g. { resdex_naukri: 36 }
  bySource: Record<string, number>;
  byOutcome: Record<PeopleTabOutcome, number>;
  // Rows left out because their outcome was not asked for
  skippedByOutcome: Record<PeopleTabOutcome, number>;
  notOnTab: number;
  uploadSessionId?: string;
};

type ProjectRecord = ObjectLiteral & {
  id: string;
  name?: string | null;
  recruiterId?: string | null;
  createdByWorkspaceMemberId?: string | null;
};

const emptyOutcomeCounts = (): Record<PeopleTabOutcome, number> => ({
  pass: 0,
  unknown: 0,
  fail: 0,
  unjudged: 0,
});

export const readPeopleTabOutcome = (
  person: OutreachEphemeralPerson,
): PeopleTabOutcome => {
  const outcome = readFitmentOutcome(person.otherFields ?? {});

  return outcome === 'pass' || outcome === 'unknown' || outcome === 'fail'
    ? outcome
    : 'unjudged';
};

// The tab columns plus otherFields at the top level: the importer reads the
// original draft fields (experience, salary, phone, source) from there.
export const toPeopleTabImportRow = (
  person: OutreachEphemeralPerson,
): PeopleTabImportRow => ({
  ...(person.otherFields ?? {}),
  name: person.name,
  title: person.title,
  headline: person.headline ?? '',
  companyName: person.companyName,
  linkedinUrl: person.linkedinUrl,
  email: person.email,
});

@Injectable()
export class SaveOutreachPeopleToCrmService {
  private readonly logger = new Logger(SaveOutreachPeopleToCrmService.name);

  constructor(
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly processCandidatesService: ProcessCandidatesService,
    private readonly outreachWorkspaceAuthTokenService: OutreachWorkspaceAuthTokenService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  // Saves People-tab rows as Person + Candidate under each row's own source.
  // Every source works: the rows were imported once already, so they are
  // mapped back to a draft instead of going through their source importer.
  async execute({
    workspaceId,
    input,
  }: {
    workspaceId: string;
    input: SaveOutreachPeopleToCrmInput;
  }): Promise<SaveOutreachPeopleToCrmResult> {
    const result: SaveOutreachPeopleToCrmResult = {
      success: true,
      queued: 0,
      bySource: {},
      byOutcome: emptyOutcomeCounts(),
      skippedByOutcome: emptyOutcomeCounts(),
      notOnTab: 0,
    };
    const fail = (error: string): SaveOutreachPeopleToCrmResult => ({
      ...result,
      success: false,
      error,
    });
    const projectId = input.projectId?.trim() ?? '';

    if (!isNonEmptyString(projectId)) {
      return fail('projectId is required');
    }

    const payload = await this.outreachPeopleCacheService.get(
      workspaceId,
      projectId,
    );
    const tabPeople = payload?.people ?? [];
    const selected = this.select(tabPeople, input, result).slice(
      0,
      OUTREACH_TAB_MAX_ROWS,
    );

    if (selected.length === 0) {
      return fail(
        tabPeople.length === 0
          ? 'The People tab of this project is empty'
          : 'No People-tab rows match the rowIds / outcomes given',
      );
    }

    const project = await this.loadProject(workspaceId, projectId);

    if (!isDefined(project)) {
      return fail('Project not found');
    }

    const rows = selected.map(toPeopleTabImportRow);

    for (const row of rows) {
      const source = resolvePeopleTabRowSource(row);

      result.bySource[source] = (result.bySource[source] ?? 0) + 1;
    }

    const uploadSessionId = await this.queue({
      workspaceId,
      projectId,
      project,
      rows,
      dataSource: PEOPLE_TAB_DATA_SOURCE,
      // "gtm" in the origin is what enrolls the new candidates in outreach
      origin:
        input.enrollInOutreach === true
          ? 'gtm-people-tab-enroll'
          : 'people-tab-save-to-crm',
    });

    this.logger.log(
      `save-people-to-crm queued ${rows.length} rows for project ${projectId}: ${JSON.stringify(result.bySource)}`,
    );

    return { ...result, queued: rows.length, uploadSessionId };
  }

  // Full profiles fetched after a row passed (a Unipile LinkedIn profile)
  // through the same upload-profiles queue: it matches the record the tab
  // save created and fills in what that record is missing
  async queueFullProfiles({
    workspaceId,
    projectId,
    profiles,
    dataSource,
  }: {
    workspaceId: string;
    projectId: string;
    profiles: Record<string, unknown>[];
    dataSource: string;
  }): Promise<string | undefined> {
    const project = await this.loadProject(workspaceId, projectId);

    if (!isDefined(project) || profiles.length === 0) {
      return undefined;
    }

    return this.queue({
      workspaceId,
      projectId,
      project,
      rows: profiles,
      dataSource,
      origin: 'sourcing-enrich-passes',
    });
  }

  private async queue({
    workspaceId,
    projectId,
    project,
    rows,
    dataSource,
    origin,
  }: {
    workspaceId: string;
    projectId: string;
    project: ProjectRecord;
    rows: Record<string, unknown>[];
    dataSource: string;
    origin: string;
  }): Promise<string> {
    const apiToken =
      await this.outreachWorkspaceAuthTokenService.resolveOrMint(workspaceId);
    const recruiterId =
      project.recruiterId?.trim() ||
      project.createdByWorkspaceMemberId?.trim() ||
      '';
    const uploadSessionId = v4();

    await this.processCandidatesService.queueRawDataForProcessing(
      rows,
      dataSource,
      projectId,
      project.name || 'Project',
      recruiterId,
      new Date().toISOString(),
      origin,
      apiToken,
      uploadSessionId,
    );

    return uploadSessionId;
  }

  private select(
    tabPeople: OutreachEphemeralPerson[],
    input: SaveOutreachPeopleToCrmInput,
    result: SaveOutreachPeopleToCrmResult,
  ): OutreachEphemeralPerson[] {
    const rowIds = (input.rowIds ?? []).filter(isNonEmptyString);

    if (rowIds.length > 0) {
      const byId = new Map(tabPeople.map((person) => [person.id, person]));
      const picked = rowIds
        .map((rowId) => byId.get(rowId))
        .filter(isDefined);

      result.notOnTab = rowIds.length - picked.length;
      picked.forEach((person) => {
        result.byOutcome[readPeopleTabOutcome(person)] += 1;
      });

      return picked;
    }

    const allowed = new Set<PeopleTabOutcome>(
      input.outcomes && input.outcomes.length > 0
        ? input.outcomes
        : DEFAULT_OUTCOMES,
    );

    return tabPeople.filter((person) => {
      const outcome = readPeopleTabOutcome(person);

      if (!allowed.has(outcome)) {
        result.skippedByOutcome[outcome] += 1;

        return false;
      }

      result.byOutcome[outcome] += 1;

      return true;
    });
  }

  private async loadProject(
    workspaceId: string,
    projectId: string,
  ): Promise<ProjectRecord | null> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const projectRepository =
          await this.globalWorkspaceOrmManager.getRepository<ProjectRecord>(
            workspaceId,
            'project',
            { shouldBypassPermissionChecks: true },
          );

        return projectRepository.findOne({
          where: { id: projectId },
          select: ['id', 'name', 'recruiterId', 'createdByWorkspaceMemberId'],
        });
      },
      buildSystemAuthContext(workspaceId),
    );
  }
}
