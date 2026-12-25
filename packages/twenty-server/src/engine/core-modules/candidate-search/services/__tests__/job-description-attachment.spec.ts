import { JobDescriptionService } from 'src/engine/core-modules/candidate-search/services/job-description.service';

describe('JobDescriptionService.getJDContentFromJobAttachments', () => {
  const read = async (...names: string[]) => {
    const edges = names.map((name) => ({
      node: { name, file: [{ url: `https://files.test/${name}` }] },
    }));
    const service = new JobDescriptionService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        executeGraphQL: async () => ({
          data: { data: { attachments: { edges } } },
        }),
      } as never,
      {} as never,
    );
    const download = jest
      .spyOn(service, 'downloadAndProcessJD')
      .mockImplementation(async (_url, fileName) => `text of ${fileName}`);
    const content = await service.getJDContentFromJobAttachments(
      'project-1',
      'token-1',
    );

    return { content, download };
  };

  it('should read the JD when an offer letter is newer', async () => {
    const { content } = await read('Offer Letter.pdf', 'JD - Engineer.pdf');

    expect(content).toBe('text of JD - Engineer.pdf');
  });

  it('should read nothing when no file is named as a JD', async () => {
    const { content, download } = await read('Offer Letter.pdf');

    expect(content).toBe('');
    expect(download).not.toHaveBeenCalled();
  });
});
