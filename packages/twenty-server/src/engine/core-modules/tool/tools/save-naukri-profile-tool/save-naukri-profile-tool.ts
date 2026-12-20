import { Injectable } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { NAUKRI_PAGE_SIZE } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { encodeSourcingCursor } from 'src/engine/core-modules/sourcing/utils/sourcing-cursor.util';
import { naukriDraftToOutreachRow } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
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

export const NAUKRI_RESULTS_PER_PAGE = NAUKRI_PAGE_SIZE;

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
    .max(200)
    .optional()
    .describe(
      'Raw profile objects exactly as the Naukri API or Excel returned them. Fields read off the rendered page are not accepted.',
    ),
  // Kept for one release so running threads still work; it runs
  // run_sourcing_query { source: "naukri", variant: "resdex" }
  fromOpenSearch: z
    .object({
      pages: z
        .union([z.literal('all'), z.number().int().min(1).max(25)])
        .optional()
        .describe('Ignored: the judge decides how many pages to read.'),
      startPage: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('First page to read. Default 1.'),
      maxProfiles: z.number().int().min(1).optional().describe('Ignored.'),
      tabUrlContains: z
        .string()
        .optional()
        .describe('Pick the Resdex tab whose URL contains this (its sid).'),
    })
    .optional()
    .describe(
      'Deprecated: use run_sourcing_query with source "naukri", variant "resdex". Still reads the open Resdex search, through the same path.',
    ),
  jobName: z
    .string()
    .optional()
    .describe('Project name stored on the draft; defaults to "Naukri"'),
});

// Raw payloads judged at the profile stage carry the person's full record
const PROFILE_STAGE_SOURCES = new Set(['hiring_naukri', 'profile_data_naukri']);

@Injectable()
export class SaveNaukriProfileTool implements Tool {
  description = `Save raw Naukri payloads you already hold to the project's People tab, judged against the sourcing brief: profile_data_naukri (one full profile page), rms_naukri rows, or a hiring_naukri / resdex_naukri batch. To read an open Resdex search or a Hiring applies list, use run_sourcing_query with source "naukri" (variant resdex or hiring) instead: it pages at 160 and follows the judge. Runs the Naukri transformer, dedupes against the tab and CRM, judges (snapshot for resdex/rms rows, profile for hiring/profile rows), records the batch on the ledger and returns the same counts as run_sourcing_query (newRows, alreadyOnTab, judged, qualifiedNew, judgedPassTotal, sample) — never the tab total. Rows that pass are saved to the CRM and enriched automatically.`;

  inputSchema = SaveNaukriProfileInputZodSchema;

  constructor(
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    private readonly sourcingService: SourcingService,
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

    const hasProfiles = isDefined(parsed.data.profiles);
    const hasOpenSearch = isDefined(parsed.data.fromOpenSearch);

    if (hasProfiles === hasOpenSearch) {
      return {
        success: false,
        message: 'Pass either profiles or fromOpenSearch',
        error:
          'Pass profiles for raw rows you already hold. To read an open Resdex search use run_sourcing_query with source "naukri".',
      };
    }

    if (hasOpenSearch) {
      return this.readOpenResdexSearch(parsed.data, projectId, context);
    }

    const profiles = parsed.data.profiles ?? [];
    const dataSource = parsed.data.dataSource;
    const drafts = (
      await this.dataSourceTransformerFactory.transformCandidatesBatch(
        profiles,
        dataSource,
        {
          projectId,
          jobName: parsed.data.jobName ?? 'Naukri',
          userId: context.workspaceMemberId ?? '',
          timestamp: new Date().toISOString(),
        },
      )
    ).filter((draft) => (draft.fullName ?? '').trim().length > 0);
    const skipped = profiles.length - drafts.length;

    if (drafts.length === 0) {
      return {
        success: false,
        message: 'No Naukri profiles could be transformed',
        error: `None of the ${profiles.length} profile(s) matched the ${dataSource} shape. Check dataSource and that each profile has a name.${dataSource === 'resdex_naukri' ? ' resdex_naukri expects the listing response `tuples` unchanged; to read an open search use run_sourcing_query with source "naukri".' : ''}`,
      };
    }

    const result = await this.sourcingService.recordBatch({
      toolName: 'save_naukri_profile',
      normalized: {
        entity: 'people',
        source: 'naukri',
        rows: drafts.map(naukriDraftToOutreachRow),
        signatureArgs: { dataSource },
        label: `naukri ${dataSource}`,
      },
      stage: PROFILE_STAGE_SOURCES.has(dataSource) ? 'profile' : 'snapshot',
      context: {
        workspaceId: context.workspaceId,
        projectId,
        ...(context.threadId !== undefined && { threadId: context.threadId }),
        ...(context.workspaceMemberId !== undefined && {
          workspaceMemberId: context.workspaceMemberId,
        }),
        ...(context.userId !== undefined && { userId: context.userId }),
      },
    });

    // A batch of exactly 40 is the portals' default page size: the rows were
    // read at 40 instead of 160
    const pagedAtDefaultSize =
      (dataSource === 'resdex_naukri' || dataSource === 'hiring_naukri') &&
      profiles.length === 40;

    return {
      success: true,
      message: `Saved ${String(result.newRows ?? 0)} new Naukri profile(s) to the People tab (${String(result.alreadyOnTab ?? 0)} already there, ${skipped} skipped).`,
      result: {
        ...result,
        projectId,
        dataSource,
        received: profiles.length,
        transformed: drafts.length,
        skipped,
        ...(pagedAtDefaultSize && {
          warning: `This batch has exactly 40 rows, the default page size. Read Naukri with run_sourcing_query (source "naukri"), which pages at ${NAUKRI_RESULTS_PER_PAGE}.`,
        }),
      },
    };
  }

  // The deprecated path: the same run_sourcing_query a new call makes
  private async readOpenResdexSearch(
    input: z.infer<typeof SaveNaukriProfileInputZodSchema>,
    projectId: string,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    if (input.dataSource !== 'resdex_naukri') {
      return {
        success: false,
        message: 'fromOpenSearch reads Resdex searches only',
        error:
          'For Hiring Naukri use run_sourcing_query with source "naukri" and variant "hiring".',
      };
    }

    const openSearch = input.fromOpenSearch ?? {};
    const query = isDefined(openSearch.tabUrlContains)
      ? { url: openSearch.tabUrlContains }
      : {};
    const startPage = openSearch.startPage ?? 1;
    const result = await this.sourcingService.runQuery({
      ...(startPage > 1
        ? {
            cursor: encodeSourcingCursor({
              source: 'naukri',
              entity: 'people',
              variant: 'resdex',
              query,
              pageToken: startPage,
              fetchedSoFar: (startPage - 1) * NAUKRI_RESULTS_PER_PAGE,
            }),
          }
        : {
            source: 'naukri',
            entity: 'people',
            variant: 'resdex',
            query,
          }),
      want: NAUKRI_RESULTS_PER_PAGE,
      rationale: 'save_naukri_profile fromOpenSearch',
      context: {
        workspaceId: context.workspaceId,
        projectId,
        ...(context.threadId !== undefined && { threadId: context.threadId }),
        ...(context.workspaceMemberId !== undefined && {
          workspaceMemberId: context.workspaceMemberId,
        }),
        ...(context.userId !== undefined && { userId: context.userId }),
      },
    });
    const error = typeof result.error === 'string' ? result.error : undefined;

    return {
      success: error === undefined,
      message:
        error === undefined
          ? `Read ${String(result.pagesFetched ?? 0)} Resdex page(s) and saved ${String(result.newRows ?? 0)} new profile(s) to the People tab. Next time call run_sourcing_query with source "naukri" directly.`
          : 'Could not read the open Resdex search',
      result: { ...result, projectId, dataSource: 'resdex_naukri' },
      ...(error !== undefined && { error }),
    };
  }
}
