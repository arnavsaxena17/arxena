import { type ActorMetadata } from 'twenty-shared/types';

import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import {
  withLockedWorkspaceRecords,
  withWorkspaceRepository,
} from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { type GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';

type ClientContactRecord = {
  id: string;
  name: string | null;
  personId: string | null;
  companyId: string | null;
  projectId: string | null;
  clientRole: string | null;
  userId: string | null;
  workspaceMemberId: string | null;
  otherFields: object | null;
  isMain: boolean | null;
  createdAt: Date;
  deletedAt: Date | null;
  createdBy: ActorMetadata;
  updatedBy: ActorMetadata;
};

// Puts the person behind a client contact on a project and returns their contact
// row there. It keeps a row already on the project, else uses one that has no
// project yet, else copies the given row with its login and permissions.
export const ensureClientContactOnProject = async ({
  globalWorkspaceOrmManager,
  workspaceId,
  clientContactId,
  projectId,
  isMain = false,
}: {
  globalWorkspaceOrmManager: GlobalWorkspaceOrmManager;
  workspaceId: string;
  clientContactId: string;
  projectId: string;
  // Only once the workspace has the isMain column
  isMain?: boolean;
}): Promise<string | null> => {
  const clientContacts = {
    globalWorkspaceOrmManager,
    workspaceId,
    objectName: 'clientContact',
  };
  const mainFlag = isMain ? { isMain: true } : {};

  // Locked so that two new projects cannot both take the same spare row
  const { contactId, source } = await withLockedWorkspaceRecords<
    ClientContactRecord,
    { contactId: string | null; source: ClientContactRecord | null }
  >(clientContacts, async ({ findAndLock, update }) => {
    const [given] = await findAndLock({
      where: { id: clientContactId },
      withDeleted: true,
    });

    if (!given) {
      return { contactId: null, source: null };
    }

    const samePersonContacts = given.personId
      ? await findAndLock({
          where: { personId: given.personId },
          order: { createdAt: 'ASC' },
        })
      : [given].filter(({ deletedAt }) => !deletedAt);
    const existing = samePersonContacts.find(
      (contact) => contact.projectId === projectId,
    );

    if (existing || given.deletedAt) {
      return { contactId: existing?.id ?? null, source: null };
    }

    const spareContacts = samePersonContacts.filter(
      (contact) => !contact.projectId && contact.companyId === given.companyId,
    );
    const spare =
      spareContacts.find(({ id }) => id === given.id) ?? spareContacts[0];

    if (spare) {
      await update([spare.id], { projectId, ...mainFlag });
    }

    return { contactId: spare?.id ?? null, source: given };
  });

  if (contactId || !source) {
    return contactId;
  }

  return withWorkspaceRepository<ClientContactRecord, string | null>(
    clientContacts,
    async (repository) => {
      const systemActor = buildCreatedByFromSystem();

      try {
        const inserted = await repository.insert({
          name: source.name,
          personId: source.personId,
          companyId: source.companyId,
          projectId,
          clientRole: source.clientRole,
          userId: source.userId,
          workspaceMemberId: source.workspaceMemberId,
          otherFields: source.otherFields,
          createdBy: systemActor,
          updatedBy: systemActor,
          ...mainFlag,
        });

        return inserted.identifiers[0]?.id ?? null;
      } catch (error) {
        // A person has one row per project, so another request may have just
        // added it
        const added = source.personId
          ? await repository.findOne({
              where: { personId: source.personId, projectId },
            })
          : null;

        if (added) {
          return added.id;
        }

        throw error;
      }
    },
  );
};
