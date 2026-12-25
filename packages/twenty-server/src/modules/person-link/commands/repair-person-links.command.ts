import { Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { Command, CommandRunner, Option } from 'nest-commander';
import { isDefined } from 'twenty-shared/utils';
import { In, IsNull, type ObjectLiteral } from 'typeorm';

import { type QueryDeepPartialEntityWithNestedRelationFields } from 'src/engine/twenty-orm/entity-manager/types/query-deep-partial-entity-with-nested-relation-fields.type';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import {
  PERSON_LINK_FIELDS,
  type PersonLinkedObjectName,
  PersonLinkService,
} from 'src/modules/person-link/services/person-link.service';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

type RepairPersonLinksCommandOptions = {
  workspaceId: string;
  apply?: boolean;
};

type Row = ObjectLiteral & { id: string; name?: string | null };

// Two records of one Person clash when they share this parent
const DUPLICATE_SCOPE_FIELD = {
  candidate: 'projectId',
  clientContact: 'companyId',
} as const satisfies Record<PersonLinkedObjectName, string>;

@Command({
  name: 'person-link:repair',
  description:
    'Report Candidates and Client Contacts without a Person, and what linking each would do. Writes nothing unless --apply is given.',
})
export class RepairPersonLinksCommand extends CommandRunner {
  private readonly logger = new Logger(RepairPersonLinksCommand.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly personLinkService: PersonLinkService,
    private readonly personResolverService: PersonResolverService,
  ) {
    super();
  }

  @Option({
    flags: '-w, --workspace-id <workspace_id>',
    description: 'Workspace to check',
    required: true,
  })
  parseWorkspaceId(workspaceId: string): string {
    return workspaceId;
  }

  @Option({
    flags: '--apply',
    description:
      'Link the records. Records that would become duplicates are never linked.',
    required: false,
  })
  parseApply(): boolean {
    return true;
  }

  async run(
    _passedParams: string[],
    { workspaceId, apply = false }: RepairPersonLinksCommandOptions,
  ): Promise<void> {
    for (const objectName of ['candidate', 'clientContact'] as const) {
      await this.repairObject(workspaceId, objectName, apply);
    }
  }

  private async repairObject(
    workspaceId: string,
    objectName: PersonLinkedObjectName,
    apply: boolean,
  ): Promise<void> {
    const { idField } = PERSON_LINK_FIELDS[objectName];
    const scopeField = DUPLICATE_SCOPE_FIELD[objectName];
    const rows = (
      await this.findRows(workspaceId, objectName, { [idField]: IsNull() })
    ).filter(({ name }) => isNonEmptyString(name?.trim()));

    if (rows.length === 0) {
      this.logger.log(`${objectName}: every named record has a Person`);

      return;
    }

    const identities = await this.personLinkService.buildIdentities(
      workspaceId,
      objectName,
      rows,
    );
    const planned = await this.personResolverService.resolveMany({
      workspaceId,
      identities,
      shouldWrite: false,
    });
    const linkedRows = await this.findRows(workspaceId, objectName, {
      [idField]: In(planned.map(({ personId }) => personId).filter(isDefined)),
    });
    const takenKeys = new Set(
      linkedRows.map((row) => `${row[idField]}|${row[scopeField]}`),
    );
    const linkable: number[] = [];
    const counts: Record<string, number> = {};

    rows.forEach((row, index) => {
      const resolution = planned[index];
      const key = `${resolution.personId}|${row[scopeField]}`;
      const isDuplicate =
        isDefined(resolution.personId) &&
        isDefined(row[scopeField]) &&
        takenKeys.has(key);
      const action = isDuplicate
        ? 'duplicate (review)'
        : resolution.outcome === 'created'
          ? 'create Person'
          : resolution.outcome === 'missing'
            ? 'nothing to go on (review)'
            : `link by ${resolution.reason}`;

      if (!isDuplicate && resolution.outcome !== 'missing') {
        takenKeys.add(key);
        linkable.push(index);
      }

      counts[action] = (counts[action] ?? 0) + 1;
      this.logger.log(`${objectName} ${row.id}: ${action}`);
    });

    this.logger.log(
      `${objectName}: ${rows.length} without a Person: ${JSON.stringify(counts)}`,
    );

    if (!apply) {
      this.logger.log('Dry run: nothing was changed');

      return;
    }

    const resolutions = await this.personResolverService.resolveMany({
      workspaceId,
      identities: linkable.map((index) => identities[index]),
    });

    await this.inWorkspace(workspaceId, objectName, async (repository) => {
      for (const [position, { personId }] of resolutions.entries()) {
        await repository.update({ id: rows[linkable[position]].id }, {
          [idField]: personId,
        } as QueryDeepPartialEntityWithNestedRelationFields<Row>);
      }
    });
    this.logger.log(`${objectName}: linked ${resolutions.length} records`);
  }

  private async findRows(
    workspaceId: string,
    objectName: PersonLinkedObjectName,
    where: Record<string, unknown>,
  ): Promise<Row[]> {
    return this.inWorkspace(workspaceId, objectName, (repository) =>
      repository.find({ where, order: { createdAt: 'ASC' } }),
    );
  }

  private async inWorkspace<TResult>(
    workspaceId: string,
    objectName: PersonLinkedObjectName,
    callback: (
      repository: Awaited<
        ReturnType<typeof this.globalWorkspaceOrmManager.getRepository<Row>>
      >,
    ) => Promise<TResult>,
  ): Promise<TResult> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () =>
        callback(
          await this.globalWorkspaceOrmManager.getRepository<Row>(
            workspaceId,
            objectName,
            { shouldBypassPermissionChecks: true },
          ),
        ),
      buildSystemAuthContext(workspaceId),
    );
  }
}
