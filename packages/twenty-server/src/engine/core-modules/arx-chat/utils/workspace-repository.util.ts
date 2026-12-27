import {
  type FindManyOptions,
  type FindOptionsWhere,
  In,
} from 'typeorm';
import { type QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import { type GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { type WorkspaceEntityManager } from 'src/engine/twenty-orm/entity-manager/workspace-entity-manager';
import { type WorkspaceRepository } from 'src/engine/twenty-orm/repository/workspace.repository';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

type WorkspaceObject = {
  globalWorkspaceOrmManager: GlobalWorkspaceOrmManager;
  workspaceId: string;
  objectName: string;
};

export type LockedRecords<TRecord> = {
  // Other writers of these records wait until the transaction ends
  findAndLock: (options: FindManyOptions<TRecord>) => Promise<TRecord[]>;
  update: (
    ids: string[],
    patch: QueryDeepPartialEntity<TRecord>,
  ) => Promise<void>;
  query: <TResult>(sql: string, parameters: unknown[]) => Promise<TResult>;
};

// System access to one object. Writes emit the events that workflows, webhooks
// and the timeline need, which raw SQL does not
export const withWorkspaceRepository = <TRecord extends { id: string }, TResult>(
  { globalWorkspaceOrmManager, workspaceId, objectName }: WorkspaceObject,
  callback: (repository: WorkspaceRepository<TRecord>) => Promise<TResult>,
): Promise<TResult> =>
  globalWorkspaceOrmManager.executeInWorkspaceContext(
    async () =>
      callback(
        await globalWorkspaceOrmManager.getRepository<TRecord>(
          workspaceId,
          objectName,
          { shouldBypassPermissionChecks: true },
        ),
      ),
    buildSystemAuthContext(workspaceId),
  );

// The same in one transaction. It hands out no repository on purpose:
// repository.update() opens a second connection, which would wait forever on a
// row locked here, and an insert would emit no created event before the commit
export const withLockedWorkspaceRecords = <
  TRecord extends { id: string },
  TResult,
>(
  { globalWorkspaceOrmManager, workspaceId, objectName }: WorkspaceObject,
  callback: (records: LockedRecords<TRecord>) => Promise<TResult>,
): Promise<TResult> => {
  const authContext = buildSystemAuthContext(workspaceId);

  return globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
    const dataSource =
      await globalWorkspaceOrmManager.getGlobalWorkspaceDataSource();

    return dataSource.transaction((async (manager: WorkspaceEntityManager) => {
      const repository = manager.getRepository<TRecord>(
        objectName,
        { shouldBypassPermissionChecks: true },
        authContext,
      );

      return callback({
        findAndLock: (options) =>
          repository.find({ ...options, lock: { mode: 'pessimistic_write' } }),
        update: async (ids, patch) => {
          if (ids.length === 0) {
            return;
          }

          await repository
            .createQueryBuilder(objectName)
            .update()
            .set(patch)
            .where({ id: In(ids) } as FindOptionsWhere<TRecord>)
            .returning('*')
            .execute();
        },
        query: async <TRows>(sql: string, parameters: unknown[]) => {
          if (!manager.queryRunner) {
            throw new Error('The transaction has no connection');
          }

          return (await manager.queryRunner.query(sql, parameters)) as TRows;
        },
      });
    }) as Parameters<typeof dataSource.transaction>[1]) as Promise<TResult>;
  }, authContext);
};
