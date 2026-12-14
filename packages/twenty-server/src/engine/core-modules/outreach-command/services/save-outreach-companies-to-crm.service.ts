import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';

import { OUTREACH_TAB_MAX_ROWS } from 'src/engine/core-modules/outreach-command/constants/outreach-tab.constants';
import {
  type OutreachEphemeralCompany,
  OutreachCompaniesCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-companies-cache.service';
import { UpsertCompaniesService } from 'src/engine/core-modules/outreach-command/services/upsert-companies.service';

export type SaveOutreachCompaniesToCrmInput = {
  projectId: string;
  // Ephemeral ids from the Companies tab. Empty or missing saves every row.
  companyIds?: string[];
};

export type SaveOutreachCompaniesToCrmResult = {
  success: boolean;
  error?: string;
  companies: { created: number; matched: number; skipped: number };
  // ephemeral id -> CRM id, so the caller can link or navigate.
  crmCompanyIdByEphemeralId: Record<string, string>;
};

const MAX_ROWS_PER_CALL = OUTREACH_TAB_MAX_ROWS;

@Injectable()
export class SaveOutreachCompaniesToCrmService {
  private readonly logger = new Logger(SaveOutreachCompaniesToCrmService.name);

  constructor(
    private readonly outreachCompaniesCacheService: OutreachCompaniesCacheService,
    private readonly upsertCompaniesService: UpsertCompaniesService,
  ) {}

  // Saves ephemeral Companies-tab rows as CRM Company records. People are not
  // saved here: a Person must always have a Candidate, so people go through
  // upload-profiles-to-crm, which writes both in one step.
  async execute({
    workspaceId,
    input,
  }: {
    workspaceId: string;
    input: SaveOutreachCompaniesToCrmInput;
  }): Promise<SaveOutreachCompaniesToCrmResult> {
    const result: SaveOutreachCompaniesToCrmResult = {
      success: true,
      companies: { created: 0, matched: 0, skipped: 0 },
      crmCompanyIdByEphemeralId: {},
    };
    const projectId = input.projectId.trim();

    if (!isNonEmptyString(projectId)) {
      return { ...result, success: false, error: 'projectId is required' };
    }

    const payload = await this.outreachCompaniesCacheService.get(
      workspaceId,
      projectId,
    );
    const tabCompanies = payload?.companies ?? [];
    const selected = this.select(tabCompanies, input.companyIds).slice(
      0,
      MAX_ROWS_PER_CALL,
    );

    if (selected.length === 0) {
      return {
        ...result,
        success: false,
        error: 'No matching rows on the Companies tab for this project',
      };
    }

    for (const company of selected) {
      const outcome = await this.saveCompany({
        workspaceId,
        projectId,
        company,
      });

      if (outcome.status === 'skipped') {
        result.companies.skipped += 1;
        continue;
      }

      result.companies[outcome.status] += 1;
      result.crmCompanyIdByEphemeralId[company.id] = outcome.crmId;
    }

    this.logger.log(
      `save-companies-to-crm project=${projectId} companies=${JSON.stringify(result.companies)}`,
    );

    return result;
  }

  private select<TRow extends { id: string }>(
    rows: TRow[],
    ids: string[] | undefined,
  ): TRow[] {
    if (!isDefined(ids) || ids.length === 0) {
      return rows;
    }

    const wanted = new Set(ids);

    return rows.filter((row) => wanted.has(row.id));
  }

  private async saveCompany({
    workspaceId,
    projectId,
    company,
  }: {
    workspaceId: string;
    projectId: string;
    company: OutreachEphemeralCompany;
  }): Promise<
    | { status: 'created' | 'matched'; crmId: string }
    | { status: 'skipped'; crmId?: undefined }
  > {
    const linkedinUrl = company.otherFields?.linkedinUrl;
    const outcome = await this.upsertCompaniesService.execute({
      workspaceId,
      input: {
        projectId,
        companies: [
          {
            name: company.name,
            website: company.domain,
            industry: company.industry,
            ...(typeof linkedinUrl === 'string' ? { linkedinUrl } : {}),
          },
        ],
      },
    });
    const crmId = outcome.companyIds[0];

    if (!outcome.success || !isNonEmptyString(crmId)) {
      return { status: 'skipped' };
    }

    return { status: outcome.created > 0 ? 'created' : 'matched', crmId };
  }
}
