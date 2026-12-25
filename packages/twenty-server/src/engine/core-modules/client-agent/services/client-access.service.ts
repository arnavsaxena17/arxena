import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export type ClientAccess = {
  canViewShortlists: boolean;
  canGiveFeedback: boolean;
  canShareRequirements: boolean;
  // End clients this contact must never see named
  hiddenCompanyNames: string[];
};

const NO_ACCESS: ClientAccess = {
  canViewShortlists: false,
  canGiveFeedback: false,
  canShareRequirements: false,
  hiddenCompanyNames: [],
};

// The permission switches on a client contact, read on every tool call so a
// change by the recruiter applies to the next message.
@Injectable()
export class ClientAccessService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getAccess({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string | null;
  }): Promise<ClientAccess> {
    if (!clientContactId) {
      return NO_ACCESS;
    }

    const schema = getWorkspaceSchemaName(workspaceId);
    const contacts: Array<{
      canViewShortlists: boolean | null;
      canGiveFeedback: boolean | null;
      canShareRequirements: boolean | null;
      canSeeEndClient: boolean | null;
    }> = await this.dataSource.query(
      `SELECT "canViewShortlists", "canGiveFeedback", "canShareRequirements", "canSeeEndClient"
       FROM "${schema}"."_clientContact"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );
    const contact = contacts[0];

    if (!contact) {
      return NO_ACCESS;
    }

    // The switch only applies to agency work: an employer's own contact is the
    // end client
    const hiddenCompanies: Array<{ name: string | null }> =
      contact.canSeeEndClient === true
        ? []
        : await this.dataSource.query(
            `SELECT DISTINCT company.name
             FROM "${schema}"."_project" p
             JOIN "${schema}".company company ON company.id = p."endClientCompanyId"
             JOIN "${schema}"."_clientContact" contact ON contact.id = $1
             WHERE p."deletedAt" IS NULL
               AND ${clientProjectScopeSql(schema, '$1')}
               AND (p."clientType"::text = 'AGENCY' OR contact."clientRole"::text = 'AGENCY_PARTNER')
               AND company.id IS DISTINCT FROM contact."companyId"`,
            [clientContactId],
          );

    return {
      // Unset means the field default, which is on
      canViewShortlists: contact.canViewShortlists !== false,
      canGiveFeedback: contact.canGiveFeedback !== false,
      canShareRequirements: contact.canShareRequirements !== false,
      hiddenCompanyNames: hiddenCompanies
        .map((company) => company.name?.trim() ?? '')
        .filter((name) => name.length > 0),
    };
  }
}
