import { Injectable } from '@nestjs/common';

import { SaveOutreachPeopleToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';
import {
  type SavePeopleToCrmToolInput,
  SavePeopleToCrmInputZodSchema,
} from 'src/engine/core-modules/tool/tools/outreach-save-people-to-crm-tool/save-people-to-crm-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class SavePeopleToCrmTool implements Tool {
  description = `Save rows from a project's People tab to the CRM as Person + Candidate, linked to the project. This is "Save to CRM" for people, for every data source: Naukri Resdex / Hiring / RMS, LinkedIn searches, Bright Data, spreadsheets, uploads.
Each Candidate keeps the source its row came from (Candidate.source, e.g. resdex_naukri or linkedin_search), with the row's fields (phone, experience, salary, skills, profile link) and the judge's fitment. Never re-send tab rows through upload_profiles_to_crm, post_candidates or create_candidate.
Selection: rowIds for chosen rows; otherwise every row whose judge outcome is in outcomes (default pass, unknown and unjudged, so rows the judge failed stay on the tab).
Use it when the user asks for the people in the CRM or a project's candidates, not by default: sourcing results belong on the People tab until then. Saving is queued; the candidates appear on the project within a minute. Returns counts by source and by outcome.`;

  inputSchema = SavePeopleToCrmInputZodSchema;

  constructor(
    private readonly saveOutreachPeopleToCrmService: SaveOutreachPeopleToCrmService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parseResult = SavePeopleToCrmInputZodSchema.safeParse(parameters);

    if (!parseResult.success) {
      return {
        success: false,
        message: 'Invalid save_people_to_crm input',
        error: parseResult.error.message,
      };
    }

    const input: SavePeopleToCrmToolInput = parseResult.data;

    try {
      const result = await this.saveOutreachPeopleToCrmService.execute({
        workspaceId: context.workspaceId,
        input,
      });

      if (!result.success) {
        return {
          success: false,
          message: 'Nothing was saved to the CRM',
          error: result.error,
          result,
        };
      }

      const sources = Object.entries(result.bySource)
        .map(([source, count]) => `${count} ${source}`)
        .join(', ');
      const skippedFail = result.skippedByOutcome.fail;

      return {
        success: true,
        message: `Queued ${result.queued} People-tab rows for the CRM (${sources}).${
          skippedFail > 0
            ? ` ${skippedFail} rows the judge failed were left on the tab.`
            : ''
        }${
          result.notOnTab > 0
            ? ` ${result.notOnTab} rowIds were not on the tab.`
            : ''
        } They appear as candidates on the project within a minute.`,
        result,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      return {
        success: false,
        message: `Failed to save to CRM: ${message}`,
        error: message,
      };
    }
  }
}
