import { OtherFieldKeyRegistryService } from 'src/engine/core-modules/other-field-key/services/other-field-key-registry.service';
import { type OtherFieldKeyEntity } from 'src/engine/core-modules/other-field-key/other-field-key.entity';

const buildRegistry = ({
  stored = [],
  modelMatches = {},
  modelFails = false,
}: {
  stored?: Array<Partial<OtherFieldKeyEntity>>;
  modelMatches?: Record<string, string>;
  modelFails?: boolean;
} = {}) => {
  const execute = jest.fn();
  const values = jest.fn(() => ({ orIgnore: () => ({ execute }) }));
  const repository = {
    find: jest.fn(async (_workspaceId: string) =>
      stored.map((entry, index) => ({
        id: `id-${index}`,
        label: null,
        description: null,
        type: null,
        aliases: [],
        source: 'ai_column',
        ...entry,
      })),
    ),
    update: jest.fn(),
    createQueryBuilder: jest.fn(() => ({
      insert: () => ({ into: () => ({ values }) }),
    })),
  };
  const match = jest.fn(async () => {
    if (modelFails) {
      throw new Error('model down');
    }

    return new Map(Object.entries(modelMatches));
  });
  const service = new OtherFieldKeyRegistryService(
    repository as never,
    { match } as never,
  );

  return { service, repository, match, values };
};

describe('OtherFieldKeyRegistryService', () => {
  it('should reuse an AI column already on the rows when a criterion is re-worded with an abbreviation', async () => {
    const { service, match } = buildRegistry();

    const resolutions = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'exp15Plus', type: 'enum' }],
      observed: [
        { key: 'experience15Plus', label: 'Experience15plus', type: 'enum' },
      ],
      source: 'fitment',
    });

    expect(resolutions).toEqual([
      {
        proposedKey: 'exp15Plus',
        key: 'experience15Plus',
        matchedBy: 'fingerprint',
      },
    ]);
    expect(match).not.toHaveBeenCalled();
  });

  it('should reuse a column the model judges to hold the same fact', async () => {
    const { service, repository } = buildRegistry({
      stored: [
        {
          key: 'ceramicInsulatorSanitary',
          label: 'Ceramic insulator sanitary',
          type: 'enum',
        },
      ],
      modelMatches: { ceramicEmployerOps: 'ceramicInsulatorSanitary' },
    });

    const resolutions = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [
        {
          key: 'ceramicEmployerOps',
          description: 'Ops role at a ceramic insulator or sanitaryware maker',
          type: 'enum',
        },
      ],
      source: 'fitment',
    });

    expect(resolutions[0]).toMatchObject({
      key: 'ceramicInsulatorSanitary',
      matchedBy: 'model',
    });
    expect(repository.update).toHaveBeenCalledWith(
      'w',
      { id: 'id-0' },
      { aliases: ['ceramicEmployerOps'] },
    );
  });

  it('should register a new key when the model finds no match', async () => {
    const { service, values } = buildRegistry({
      stored: [{ key: 'experience15Plus', type: 'enum' }],
    });

    const resolutions = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'openToAbuRoad', type: 'enum' }],
      source: 'fitment',
    });

    expect(resolutions[0]).toMatchObject({
      key: 'openToAbuRoad',
      matchedBy: 'new',
    });
    expect(values).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'openToAbuRoad', source: 'fitment' }),
    ]);
  });

  it('should keep different thresholds apart', async () => {
    const { service } = buildRegistry({
      stored: [{ key: 'experience15Plus', type: 'enum' }],
    });

    const [resolution] = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'exp10Plus', type: 'enum' }],
      source: 'fitment',
      useModel: false,
    });

    expect(resolution).toMatchObject({ key: 'exp10Plus', matchedBy: 'new' });
  });

  it('should not reuse a column with a different answer shape', async () => {
    const { service } = buildRegistry({
      stored: [{ key: 'experience15Plus', type: 'text' }],
    });

    const [resolution] = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'exp15Plus', type: 'enum' }],
      source: 'ai_column',
      useModel: false,
    });

    expect(resolution.matchedBy).toBe('new');
  });

  it('should give two criteria in one batch two columns even when they share words', async () => {
    const { service } = buildRegistry({
      stored: [{ key: 'experience15Plus', type: 'enum' }],
    });

    const resolutions = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [
        { key: 'exp15Plus', type: 'enum' },
        { key: 'experience_15_plus', type: 'enum' },
      ],
      source: 'fitment',
      useModel: false,
    });

    expect(resolutions[0]).toMatchObject({
      key: 'experience15Plus',
      matchedBy: 'fingerprint',
    });
    expect(resolutions[1].matchedBy).toBe('new');
    expect(resolutions[1].key).not.toBe('experience15Plus');
  });

  it('should leave code-owned fitment keys alone', async () => {
    const { service, match } = buildRegistry();

    const [resolution] = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'fitmentOutcome', type: 'enum' }],
      source: 'fitment',
    });

    expect(resolution).toEqual({
      proposedKey: 'fitmentOutcome',
      key: 'fitmentOutcome',
      matchedBy: 'exact',
    });
    expect(match).not.toHaveBeenCalled();
  });

  it('should still write when the model call fails', async () => {
    const { service } = buildRegistry({
      stored: [{ key: 'ceramicInsulatorSanitary', type: 'enum' }],
      modelFails: true,
    });

    const [resolution] = await service.resolve({
      workspaceId: 'w',
      scope: 'person',
      proposals: [{ key: 'ceramicEmployerOps', type: 'enum' }],
      source: 'fitment',
    });

    expect(resolution).toMatchObject({
      key: 'ceramicEmployerOps',
      matchedBy: 'new',
    });
  });
});
