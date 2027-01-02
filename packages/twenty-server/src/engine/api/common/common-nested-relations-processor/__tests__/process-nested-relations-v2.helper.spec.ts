import { FieldMetadataType, RelationType } from 'twenty-shared/types';

import { ProcessNestedRelationsV2Helper } from 'src/engine/api/common/common-nested-relations-processor/process-nested-relations-v2.helper';

const field = (id: string, name: string, target: string) => ({
  id,
  universalIdentifier: id,
  name,
  type: FieldMetadataType.RELATION,
  settings: { relationType: RelationType.MANY_TO_ONE },
  relationTargetObjectMetadataId: target,
  relationTargetFieldMetadataId: `${id}-back`,
});

const toMaps = (entities: { id: string }[]) => ({
  byUniversalIdentifier: Object.fromEntries(entities.map((e) => [e.id, e])),
  universalIdentifierById: Object.fromEntries(
    entities.map((e) => [e.id, e.id]),
  ),
  universalIdentifiersByApplicationId: {},
});

const candidateObject = {
  id: 'candidate',
  nameSingular: 'candidate',
  fieldIds: ['candidate-project'],
};

const buildArgs = (tables: Record<string, { id: string }[]>) => ({
  flatObjectMetadataMaps: toMaps([
    candidateObject,
    { id: 'project', nameSingular: 'project', fieldIds: ['project-company'] },
    { id: 'company', nameSingular: 'company', fieldIds: [] },
  ] as never),
  flatFieldMetadataMaps: toMaps([
    field('candidate-project', 'project', 'project'),
    field('project-company', 'company', 'company'),
  ]),
  parentObjectMetadataItem: candidateObject,
  relations: { project: { company: {} } },
  limit: 60,
  workspaceDataSource: {
    getRepository: (name: string) => ({
      createQueryBuilder: () => {
        const builder = {
          withDeleted: () => builder,
          setFindOptions: () => builder,
          getFindOptions: () => ({ select: {} }),
          where: () => builder,
          take: () => builder,
          getMany: async () => tables[name].map((row) => ({ ...row })),
        };

        return builder;
      },
    }),
  },
  selectedFields: { project: { name: true, company: { name: true } } },
});

describe('ProcessNestedRelationsV2Helper', () => {
  it('should load a relation of a many-to-one relation onto every parent', async () => {
    const candidates = [
      { id: 'candidate-1', projectId: 'project-1' },
      { id: 'candidate-2', projectId: 'project-1' },
    ];

    await new ProcessNestedRelationsV2Helper().processNestedRelations({
      ...buildArgs({
        project: [
          { id: 'project-1', companyId: 'company-1', deletedAt: null } as never,
        ],
        company: [{ id: 'company-1', name: 'Acme', deletedAt: null } as never],
      }),
      parentObjectRecords: candidates,
    } as never);

    for (const candidate of candidates) {
      expect(candidate).toMatchObject({
        project: {
          id: 'project-1',
          company: { id: 'company-1', name: 'Acme' },
        },
      });
      expect(candidate).not.toHaveProperty('project.deletedAt');
      expect(candidate).not.toHaveProperty('project.company.deletedAt');
    }
  });

  it('should leave out a soft-deleted relation for every parent', async () => {
    const candidates = [
      { id: 'candidate-1', projectId: 'project-1' },
      { id: 'candidate-2', projectId: 'project-1' },
    ];

    await new ProcessNestedRelationsV2Helper().processNestedRelations({
      ...buildArgs({
        project: [
          {
            id: 'project-1',
            companyId: null,
            deletedAt: '2027-01-01',
          } as never,
        ],
        company: [],
      }),
      parentObjectRecords: candidates,
    } as never);

    expect(candidates).toEqual([
      { id: 'candidate-1', projectId: null, project: null },
      { id: 'candidate-2', projectId: null, project: null },
    ]);
  });
});
