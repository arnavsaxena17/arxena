import { SaveOutreachPeopleToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';

const person = (
  id: string,
  otherFields: Record<string, unknown>,
  linkedinUrl = '',
) => ({
  id,
  name: `Person ${id}`,
  title: 'Plant Head',
  companyId: '',
  companyName: 'Acme',
  linkedinUrl,
  warmPath: '—',
  stage: 'queued',
  email: '',
  otherFields,
});

describe('SaveOutreachPeopleToCrmService', () => {
  const tabPeople = [
    person('r1', { dataSource: 'resdex_naukri', fitmentOutcome: 'pass' }),
    person('r2', { dataSource: 'resdex_naukri', fitment_outcome: 'fail' }),
    person('r3', { dataSource: 'hiring_naukri', fitmentOutcome: 'unknown' }),
    person('l1', {}, 'https://www.linkedin.com/in/someone'),
  ];
  const cache = { get: jest.fn() };
  const processCandidates = { queueRawDataForProcessing: jest.fn() };
  const authToken = { resolveOrMint: jest.fn(async () => 'token') };
  const orm = {
    executeInWorkspaceContext: jest.fn(async (callback: () => unknown) =>
      callback(),
    ),
    getRepository: jest.fn(async () => ({
      findOne: jest.fn(async () => ({
        id: 'project-1',
        name: 'Ops Head',
        recruiterId: 'member-1',
      })),
    })),
  };
  const service = new SaveOutreachPeopleToCrmService(
    cache as never,
    processCandidates as never,
    authToken as never,
    orm as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    cache.get.mockResolvedValue({ people: tabPeople });
  });

  it('should save every row but the failed ones, each under its own source', async () => {
    const result = await service.execute({
      workspaceId: 'ws-1',
      input: { projectId: 'project-1' },
    });

    expect(result.success).toBe(true);
    expect(result.queued).toBe(3);
    expect(result.bySource).toEqual({
      resdex_naukri: 1,
      hiring_naukri: 1,
      linkedin_search: 1,
    });
    expect(result.skippedByOutcome.fail).toBe(1);

    const [rows, dataSource, projectId, jobName, recruiterId, , origin] =
      processCandidates.queueRawDataForProcessing.mock.calls[0];

    expect(dataSource).toBe('people_tab');
    expect(projectId).toBe('project-1');
    expect(jobName).toBe('Ops Head');
    expect(recruiterId).toBe('member-1');
    expect(origin).toBe('people-tab-save-to-crm');
    expect(rows[0]).toMatchObject({
      name: 'Person r1',
      dataSource: 'resdex_naukri',
      fitmentOutcome: 'pass',
    });
  });

  it('should save exactly the rows named, even a failed one', async () => {
    const result = await service.execute({
      workspaceId: 'ws-1',
      input: {
        projectId: 'project-1',
        rowIds: ['r2', 'missing'],
        enrollInOutreach: true,
      },
    });

    expect(result.queued).toBe(1);
    expect(result.byOutcome.fail).toBe(1);
    expect(result.notOnTab).toBe(1);
    expect(processCandidates.queueRawDataForProcessing.mock.calls[0][6]).toBe(
      'gtm-people-tab-enroll',
    );
  });

  it('should save only passing rows when asked', async () => {
    const result = await service.execute({
      workspaceId: 'ws-1',
      input: { projectId: 'project-1', outcomes: ['pass'] },
    });

    expect(result.queued).toBe(1);
    expect(result.skippedByOutcome).toMatchObject({
      fail: 1,
      unknown: 1,
      unjudged: 1,
    });
  });

  it('should queue nothing when the tab is empty', async () => {
    cache.get.mockResolvedValue({ people: [] });

    const result = await service.execute({
      workspaceId: 'ws-1',
      input: { projectId: 'project-1' },
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('empty');
    expect(processCandidates.queueRawDataForProcessing).not.toHaveBeenCalled();
  });
});
