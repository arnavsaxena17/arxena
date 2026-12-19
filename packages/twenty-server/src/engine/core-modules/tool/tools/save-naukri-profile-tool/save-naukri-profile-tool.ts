import { Injectable, Optional } from '@nestjs/common';

import { PersonCandidateDraft } from 'twenty-shared';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { buildFitmentKeys } from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  SourcingJudgeService,
  type SourcingJudgement,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { personIdentityKey } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { resolveSourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { WriteSearchRowsToProjectTabService } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/write-search-rows-to-project-tab.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const NAUKRI_DATA_SOURCES = [
  'hiring_naukri',
  'resdex_naukri',
  'rms_naukri',
  'profile_data_naukri',
] as const;

export const SaveNaukriProfileInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'Project whose People tab receives the profiles; defaults to the project open',
    ),
  dataSource: z
    .enum(NAUKRI_DATA_SOURCES)
    .describe(
      'Which Naukri portal the payload came from: hiring_naukri (hiring.naukri.com applies), resdex_naukri (resdex.naukri.com search/folder), rms_naukri (rms.naukri.com), profile_data_naukri (single profile page)',
    ),
  profiles: z
    .array(z.record(z.string(), z.unknown()))
    .min(1)
    .max(100)
    .describe(
      'Raw profile objects exactly as scraped from the Naukri page or API response (the shape the matching transformer reads)',
    ),
  jobName: z
    .string()
    .optional()
    .describe('Project name stored on the draft; defaults to "Naukri"'),
});

const compactOtherFields = (
  draft: PersonCandidateDraft,
): Record<string, unknown> => {
  const entries: Array<[string, unknown]> = [
    ['dataSource', draft.dataSource],
    ['uniqueStringKey', draft.uniqueStringKey],
    ['phoneNumber', draft.phoneNumber],
    ['profileUrl', draft.profileUrl],
    ['hiringNaukriUrl', draft.hiringNaukriUrl?.primaryLinkUrl],
    ['resumeDownloadUrl', draft.resumeDownloadUrl],
    ['resumeHeadline', draft.resumeHeadline],
    ['keySkills', draft.keySkills],
    ['skills', draft.skills],
    ['experience', draft.experience],
    ['education', draft.education],
    ['inferredYearsExperience', draft.inferredYearsExperience],
    ['inferredSalary', draft.inferredSalary],
    ['noticePeriod', draft.noticePeriod],
    ['preferredLocations', draft.preferredLocations],
    ['industry', draft.industry],
    ['locationName', draft.locationName],
  ];

  return Object.fromEntries(
    entries.filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );
};

const draftToTabPerson = (draft: PersonCandidateDraft) => ({
  name: draft.fullName.trim(),
  title: draft.jobTitle ?? '',
  headline: draft.resumeHeadline ?? draft.profileTitle ?? '',
  companyName: draft.jobCompanyName ?? '',
  linkedinUrl: draft.linkedinUrl ?? '',
  email: draft.emailAddress ?? '',
  otherFields: compactOtherFields(draft),
});

// The evidence a Naukri draft carries, for the judge to read at the profile
// stage (a full profile page or an Excel row) or the snapshot stage (a Resdex
// listing row).
const draftEvidence = (draft: PersonCandidateDraft): string =>
  [
    draft.resumeHeadline,
    draft.profileTitle,
    draft.keySkills,
    draft.skills,
    draft.industry,
    draft.locationName,
    draft.inferredYearsExperience !== null &&
    draft.inferredYearsExperience !== undefined
      ? `${draft.inferredYearsExperience} yrs`
      : '',
    ...(draft.experience ?? [])
      .slice(0, 4)
      .map((entry) =>
        [entry.title?.name, entry.company?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
    ...(draft.education ?? [])
      .slice(0, 2)
      .map((entry) =>
        [entry.degrees, entry.institute?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
  ]
    .filter((part) => typeof part === 'string' && part.trim() !== '')
    .join('; ')
    .slice(0, 1500);

const stampJudgement = (
  draft: PersonCandidateDraft,
  judgement: SourcingJudgement,
  stage: 'snapshot' | 'profile',
): Record<string, unknown> => ({
  ...compactOtherFields(draft),
  ...buildFitmentKeys({ result: judgement, stage, reason: judgement.reason }),
});

// The key the tab row is written under, so a verdict lands on the same row
const draftKey = (draft: PersonCandidateDraft): string =>
  personIdentityKey({
    name: draft.fullName,
    companyName: draft.jobCompanyName ?? '',
    linkedinUrl: draft.linkedinUrl ?? '',
    email: draft.emailAddress ?? '',
  });

@Injectable()
export class SaveNaukriProfileTool implements Tool {
  description = `Save Naukri profiles scraped with the computer tool to the project's People tab. Runs the existing Naukri transformer for the portal the payload came from (hiring_naukri, resdex_naukri, rms_naukri, profile_data_naukri), so the row lands in the same shape as an extension upload: name, title, company, email, phone, experience, education, skills, notice period and profile links. Dedupes against the tab and returns counts (newRows, alreadyOnTab, skipped) plus a sample — never the tab total. Use it after reading profiles off a Naukri page with computer eval; do not call upload_profiles_to_crm for Naukri rows.`;

  inputSchema = SaveNaukriProfileInputZodSchema;

  constructor(
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    private readonly writeSearchRowsToProjectTabService: WriteSearchRowsToProjectTabService,
    @Optional()
    private readonly sourcingJudgeService?: SourcingJudgeService,
    @Optional()
    private readonly sourcingLedgerService?: SourcingLedgerService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = SaveNaukriProfileInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid save_naukri_profile input',
        error: parsed.error.message,
      };
    }

    const projectId =
      parsed.data.projectId?.trim() || context.projectId?.trim() || '';

    if (projectId === '') {
      return {
        success: false,
        message: 'projectId is required',
        error:
          'Pass the project id whose People tab should receive the profiles (find_many_projects returns it), then retry.',
      };
    }

    const drafts =
      await this.dataSourceTransformerFactory.transformCandidatesBatch(
        parsed.data.profiles,
        parsed.data.dataSource,
        {
          projectId,
          jobName: parsed.data.jobName ?? 'Naukri',
          userId: context.workspaceMemberId ?? '',
          timestamp: new Date().toISOString(),
        },
      );

    const named = drafts.filter(
      (draft) => (draft.fullName ?? '').trim().length > 0,
    );
    const skipped = parsed.data.profiles.length - named.length;

    if (named.length === 0) {
      return {
        success: false,
        message: 'No Naukri profiles could be transformed',
        error: `None of the ${parsed.data.profiles.length} profile(s) matched the ${parsed.data.dataSource} shape. Check dataSource and that each profile has a name.`,
      };
    }

    const stage =
      parsed.data.dataSource === 'resdex_naukri' ||
      parsed.data.dataSource === 'rms_naukri'
        ? 'snapshot'
        : 'profile';
    const events = isDefined(this.sourcingLedgerService)
      ? await this.sourcingLedgerService.read(context.workspaceId, projectId)
      : [];
    const brief = latestBriefForThread(events, context.threadId);
    const spec = isDefined(brief) ? resolveSourcingSpec(brief) : undefined;
    const judgements = await this.judgeDrafts(named, spec, stage, brief);

    const write = await this.writeSearchRowsToProjectTabService.writePeople({
      projectId,
      people: named.map((draft) => {
        const judgement = judgements.get(draftKey(draft));

        return {
          ...draftToTabPerson(draft),
          ...(isDefined(judgement) && {
            otherFields: stampJudgement(draft, judgement, stage),
          }),
        };
      }),
      context,
    });

    if (write.error !== undefined) {
      return {
        success: false,
        message: 'Failed to write Naukri profiles to the People tab',
        error: write.error,
      };
    }

    const judged = countJudgements(judgements);
    const qualifiedNew = named.filter(
      (draft) =>
        write.createdRowIds.includes(draftKey(draft)) &&
        judgements.get(draftKey(draft))?.outcome === 'pass',
    ).length;

    await this.sourcingLedgerService?.append(context.workspaceId, projectId, {
      kind: 'search',
      at: new Date().toISOString(),
      source: parsed.data.dataSource,
      entity: 'people',
      query: `naukri ${parsed.data.dataSource}`,
      fetched: parsed.data.profiles.length,
      duplicates: skipped,
      newUnique: write.newRows,
      alreadyKnown: write.alreadyOnTab,
      spentUsd: 0,
      tool: 'save_naukri_profile',
      ...(judgements.size > 0 && { judged, qualifiedNew }),
      ...(context.threadId !== undefined && { threadId: context.threadId }),
    } satisfies SourcingLedgerEvent);

    return {
      success: true,
      message: `Saved ${write.newRows} new Naukri profile(s) to the People tab (${write.alreadyOnTab} already there, ${skipped} skipped).`,
      result: {
        projectId,
        dataSource: parsed.data.dataSource,
        received: parsed.data.profiles.length,
        transformed: named.length,
        skipped,
        newRows: write.newRows,
        alreadyOnTab: write.alreadyOnTab,
        writtenRowIds: write.writtenRowIds,
        ...(judgements.size > 0 && { judged, qualifiedNew }),
        sample: named.slice(0, 10).map((draft) => ({
          name: draft.fullName,
          title: draft.jobTitle,
          companyName: draft.jobCompanyName,
        })),
      },
    };
  }

  private async judgeDrafts(
    drafts: PersonCandidateDraft[],
    spec: ReturnType<typeof resolveSourcingSpec> | undefined,
    stage: 'snapshot' | 'profile',
    brief: ReturnType<typeof latestBriefForThread>,
  ): Promise<Map<string, SourcingJudgement>> {
    if (!isDefined(this.sourcingJudgeService) || !isDefined(spec)) {
      return new Map();
    }

    return this.sourcingJudgeService.judge({
      entity: 'people',
      spec,
      stage,
      ...(brief?.briefText !== undefined && { request: brief.briefText }),
      subjects: drafts.map((draft) => ({
        id: draftKey(draft),
        name: draft.fullName,
        title: draft.jobTitle ?? '',
        company: draft.jobCompanyName ?? '',
        location: draft.locationName ?? '',
        ...(draft.industry !== null && draft.industry !== undefined
          ? { industry: draft.industry }
          : {}),
        evidence: draftEvidence(draft),
      })),
    });
  }
}

const countJudgements = (
  judgements: Map<string, SourcingJudgement>,
): { pass: number; unknown: number; fail: number } => {
  const counts = { pass: 0, unknown: 0, fail: 0 };

  for (const judgement of judgements.values()) {
    counts[judgement.outcome] += 1;
  }

  return counts;
};
