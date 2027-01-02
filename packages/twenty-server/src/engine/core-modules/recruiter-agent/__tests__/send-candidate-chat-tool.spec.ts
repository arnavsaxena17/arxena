import { RecruiterAgentToolServiceImpl } from 'src/engine/core-modules/recruiter-agent/services/recruiter-agent-tool.service';
import { formatCandidateChat } from 'src/engine/core-modules/recruiter-agent/utils/format-candidate-chat.util';

const asha = {
  candidateId: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  projectName: 'Plant Head',
};

const run = async ({
  matches,
  chat = 'the chat',
  sent = true,
}: {
  matches: object[];
  chat?: string | null;
  sent?: boolean;
}) => {
  const notifyRecruiter = jest
    .fn()
    .mockResolvedValue({ sent, reason: 'window closed' });
  const unused = Array.from({ length: 14 }, () => ({}));
  const service = new (RecruiterAgentToolServiceImpl as never as new (
    ...services: object[]
  ) => RecruiterAgentToolServiceImpl)({ notifyRecruiter }, ...unused, {
    findCandidates: jest.fn().mockResolvedValue(matches),
    readChat: jest.fn().mockResolvedValue(chat),
  });
  const output = await service
    .generateRecruiterAgentTools({
      workspaceId: 'w1',
      userWorkspaceId: 'u1',
      projectId: 'p1',
    } as never)
    .send_candidate_chat.execute?.({ name: 'asha' } as never, {} as never);

  return { output, notifyRecruiter };
};

describe('send_candidate_chat', () => {
  it('should send the chat when one candidate matches', async () => {
    const { output, notifyRecruiter } = await run({ matches: [asha] });

    expect(output).toMatchObject({ success: true });
    expect(notifyRecruiter).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'p1',
        text: 'the chat',
        isTemplateAllowed: false,
      }),
    );
  });

  it('should send nothing when the name is ambiguous, unknown or has no chat', async () => {
    for (const input of [
      { matches: [asha, { ...asha, candidateId: 'c2' }] },
      { matches: [] },
      { matches: [asha], chat: null },
    ]) {
      expect((await run(input)).notifyRecruiter).not.toHaveBeenCalled();
    }
  });

  it('should hand the chat back when WhatsApp cannot take it', async () => {
    const { output } = await run({ matches: [asha], sent: false });

    expect(output).toMatchObject({
      success: false,
      result: { chat: 'the chat' },
    });
  });
});

describe('formatCandidateChat', () => {
  const row = (name: string, message: string, status = 'sent') => ({
    id: message,
    name,
    message,
    createdAt: '2027-01-02T08:35:00.000Z',
    updatedAt: '',
    position: 1,
    whatsappDeliveryStatus: status,
  });

  it('should name who wrote each message and mark failed ones', () => {
    const chat = formatCandidateChat({
      candidateName: 'Asha Rao',
      projectName: 'Plant Head',
      rows: [
        row('botMessage', 'Are you open to it?', 'failed'),
        row('candidateMessage', 'Yes', 'receivedFromCandidate'),
      ],
    });

    expect(chat).toMatch(/^Chat with Asha Rao \(Plant Head\)\n\n\*Us\*, 2 Jan/);
    expect(chat).toMatch(/\(not delivered\)\nAre you open to it\?/);
    expect(chat).toMatch(/\*Asha Rao\*, .*\nYes$/);
  });

  it('should return null when there are no messages', () => {
    expect(
      formatCandidateChat({ candidateName: 'A', projectName: null, rows: [] }),
    ).toBeNull();
  });
});
