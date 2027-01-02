import { CandidateNewsListener } from 'src/engine/core-modules/recruiter-agent/listeners/candidate-news.listener';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = (candConversationStatus: string | null) => {
  const publish = jest.fn().mockResolvedValue(undefined);
  const add = jest.fn().mockResolvedValue(undefined);
  const listener = new CandidateNewsListener(
    { publish } as never,
    {
      query: jest
        .fn()
        .mockResolvedValue([
          { name: 'Asha Rao', projectId: 'p1', candConversationStatus },
        ]),
    } as never,
    { add } as never,
  );

  return { listener, publish, add };
};

const payload = (name: string, updatedFields?: string[]) =>
  ({
    workspaceId: WORKSPACE_ID,
    events: [
      {
        recordId: 'a1',
        properties: { after: { name, targetCandidateId: 'c1' }, updatedFields },
      },
    ],
  }) as never;

describe('CandidateNewsListener attachments', () => {
  it.each([
    ['AshaRao.pdf', null, 1],
    ['Asha Rao - CV.docx', 'TALKING', 1],
    // Could be a payslip until the chat files it as the CV
    ['AshaRao.pdf', 'TALKING', 0],
    ['Asha Rao - Signed Offer Letter.pdf', null, 0],
    ['photo.jpg', null, 0],
  ])(
    'should report %s (chat status %s) and queue %i score',
    async (name, status, scores) => {
      const { listener, publish, add } = build(status);

      await listener.handleAttachmentCreated(payload(name));

      expect(add).toHaveBeenCalledTimes(scores);
      expect(publish).toHaveBeenCalledTimes(1);
    },
  );

  it('should still report the file when the queue is down', async () => {
    const { listener, publish, add } = build(null);

    add.mockRejectedValue(new Error('redis down'));
    await listener.handleAttachmentCreated(payload('AshaRao.pdf'));

    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('should score a file once the chat renames it as the CV', async () => {
    const { listener, add } = build('TALKING');

    await listener.handleAttachmentRenamed(
      payload('Asha Rao - CV.pdf', ['name']),
    );
    await listener.handleAttachmentRenamed(
      payload('Asha Rao - CV.pdf', ['targetPersonId']),
    );

    expect(add).toHaveBeenCalledTimes(1);
  });
});
