import { nextNaukriPage } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { naukriDraftToOutreachRow } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
import { SaveNaukriProfileTool } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/save-naukri-profile-tool';

const draft = (overrides: Record<string, unknown> = {}) => ({
  fullName: 'Asha Rao',
  jobTitle: 'Plant Manager',
  jobCompanyName: 'Acme Foods',
  linkedinUrl: '',
  emailAddress: 'asha@example.com',
  dataSource: 'resdex_naukri',
  uniqueStringKey: 'resdex:1',
  phoneNumber: '+919876543210',
  profileUrl: 'https://resdex.naukri.com/v3/preview?uniqId=abc',
  experience: [{ title: { name: 'Plant Manager' } }],
  education: [],
  ...overrides,
});

const runResult = {
  newRows: 1,
  alreadyOnTab: 0,
  fetchedTotal: 1,
  judgedPassTotal: 1,
  stopReason: 'batch',
};

const buildTool = ({
  transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]),
  recordBatch = jest.fn().mockResolvedValue(runResult),
  runQuery = jest.fn().mockResolvedValue({ ...runResult, pagesFetched: 1 }),
} = {}) =>
  new SaveNaukriProfileTool(
    { transformCandidatesBatch } as never,
    { recordBatch, runQuery } as never,
  );

const context = { workspaceId: 'ws-1', projectId: 'proj-1' };

describe('SaveNaukriProfileTool', () => {
  it('should record transformed rows through the sourcing pipeline and return its contract', async () => {
    const transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]);
    const recordBatch = jest.fn().mockResolvedValue(runResult);
    const tool = buildTool({ transformCandidatesBatch, recordBatch });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', profiles: [{ jsUserName: 'Asha Rao' }] },
      context,
    );

    expect(transformCandidatesBatch).toHaveBeenCalledWith(
      [{ jsUserName: 'Asha Rao' }],
      'resdex_naukri',
      expect.objectContaining({ projectId: 'proj-1', jobName: 'Naukri' }),
    );
    expect(recordBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: 'snapshot',
        normalized: expect.objectContaining({
          source: 'naukri',
          rows: [
            expect.objectContaining({
              name: 'Asha Rao',
              email: 'asha@example.com',
              otherFields: expect.objectContaining({
                phoneNumber: '+919876543210',
              }),
            }),
          ],
        }),
      }),
    );
    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({
      fetchedTotal: 1,
      judgedPassTotal: 1,
      transformed: 1,
      skipped: 0,
    });
  });

  it('should judge hiring Excel rows at the profile stage', async () => {
    const recordBatch = jest.fn().mockResolvedValue(runResult);
    const tool = buildTool({ recordBatch });

    await tool.execute(
      { dataSource: 'hiring_naukri', profiles: [{}] },
      context,
    );

    expect(recordBatch).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'profile' }),
    );
  });

  it('should count profiles the transformer could not name as skipped', async () => {
    const tool = buildTool({
      transformCandidatesBatch: jest
        .fn()
        .mockResolvedValue([draft(), draft({ fullName: '' })]),
    });

    const output = await tool.execute(
      { dataSource: 'hiring_naukri', profiles: [{}, {}] },
      context,
    );

    expect(output.result).toMatchObject({ transformed: 1, skipped: 1 });
  });

  it('should fail without recording when no profile transforms', async () => {
    const recordBatch = jest.fn();
    const tool = buildTool({
      transformCandidatesBatch: jest.fn().mockResolvedValue([]),
      recordBatch,
    });

    const output = await tool.execute(
      { dataSource: 'rms_naukri', profiles: [{ nope: true }] },
      context,
    );

    expect(output.success).toBe(false);
    expect(recordBatch).not.toHaveBeenCalled();
  });

  it('should require a projectId', async () => {
    const output = await buildTool().execute(
      { dataSource: 'resdex_naukri', profiles: [{}] },
      { workspaceId: 'ws-1' },
    );

    expect(output.success).toBe(false);
    expect(output.message).toContain('projectId');
  });

  it('should run fromOpenSearch as a naukri resdex query', async () => {
    const runQuery = jest
      .fn()
      .mockResolvedValue({ ...runResult, pagesFetched: 2 });
    const tool = buildTool({ runQuery });

    const output = await tool.execute(
      {
        dataSource: 'resdex_naukri',
        fromOpenSearch: { tabUrlContains: 'sid=42' },
      },
      context,
    );

    expect(runQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'naukri',
        variant: 'resdex',
        query: { url: 'sid=42' },
      }),
    );
    expect(output.success).toBe(true);
  });

  it('should warn when a raw batch has exactly 40 rows', async () => {
    const output = await buildTool().execute(
      {
        dataSource: 'resdex_naukri',
        profiles: Array.from({ length: 40 }, () => ({})),
      },
      context,
    );

    expect(output.result).toMatchObject({
      warning: expect.stringContaining('160'),
    });
  });
});

describe('naukriDraftToOutreachRow', () => {
  it('should turn each screening answer into its own tab column', () => {
    const row = naukriDraftToOutreachRow(
      draft({
        qaFields: { 'Ans(Willing to relocate to Pune?)': 'Yes' },
      }) as never,
    );

    expect(row.otherFields).toMatchObject({
      'Q: Willing to relocate to Pune?': 'Yes',
    });
    expect(row.about).toContain('Willing to relocate to Pune?');
  });
});

describe('nextNaukriPage', () => {
  it('should read 500 resumes in 4 pages of 160', () => {
    expect(nextNaukriPage(1, 160, 500)).toBe(2);
    expect(nextNaukriPage(3, 160, 500)).toBe(4);
    expect(nextNaukriPage(4, 20, 500)).toBeUndefined();
  });

  it('should stop on a short or empty page when the total is unknown', () => {
    expect(nextNaukriPage(1, 160, null)).toBe(2);
    expect(nextNaukriPage(2, 40, null)).toBeUndefined();
    expect(nextNaukriPage(2, 0, null)).toBeUndefined();
  });
});
