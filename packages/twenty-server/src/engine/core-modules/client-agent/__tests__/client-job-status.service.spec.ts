import { ClientJobStatusService } from 'src/engine/core-modules/client-agent/services/client-job-status.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

const buildService = ({
  projects,
  canViewShortlists = true,
}: {
  projects: Array<Record<string, unknown>>;
  canViewShortlists?: boolean;
}) => {
  const query = jest.fn(async (sql: string, _parameters?: unknown[]) => {
    if (sql.includes('"_project" p')) return projects;
    if (sql.includes('COUNT(*)')) return [{ decision: 'PENDING', count: '2' }];
    if (sql.includes('"_candidate"')) {
      return [
        {
          candidateId: 'candidate-1',
          name: 'Asha Rao',
          decision: 'PENDING',
          feedback: null,
        },
      ];
    }

    return [];
  });

  return {
    query,
    service: new ClientJobStatusService(
      { query } as never,
      {
        getAccess: jest.fn().mockResolvedValue({ canViewShortlists }),
      } as never,
    ),
  };
};

const opsHead = {
  id: 'project-1',
  name: 'Ops Head',
  searchName: null,
  jobLocation: 'Abu Road',
  projectStatus: 'OPEN',
  isActive: true,
};
const request = { workspaceId: WORKSPACE_ID, clientContactId: 'client-1' };

describe('ClientJobStatusService', () => {
  it('gives an unlinked job the same answer as one that does not exist', async () => {
    const { service, query } = buildService({ projects: [opsHead] });

    const unlinked = await service.getStatus({
      ...request,
      projectId: 'someone-elses-project',
    });
    const missing = await service.getStatus({ ...request, job: 'no such job' });

    expect(unlinked).toEqual({ kind: 'not_found' });
    expect(missing).toEqual(unlinked);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('reads nothing without a client contact', async () => {
    const { service, query } = buildService({ projects: [opsHead] });

    await expect(
      service.getStatus({ ...request, clientContactId: null }),
    ).resolves.toEqual({ kind: 'not_found' });
    expect(query).not.toHaveBeenCalled();
  });

  it('returns exactly the fields a client may see', async () => {
    const { service } = buildService({ projects: [opsHead] });

    const result = await service.getStatus({
      ...request,
      job: 'the ops head job',
    });

    expect(result).toEqual({
      kind: 'status',
      status: {
        job: {
          id: 'project-1',
          name: 'Ops Head',
          location: 'Abu Road',
          status: 'OPEN',
        },
        sharedCandidates: {
          total: 2,
          byDecision: { PENDING: 2 },
          candidates: [
            {
              candidateId: 'candidate-1',
              name: 'Asha Rao',
              decision: 'PENDING',
              feedback: null,
            },
          ],
        },
        notes: [],
        withRecruiter: [],
        yourNextSteps: ['Give a decision on 2 shared candidate(s)'],
      },
    });
  });

  it('only ever queries shared candidates and items labelled for the client', async () => {
    const { service, query } = buildService({ projects: [opsHead] });

    await service.getStatus({ ...request, job: 'ops head' });

    const queries = query.mock.calls.map(([sql]) => sql);

    for (const sql of queries.filter((entry) =>
      entry.includes('"_candidate"'),
    )) {
      expect(sql).toContain('"sharedAt" IS NOT NULL');
    }

    for (const sql of queries.filter((entry) => entry.includes('Target'))) {
      expect(sql).toContain(`->> 'audience' = 'CLIENT'`);
    }
  });

  it('leaves out who was shared when the contact may not view shortlists', async () => {
    const { service } = buildService({
      projects: [opsHead],
      canViewShortlists: false,
    });

    const result = await service.getStatus({ ...request, job: 'ops head' });

    expect(JSON.stringify(result)).toContain('"total":2');
    expect(JSON.stringify(result)).not.toContain('Asha Rao');
  });
});
