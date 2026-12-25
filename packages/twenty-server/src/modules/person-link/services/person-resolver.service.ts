import { Injectable, Logger } from '@nestjs/common';

import chunk from 'lodash.chunk';
import { isDefined } from 'twenty-shared/utils';
import { type ObjectLiteral } from 'typeorm';
import { v4 } from 'uuid';

import { ActorFromAuthContextService } from 'src/engine/core-modules/actor/services/actor-from-auth-context.service';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { type QueryDeepPartialEntityWithNestedRelationFields } from 'src/engine/twenty-orm/entity-manager/types/query-deep-partial-entity-with-nested-relation-fields.type';
import { type WorkspaceRepository } from 'src/engine/twenty-orm/repository/workspace.repository';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import {
  type PersonIdentity,
  type PersonResolution,
} from 'src/modules/person-link/types/person-identity.type';
import {
  findMatchingPerson,
  type KnownPerson,
} from 'src/modules/person-link/utils/find-matching-person.util';
import {
  canIdentifyPerson,
  normalizePersonIdentity,
  type NormalizedPersonIdentity,
  toEmailKey,
  toLinkedinKey,
  toPhoneKey,
  toTextKey,
} from 'src/modules/person-link/utils/normalize-person-identity.util';

const IDENTITIES_PER_BATCH = 100;
const LOCK_OPTIONS = { ms: 100, maxRetries: 300, ttl: 30_000 };

type PersonRow = ObjectLiteral & {
  id: string;
  deletedAt?: string | Date | null;
  uniqueStringKey?: string | null;
  name?: { firstName?: string | null; lastName?: string | null } | null;
  emails?: {
    primaryEmail?: string | null;
    additionalEmails?: string[] | null;
  } | null;
  phones?: { primaryPhoneNumber?: string | null } | null;
  linkedinLink?: { primaryLinkUrl?: string | null } | null;
  companyId?: string | null;
  jobCompanyName?: string | null;
};

type ResolveManyArgs = {
  workspaceId: string;
  identities: PersonIdentity[];
  // Recorded as the creator of new People; defaults to the system
  authContext?: WorkspaceAuthContext;
  // Off for dry runs: reports what would happen without writing anything, so
  // the id of a "created" Person is made up
  shouldWrite?: boolean;
};

// The one place that decides whether a Candidate or Client Contact belongs to an
// existing Person or needs a new one
@Injectable()
export class PersonResolverService {
  private readonly logger = new Logger(PersonResolverService.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly cacheLockService: CacheLockService,
    private readonly actorFromAuthContextService: ActorFromAuthContextService,
  ) {}

  async resolveOne({
    identity,
    ...options
  }: Omit<ResolveManyArgs, 'identities'> & {
    identity: PersonIdentity;
  }): Promise<PersonResolution> {
    const [resolution] = await this.resolveMany({
      ...options,
      identities: [identity],
    });

    return resolution;
  }

  // Returns one resolution per identity, in the same order
  async resolveMany({
    workspaceId,
    identities,
    authContext = buildSystemAuthContext(workspaceId),
    shouldWrite = true,
  }: ResolveManyArgs): Promise<PersonResolution[]> {
    const resolutions: PersonResolution[] = [];

    // A dry run stays in one batch: nothing is stored that a later batch could
    // find
    const batches = shouldWrite
      ? chunk(identities, IDENTITIES_PER_BATCH)
      : [identities];

    for (const batch of batches) {
      const normalizedBatch = batch.map(normalizePersonIdentity);
      const resolveBatch = () =>
        this.resolveBatch({
          workspaceId,
          identities: normalizedBatch,
          authContext,
          shouldWrite,
        });

      if (!shouldWrite) {
        resolutions.push(...(await resolveBatch()));
        continue;
      }

      // Lookup and insert have to be one step, or two people adding the same
      // contact at once would each create a Person
      resolutions.push(
        ...(await this.cacheLockService.withLock(
          () =>
            resolveBatch().catch((error) => {
              // Writers outside this service can still insert the same email in
              // between; a second lookup then finds that Person
              this.logger.warn(
                `Person resolve failed, retrying once: ${error instanceof Error ? error.message : String(error)}`,
              );

              return resolveBatch();
            }),
          `person-link:${workspaceId}`,
          LOCK_OPTIONS,
        )),
      );
    }

    return resolutions;
  }

  private async resolveBatch({
    workspaceId,
    identities,
    authContext,
    shouldWrite,
  }: {
    workspaceId: string;
    identities: NormalizedPersonIdentity[];
    authContext: WorkspaceAuthContext;
    shouldWrite: boolean;
  }): Promise<PersonResolution[]> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const personRepository =
          await this.globalWorkspaceOrmManager.getRepository<PersonRow>(
            workspaceId,
            'person',
            { shouldBypassPermissionChecks: true },
          );
        const columnNames = new Set(
          personRepository.metadata.columns.map(
            ({ propertyName }) => propertyName,
          ),
        );
        const knownPeople = await this.findPossiblePeople(
          personRepository,
          identities,
          columnNames,
        );
        const peopleToInsert: Record<string, unknown>[] = [];
        const personIdsToRestore = new Set<string>();

        const resolutions = identities.map((identity): PersonResolution => {
          const match = findMatchingPerson(identity, knownPeople);

          if (isDefined(match)) {
            const { person, reason } = match;

            if (!person.isDeleted) {
              return { outcome: 'matched', personId: person.id, reason };
            }

            person.isDeleted = false;
            personIdsToRestore.add(person.id);

            return { outcome: 'restored', personId: person.id, reason };
          }

          if (!canIdentifyPerson(identity)) {
            return { outcome: 'missing', personId: null };
          }

          const id = v4();

          peopleToInsert.push(this.buildPerson(id, identity, columnNames));
          // Later rows of the same batch must find the Person this row creates
          knownPeople.push({
            id,
            isDeleted: false,
            uniqueStringKey: identity.uniqueStringKey,
            nameKey: identity.nameKey,
            emails: identity.email === '' ? [] : [identity.email],
            phoneKey: identity.phoneKey,
            linkedinKey: identity.linkedinKey,
            companyId: identity.companyId,
            companyNameKey: identity.companyNameKey,
          });

          return { outcome: 'created', personId: id };
        });

        if (!shouldWrite) {
          return resolutions;
        }

        for (const personId of personIdsToRestore) {
          await personRepository.restore(personId);
        }

        if (peopleToInsert.length > 0) {
          await this.insertPeople(
            personRepository,
            peopleToInsert,
            authContext,
          );
        }

        return resolutions;
      },
      buildSystemAuthContext(workspaceId),
    );
  }

  private async findPossiblePeople(
    personRepository: WorkspaceRepository<PersonRow>,
    identities: NormalizedPersonIdentity[],
    columnNames: Set<string>,
  ): Promise<KnownPerson[]> {
    const collect = (key: keyof NormalizedPersonIdentity): string[] => [
      ...new Set(
        identities
          .map((identity) => identity[key])
          .filter(
            (value): value is string =>
              typeof value === 'string' && value !== '',
          ),
      ),
    ];
    const conditions: [string, Record<string, unknown>][] = [];
    const addCondition = (sql: string, name: string, values: string[]) => {
      if (values.length > 0) {
        conditions.push([sql, { [name]: values }]);
      }
    };
    const emails = collect('email');

    addCondition('person.id IN (:...ids)', 'ids', collect('personId'));
    addCondition(
      'LOWER(person.emailsPrimaryEmail) IN (:...emails)',
      'emails',
      emails,
    );
    emails.forEach((email, index) =>
      conditions.push([
        `person.emailsAdditionalEmails @> :email${index}::jsonb`,
        { [`email${index}`]: JSON.stringify([email]) },
      ]),
    );
    // A loose filter; the exact comparison happens on the extracted profile id
    collect('linkedinKey').forEach((linkedinKey, index) =>
      conditions.push([
        `(POSITION(:linkedin${index} IN LOWER(person.linkedinLinkPrimaryLinkUrl)) > 0 OR POSITION(:linkedinEncoded${index} IN LOWER(person.linkedinLinkPrimaryLinkUrl)) > 0)`,
        {
          [`linkedin${index}`]: linkedinKey,
          [`linkedinEncoded${index}`]:
            encodeURIComponent(linkedinKey).toLowerCase(),
        },
      ]),
    );
    addCondition(
      `RIGHT(REGEXP_REPLACE(person.phonesPrimaryPhoneNumber, '[^0-9]', '', 'g'), 10) IN (:...phones)`,
      'phones',
      collect('phoneKey'),
    );
    addCondition(
      `LOWER(TRIM(CONCAT_WS(' ', TRIM(person.nameFirstName), TRIM(person.nameLastName)))) IN (:...names)`,
      'names',
      collect('nameKey'),
    );

    if (columnNames.has('uniqueStringKey')) {
      addCondition(
        'person.uniqueStringKey IN (:...uniqueStringKeys)',
        'uniqueStringKeys',
        collect('uniqueStringKey'),
      );
    }

    if (conditions.length === 0) {
      return [];
    }

    const queryBuilder = personRepository.createQueryBuilder('person');

    for (const [sql, parameters] of conditions) {
      queryBuilder.orWhere(sql, parameters);
    }

    const people = await queryBuilder
      .withDeleted()
      .orderBy('person.createdAt', 'ASC')
      .getMany();

    return people.map((person) => ({
      id: person.id,
      isDeleted: isDefined(person.deletedAt),
      uniqueStringKey: person.uniqueStringKey ?? '',
      nameKey: toTextKey(
        `${person.name?.firstName ?? ''} ${person.name?.lastName ?? ''}`,
      ),
      emails: [
        person.emails?.primaryEmail,
        ...(Array.isArray(person.emails?.additionalEmails)
          ? person.emails.additionalEmails
          : []),
      ].map((email) => toEmailKey(email)),
      phoneKey: toPhoneKey(person.phones?.primaryPhoneNumber),
      linkedinKey: toLinkedinKey(person.linkedinLink?.primaryLinkUrl),
      companyId: person.companyId ?? '',
      companyNameKey: toTextKey(person.jobCompanyName),
    }));
  }

  private buildPerson(
    id: string,
    identity: NormalizedPersonIdentity,
    columnNames: Set<string>,
  ): Record<string, unknown> {
    return {
      id,
      name: { firstName: identity.firstName, lastName: identity.lastName },
      ...(identity.email === ''
        ? {}
        : { emails: { primaryEmail: identity.email, additionalEmails: null } }),
      ...(isDefined(identity.phones) ? { phones: identity.phones } : {}),
      ...(identity.linkedinKey === ''
        ? {}
        : {
            linkedinLink: {
              primaryLinkUrl: identity.linkedinUrl,
              primaryLinkLabel: '',
              secondaryLinks: null,
            },
          }),
      ...(identity.companyId === '' ? {} : { companyId: identity.companyId }),
      ...(identity.companyName !== '' && columnNames.has('jobCompanyName')
        ? { jobCompanyName: identity.companyName }
        : {}),
      ...(identity.uniqueStringKey !== '' && columnNames.has('uniqueStringKey')
        ? { uniqueStringKey: identity.uniqueStringKey }
        : {}),
    };
  }

  private async insertPeople(
    personRepository: WorkspaceRepository<PersonRow>,
    people: Record<string, unknown>[],
    authContext: WorkspaceAuthContext,
  ): Promise<void> {
    const lastPosition =
      (await personRepository.maximum('position', undefined)) ?? 0;
    const peopleWithActor =
      await this.actorFromAuthContextService.injectActorFieldsOnCreate({
        records: people.map((person, index) => ({
          ...person,
          position: lastPosition + index + 1,
        })),
        objectMetadataNameSingular: 'person',
        authContext,
      });

    await personRepository.insert(
      peopleWithActor as QueryDeepPartialEntityWithNestedRelationFields<PersonRow>[],
    );
  }
}
