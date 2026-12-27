import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { mainClientContactIdSql } from 'src/engine/core-modules/client-agent/utils/main-client-contact-id.util';
import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { toPhoneDigits } from 'src/engine/core-modules/client-agent/utils/to-phone-digits.util';
import { KeyValuePairType } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { KeyValuePairService } from 'src/engine/core-modules/key-value-pair/key-value-pair.service';
import { CONFIDENTIAL_COMPANY_NAME } from 'src/engine/core-modules/service-agreement/constants/confidential-company-name.constant';
import { SERVICE_AGREEMENT_SETTINGS_KEY } from 'src/engine/core-modules/service-agreement/constants/service-agreement-settings-key.constant';
import {
  type AgreementContext,
  type ServiceAgreementSettings,
  type ServiceAgreementStatus,
} from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type AgreementRow = Omit<AgreementContext, 'settings' | 'phoneDigits'> & {
  phone: string | null;
  callingCode: string | null;
  hasAgreementFields: boolean | null;
};

const day = (value: string | null): string =>
  value ? ` on ${value.slice(0, 10)}` : '';

export const isConfidentialCompany = (companyName: string | null): boolean =>
  companyName?.trim().toLowerCase() === CONFIDENTIAL_COMPANY_NAME.toLowerCase();

// Reads where a client's agreement stands. Kept apart from
// ServiceAgreementService because the chat briefs need it, and that service
// depends on the chat.
@Injectable()
export class ServiceAgreementStatusService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly keyValuePairService: KeyValuePairService,
  ) {}

  // Null means this workspace does not use agreements
  async getSettings(
    workspaceId: string,
  ): Promise<ServiceAgreementSettings | null> {
    const [pair] = (await this.keyValuePairService.get({
      type: KeyValuePairType.USER_VARIABLE,
      userId: null,
      workspaceId,
      key: SERVICE_AGREEMENT_SETTINGS_KEY,
    })) as Array<{ value: Partial<ServiceAgreementSettings> | null }>;
    const templateId = pair?.value?.templateId;

    return templateId
      ? {
          templateId,
          isClientSendingEnabled: pair.value?.isClientSendingEnabled === true,
          terms: pair.value?.terms ?? {},
          checkModelId: pair.value?.checkModelId ?? null,
        }
      : null;
  }

  async getContext(
    workspaceId: string,
    clientContactId: string,
  ): Promise<AgreementContext | null> {
    const settings = await this.getSettings(workspaceId);

    if (!settings) {
      return null;
    }

    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: AgreementRow[] = await this.dataSource.query(
      // to_jsonb: the agreement columns exist only once the workspace is upgraded
      `SELECT cc.id AS "clientContactId",
              NULLIF(TRIM(CONCAT(person."nameFirstName", ' ', person."nameLastName")), '') AS "contactName",
              person.id AS "personId",
              NULLIF(TRIM(person."emailsPrimaryEmail"), '') AS "contactEmail",
              mailbox.id AS "mailboxId",
              person."phonesPrimaryPhoneNumber" AS phone,
              person."phonesPrimaryPhoneCallingCode" AS "callingCode",
              company.id AS "companyId", company.name AS "companyName",
              to_jsonb(company) ->> 'legalName' AS "legalName",
              to_jsonb(company) ->> 'gstNumber' AS "gstNumber",
              to_jsonb(company) ->> 'serviceAgreementStatus' AS status,
              to_jsonb(company) ->> 'serviceAgreementSentAt' AS "sentAt",
              to_jsonb(company) ->> 'serviceAgreementSignedAt' AS "signedAt",
              jsonb_exists(to_jsonb(company), 'serviceAgreementStatus') AS "hasAgreementFields",
              project.id AS "latestProjectId",
              COALESCE(project."searchName", project.name) AS "latestProjectName"
       FROM "${schema}"."_clientContact" cc
       LEFT JOIN "${schema}".person person
         ON person.id = cc."personId" AND person."deletedAt" IS NULL
       LEFT JOIN "${schema}".company company
         ON company.id = cc."companyId" AND company."deletedAt" IS NULL
       LEFT JOIN LATERAL (
         SELECT p.id, p.name, p."searchName", p."recruiterId" FROM "${schema}"."_project" p
         JOIN "${schema}"."_clientContact" project_contact
           ON project_contact."projectId" = p.id
          AND project_contact."companyId" IS NOT DISTINCT FROM cc."companyId"
         WHERE project_contact.id IN ${samePersonClientContactIdsSql(schema, 'cc.id')}
           AND p."deletedAt" IS NULL
         ORDER BY p."createdAt" DESC LIMIT 1
       ) project ON true
       -- The recruiter's own mailbox or a shared one, never a colleague's
       LEFT JOIN LATERAL (
         SELECT ca.id
         FROM core."connectedAccount" ca
         JOIN core."messageChannel" mc
           ON mc."connectedAccountId" = ca.id AND mc.handle = ca.handle
         LEFT JOIN core."userWorkspace" uw ON uw.id = ca."userWorkspaceId"
         LEFT JOIN "${schema}"."workspaceMember" wm
           ON wm."userId" = uw."userId" AND wm."deletedAt" IS NULL
         WHERE ca."workspaceId" = $2
           AND ca."archivedAt" IS NULL AND ca."authFailedAt" IS NULL
           AND (ca.provider <> 'google' OR ca.scopes IS NULL
                OR ARRAY_TO_STRING(ca.scopes, ' ') ~ 'gmail\\.(send|compose|modify)')
           AND (wm.id = project."recruiterId" OR ca.visibility = 'workspace')
         ORDER BY (wm.id IS NOT DISTINCT FROM project."recruiterId") DESC, ca."createdAt"
         LIMIT 1
       ) mailbox ON true
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
      [clientContactId, workspaceId],
    );
    const row = rows[0];

    if (!row || row.hasAgreementFields === false) {
      return null;
    }

    const { phone, callingCode, hasAgreementFields: _, ...agreement } = row;

    return {
      ...agreement,
      settings,
      phoneDigits: toPhoneDigits(phone, callingCode),
    };
  }

  // What the client-facing agents may know, in one line
  async describeForClient(
    workspaceId: string,
    clientContactId: string,
  ): Promise<string | null> {
    const context = await this.getContext(workspaceId, clientContactId);

    return context ? this.describeContextForClient(context) : null;
  }

  describeContextForClient(context: AgreementContext): string {
    const { status, sentAt, signedAt, settings, companyName } = context;

    if (isConfidentialCompany(companyName)) {
      return 'Service agreement: the company is confidential, so the recruiter handles the agreement.';
    }

    const email = this.describeEmail(context);
    const sender = settings.isClientSendingEnabled
      ? 'You can send it.'
      : 'Only the recruiter can send it.';
    const statusLines: Record<ServiceAgreementStatus, string> = {
      SENT: `sent${day(sentAt)}, no signed copy yet`,
      CHANGES_REQUESTED:
        'the client asked for changes and the recruiter has them',
      RETURNED: 'a copy came back and the recruiter is checking it',
      SIGNED: `signed${day(signedAt)}; it covers every role for this company`,
      WAIVED: 'not needed for this company',
    };

    return `Service agreement: ${isDefined(status) ? statusLines[status] : 'not sent yet'}. ${sender} ${email}`;
  }

  private describeEmail({ contactEmail, mailboxId }: AgreementContext): string {
    if (!mailboxId) {
      return 'Email: not available, no mailbox is connected.';
    }

    return `Email: available, ${contactEmail ? `address on record ${contactEmail}` : 'no address on record'}.`;
  }

  async describeForProject(
    workspaceId: string,
    projectId: string,
  ): Promise<string | null> {
    const settings = await this.getSettings(workspaceId);

    if (!settings) {
      return null;
    }

    const rows: Array<{ clientContactId: string | null }> =
      await this.dataSource.query(
        `SELECT ${mainClientContactIdSql(getWorkspaceSchemaName(workspaceId), '$1')} AS "clientContactId"`,
        [projectId],
      );
    const clientContactId = rows[0]?.clientContactId;
    const context = clientContactId
      ? await this.getContext(workspaceId, clientContactId)
      : null;

    if (!context) {
      return null;
    }

    const { status, sentAt, signedAt, companyName } = context;
    const state = {
      SENT: `sent${day(sentAt)}, not signed yet`,
      CHANGES_REQUESTED: 'the client asked for changes, not signed',
      RETURNED: 'a copy came back and you need to check it, not confirmed yet',
      SIGNED: `signed${day(signedAt)}`,
      WAIVED: 'waived by the recruiter',
    };

    return `Service agreement with ${companyName ?? 'the client (no company linked)'}: ${status ? state[status] : 'not sent yet'} (clientContactId: ${clientContactId}). ${this.describeEmail(context)}`;
  }
}
