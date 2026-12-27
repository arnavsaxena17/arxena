import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import {
  CLIENT_CONTACT_SWITCH_DEFAULTS,
  type ClientContactSwitchName,
} from 'src/engine/core-modules/client-agent/constants/client-contact-switch-defaults.constant';
import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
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

// A recruiter can hand-edit the JSON, so anything other than a real true (such
// as the text "false") counts as off
const isSwitchOn = (
  otherFields: Record<string, unknown> | null,
  switchName: ClientContactSwitchName,
): boolean =>
  (otherFields?.[switchName] ?? CLIENT_CONTACT_SWITCH_DEFAULTS[switchName]) ===
  true;

// The permission switches in a client contact's otherFields, read on every tool call so a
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
      otherFields: Record<string, unknown> | null;
    }> = await this.dataSource.query(
      `SELECT "otherFields"
       FROM "${schema}"."_clientContact"
       WHERE id IN ${samePersonClientContactIdsSql(schema, '$1')}`,
      [clientContactId],
    );

    if (contacts.length === 0) {
      return NO_ACCESS;
    }

    // Someone on several projects has one contact row for each, and one chat can
    // cover them all, so a switch turned off on any row is off
    const isOnEverywhere = (switchName: ClientContactSwitchName): boolean =>
      contacts.every(({ otherFields }) => isSwitchOn(otherFields, switchName));

    // The switch only applies to agency work: an employer's own contact is the
    // end client
    const hiddenCompanies: Array<{ name: string | null }> = isOnEverywhere('canSeeEndClient')
      ? []
      : await this.dataSource.query(
          `SELECT DISTINCT company.name
             FROM "${schema}"."_project" p
             JOIN "${schema}".company company ON company.id = p."endClientCompanyId"
             JOIN "${schema}"."_clientContact" contact
               ON contact."projectId" = p.id
              AND contact.id IN ${samePersonClientContactIdsSql(schema, '$1')}
             WHERE p."deletedAt" IS NULL
               AND (p."clientType"::text = 'AGENCY' OR contact."clientRole"::text = 'AGENCY_PARTNER')
               AND company.id IS DISTINCT FROM contact."companyId"`,
          [clientContactId],
        );

    return {
      canViewShortlists: isOnEverywhere('canViewShortlists'),
      canGiveFeedback: isOnEverywhere('canGiveFeedback'),
      canShareRequirements: isOnEverywhere('canShareRequirements'),
      hiddenCompanyNames: hiddenCompanies
        .map((company) => company.name?.trim() ?? '')
        .filter((name) => name.length > 0),
    };
  }
}
