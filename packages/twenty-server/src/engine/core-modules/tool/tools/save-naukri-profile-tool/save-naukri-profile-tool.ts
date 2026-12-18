import { Injectable } from '@nestjs/common';

import { PersonCandidateDraft } from 'twenty-shared';
import { z } from 'zod';

import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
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

@Injectable()
export class SaveNaukriProfileTool implements Tool {
  description = `Save Naukri profiles scraped with the computer tool to the project's People tab. Runs the existing Naukri transformer for the portal the payload came from (hiring_naukri, resdex_naukri, rms_naukri, profile_data_naukri), so the row lands in the same shape as an extension upload: name, title, company, email, phone, experience, education, skills, notice period and profile links. Dedupes against the tab and returns counts (newRows, alreadyOnTab, skipped) plus a sample — never the tab total. Use it after reading profiles off a Naukri page with computer eval; do not call upload_profiles_to_crm for Naukri rows.`;

  inputSchema = SaveNaukriProfileInputZodSchema;

  constructor(
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    private readonly writeSearchRowsToProjectTabService: WriteSearchRowsToProjectTabService,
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

    const write = await this.writeSearchRowsToProjectTabService.writePeople({
      projectId,
      people: named.map(draftToTabPerson),
      context,
    });

    if (write.error !== undefined) {
      return {
        success: false,
        message: 'Failed to write Naukri profiles to the People tab',
        error: write.error,
      };
    }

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
        sample: named.slice(0, 10).map((draft) => ({
          name: draft.fullName,
          title: draft.jobTitle,
          companyName: draft.jobCompanyName,
        })),
      },
    };
  }
}
