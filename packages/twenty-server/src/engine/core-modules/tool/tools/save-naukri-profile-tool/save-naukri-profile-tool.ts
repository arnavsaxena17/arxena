import { Injectable, Optional } from '@nestjs/common';

import { z } from 'zod';

import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { RawFetchArchiveService } from 'src/engine/core-modules/raw-fetch-archive/raw-fetch-archive.service';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { NAUKRI_PAGE_SIZE } from 'src/engine/core-modules/sourcing/sources/naukri.source';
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
    .describe(
      'Raw profile objects exactly as the Naukri API or Excel returned them. Fields read off the rendered page are not accepted.',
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
  description = `Save raw Naukri payloads you already hold to the project's People tab, judged against the sourcing brief: profile_data_naukri (one full profile page), rms_naukri rows, or a hiring_naukri / resdex_naukri batch. To read an open Resdex search or a Hiring applies list, use search_naukri_resdex or read_naukri_applicants instead: they page at 160 and follow the judge. Runs the Naukri transformer, dedupes against the tab and CRM, judges (snapshot for resdex/rms rows, profile for hiring/profile rows), records the batch on the ledger and returns the same counts as the search tools (newRows, alreadyOnTab, judged, qualifiedNew, judgedPassTotal, sample) — never the tab total. Rows that pass are saved to the CRM and enriched automatically.`;

  inputSchema = SaveNaukriProfileInputZodSchema;

  constructor(
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    private readonly sourcingService: SourcingService,
    @Optional()
    private readonly rawFetchArchiveService?: RawFetchArchiveService,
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

    const profiles = parsed.data.profiles;
    const dataSource = parsed.data.dataSource;

    await this.rawFetchArchiveService?.archive({
      provider: 'naukri',
      endpoint: `save-naukri-profile/${dataSource}`,
      workspaceId: context.workspaceId,
      request: { projectId, dataSource },
      response: profiles,
      meta: { rowCount: profiles.length },
    });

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
        error: `None of the ${profiles.length} profile(s) matched the ${dataSource} shape. Check dataSource and that each profile has a name.${dataSource === 'resdex_naukri' ? ' resdex_naukri expects the listing response `tuples` unchanged; to read an open search use search_naukri_resdex.' : ''}`,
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
          warning: `This batch has exactly 40 rows, the default page size. Read Naukri with search_naukri_resdex or read_naukri_applicants, which page at ${NAUKRI_RESULTS_PER_PAGE}.`,
        }),
      },
    };
  }
}
