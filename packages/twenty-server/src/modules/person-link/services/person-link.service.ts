import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type ObjectRecord } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { In, type ObjectLiteral } from 'typeorm';

import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';
import { type PersonIdentity } from 'src/modules/person-link/types/person-identity.type';
import { readIdentityFromOtherFields } from 'src/modules/person-link/utils/read-identity-from-other-fields.util';

export type PersonLinkedObjectName = 'candidate' | 'clientContact';

export const PERSON_LINK_FIELDS = {
  candidate: { idField: 'peopleId', relationField: 'people' },
  clientContact: { idField: 'personId', relationField: 'person' },
} as const satisfies Record<
  PersonLinkedObjectName,
  { idField: string; relationField: string }
>;

type RecordData = Partial<ObjectRecord>;
type Row = ObjectLiteral & { id: string };

const readId = (value: unknown): string | null =>
  isNonEmptyString(value) ? value : null;

@Injectable()
export class PersonLinkService {
  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly personResolverService: PersonResolverService,
  ) {}

  // Sets the Person id on each new record that has a name but no Person
  async linkOnCreate({
    objectName,
    records,
    isUpsert,
    authContext,
  }: {
    objectName: PersonLinkedObjectName;
    records: RecordData[];
    isUpsert: boolean;
    authContext: WorkspaceAuthContext;
  }): Promise<void> {
    const unlinkedRecords = records.filter(
      (record) =>
        !this.hasLink(objectName, record) && (isUpsert || this.hasName(record)),
    );

    if (unlinkedRecords.length === 0) {
      return;
    }

    // An upsert can hit a stored record, whose own link must survive
    const storedRecordById = isUpsert
      ? await this.findByIds(
          authContext.workspace.id,
          objectName,
          unlinkedRecords.map(({ id }) => id),
        )
      : new Map<string, Row>();

    await this.link({
      objectName,
      authContext,
      records: unlinkedRecords.flatMap((data) => {
        const stored = storedRecordById.get(data.id ?? '');

        if (isDefined(stored)) {
          return this.isBeingNamedFirst(objectName, data, stored)
            ? [{ data, stored }]
            : [];
        }

        return this.hasName(data) ? [{ data }] : [];
      }),
    });
  }

  // The table's "+" saves a blank record first, so its Person is created when
  // the name arrives. Later renames never create or change the Person.
  async linkOnUpdate({
    objectName,
    recordId,
    data,
    authContext,
  }: {
    objectName: PersonLinkedObjectName;
    recordId: string;
    data: RecordData;
    authContext: WorkspaceAuthContext;
  }): Promise<void> {
    const { idField, relationField } = PERSON_LINK_FIELDS[objectName];

    // Setting or clearing the Person in the same update is the user's decision
    if (!this.hasName(data) || idField in data || relationField in data) {
      return;
    }

    const stored = (
      await this.findByIds(authContext.workspace.id, objectName, [recordId])
    ).get(recordId);

    if (isDefined(stored) && this.isBeingNamedFirst(objectName, data, stored)) {
      await this.link({
        objectName,
        authContext,
        records: [{ data, stored }],
      });
    }
  }

  async buildIdentities(
    workspaceId: string,
    objectName: PersonLinkedObjectName,
    records: Record<string, unknown>[],
  ): Promise<PersonIdentity[]> {
    if (objectName === 'candidate') {
      // The project's company is the client, not the candidate's employer, so
      // it is never used for matching here
      return records.map((record) => ({
        name: record.name as string,
        ...readIdentityFromOtherFields(record.otherFields),
      }));
    }

    const projectById = await this.findByIds(
      workspaceId,
      'project',
      records
        .filter(({ companyId }) => !isDefined(readId(companyId)))
        .map(({ projectId }) => projectId),
    );
    const companyIds = records.map(({ companyId, projectId }) => {
      const project = projectById.get(readId(projectId) ?? '');

      return (
        readId(companyId) ??
        readId(project?.clientCompanyId) ??
        readId(project?.companyId)
      );
    });
    const companyById = await this.findByIds(
      workspaceId,
      'company',
      companyIds,
    );

    return records.map((record, index) => {
      const companyId = companyIds[index];

      return {
        name: record.name as string,
        ...readIdentityFromOtherFields(record.otherFields),
        companyId,
        companyName: companyById.get(companyId ?? '')?.name ?? null,
      };
    });
  }

  private async link({
    objectName,
    records,
    authContext,
  }: {
    objectName: PersonLinkedObjectName;
    records: { data: RecordData; stored?: Row }[];
    authContext: WorkspaceAuthContext;
  }): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const workspaceId = authContext.workspace.id;
    const identities = await this.buildIdentities(
      workspaceId,
      objectName,
      records.map(({ data, stored }) => ({ ...stored, ...data })),
    );
    const resolutions = await this.personResolverService.resolveMany({
      workspaceId,
      identities,
      authContext,
    });

    records.forEach(({ data }, index) => {
      const { personId } = resolutions[index];

      if (isDefined(personId)) {
        data[PERSON_LINK_FIELDS[objectName].idField] = personId;
      }
    });
  }

  private hasName(record: RecordData): boolean {
    return isNonEmptyString(record.name?.trim?.());
  }

  private hasLink(
    objectName: PersonLinkedObjectName,
    record: Record<string, unknown>,
  ): boolean {
    const { idField, relationField } = PERSON_LINK_FIELDS[objectName];

    return (
      isNonEmptyString(record[idField]) || isDefined(record[relationField])
    );
  }

  private isBeingNamedFirst(
    objectName: PersonLinkedObjectName,
    data: RecordData,
    stored: Row,
  ): boolean {
    return (
      this.hasName(data) &&
      !this.hasName(stored) &&
      !this.hasLink(objectName, stored)
    );
  }

  private async findByIds(
    workspaceId: string,
    objectName: string,
    ids: unknown[],
  ): Promise<Map<string, Row>> {
    const uniqueIds = [...new Set(ids.map(readId).filter(isDefined))];

    if (uniqueIds.length === 0) {
      return new Map();
    }

    const rows = await this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const repository =
          await this.globalWorkspaceOrmManager.getRepository<Row>(
            workspaceId,
            objectName,
            { shouldBypassPermissionChecks: true },
          );

        return repository.find({ where: { id: In(uniqueIds) } });
      },
      buildSystemAuthContext(workspaceId),
    );

    return new Map(rows.map((row) => [row.id, row]));
  }
}
