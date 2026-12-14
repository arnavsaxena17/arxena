import { Injectable } from '@nestjs/common';

import { SaveOutreachCompaniesToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-companies-to-crm.service';
import {
  type SaveCompaniesToCrmToolInput,
  SaveCompaniesToCrmInputZodSchema,
} from 'src/engine/core-modules/tool/tools/outreach-save-companies-to-crm-tool/save-companies-to-crm-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class SaveCompaniesToCrmTool implements Tool {
  description = `Save the ephemeral Companies-tab rows of a project as CRM Company records. This is "Save to CRM" for companies only.
People are never saved here. A Person in the CRM must always have a Candidate, so save people with upload_profiles_to_crm (projectId + candidates[]), which writes the Person and the Candidate together in one step. A Person saved alone has no candidate thread, no outreach stage and cannot be messaged.
Use it only after the user confirms they want the Find results saved to the CRM.
Rows already in the CRM (matched by domain / LinkedIn / name) are linked, not duplicated, and the project is tagged on company.projectIds.
Pass projectId from the outreachCommand browsing context; pass companyIds for selected rows, or omit them to save the whole tab.`;

  inputSchema = SaveCompaniesToCrmInputZodSchema;

  constructor(
    private readonly saveOutreachCompaniesToCrmService: SaveOutreachCompaniesToCrmService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parseResult = SaveCompaniesToCrmInputZodSchema.safeParse(parameters);

    if (!parseResult.success) {
      return {
        success: false,
        message: 'Invalid save_companies_to_crm input',
        error: parseResult.error.message,
      };
    }

    const input: SaveCompaniesToCrmToolInput = parseResult.data;

    try {
      const result = await this.saveOutreachCompaniesToCrmService.execute({
        workspaceId: context.workspaceId,
        input,
      });

      if (!result.success) {
        return {
          success: false,
          message: 'Nothing was saved to the CRM',
          error: result.error,
        };
      }

      return {
        success: true,
        message: `Saved to CRM. Companies: ${result.companies.created} created, ${result.companies.matched} already existed, ${result.companies.skipped} skipped. People are not saved here; use upload_profiles_to_crm to enroll them.`,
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
