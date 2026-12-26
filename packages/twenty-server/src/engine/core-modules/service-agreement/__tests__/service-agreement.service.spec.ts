import { ServiceAgreementStatusService } from 'src/engine/core-modules/service-agreement/services/service-agreement-status.service';
import { ServiceAgreementService } from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import { type SignedAgreementCheck } from 'src/engine/core-modules/service-agreement/services/signed-agreement-check.service';

jest.mock(
  'src/engine/core-modules/arx-chat/utils/attachment-processes',
  () => ({
    AttachmentProcessingService: jest.fn(() => ({
      createAttachmentFromBuffer: async () => ({ id: 'attachment-1' }),
    })),
  }),
);

const scope = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  clientContactId: 'contact-1',
  projectId: 'project-1',
};
const details = { legalName: 'Example Industries Private Limited' };
const pdf = {
  buffer: Buffer.from('pdf'),
  filename: 'signed.pdf',
  mimeType: 'application/pdf',
};

const buildService = ({
  settings = {
    templateId: 'arxena',
    isClientSendingEnabled: true,
    terms: {},
  } as object | null,
  row = {} as Record<string, unknown>,
  missingTerms = [] as string[],
  check = { outcome: 'signed' } as SignedAgreementCheck,
  sent = { messageId: 'message-1' } as object | null,
  sendEmail = jest.fn().mockResolvedValue(undefined),
} = {}) => {
  const statusService = new ServiceAgreementStatusService(
    {
      query: async () => [
        {
          clientContactId: 'contact-1',
          contactName: 'Asha Rao',
          personId: 'person-1',
          contactEmail: null,
          mailboxId: 'mailbox-1',
          phone: '9876543210',
          callingCode: '+91',
          companyId: 'company-1',
          companyName: 'Example Industries',
          status: null,
          sentAt: null,
          signedAt: null,
          hasAgreementFields: true,
          latestProjectId: 'project-1',
          latestProjectName: 'Plant Head',
          ...row,
        },
      ],
    } as never,
    { get: async () => (settings ? [{ value: settings }] : []) } as never,
  );
  const sender = {
    sendMedia: jest.fn().mockResolvedValue(sent),
    getAgentPhoneNumberId: () => 'agent-number',
  };
  const companies = {
    findOneOrFail: async () => ({ id: 'company-1' }),
    update: jest.fn(),
  };
  const people = {
    findOneOrFail: async () => ({ id: 'person-1', emails: {} }),
    update: jest.fn(),
  };
  const publish = jest.fn().mockResolvedValue(undefined);

  return {
    sender,
    companies,
    people,
    sendEmail,
    publish,
    service: new ServiceAgreementService(
      statusService,
      {
        render: async () => ({
          buffer: pdf.buffer,
          filename: 'Service Agreement.pdf',
          missingTerms,
        }),
      } as never,
      { send: sendEmail } as never,
      { check: async () => check } as never,
      sender as never,
      { storeAsAgentChatFile: async () => ({ id: 'file-1' }) } as never,
      { log: jest.fn() } as never,
      { publish } as never,
      {
        isOptedOut: async () => false,
        consumeOutboundSlot: async () => true,
      } as never,
      {} as never,
      { getToken: async () => 'token' } as never,
      {
        getRepository: async (_workspaceId: string, name: string) =>
          name === 'person' ? people : companies,
        executeInWorkspaceContext: (callback: () => Promise<unknown>) =>
          callback(),
      } as never,
    ),
  };
};

const send = (
  { service }: ReturnType<typeof buildService>,
  requestedBy: 'client' | 'recruiter' = 'client',
) =>
  service.send({
    scope,
    details,
    requestedBy,
    channels: ['whatsapp'],
    shouldLogMessage: true,
  });

const sendOnBoth = (
  { service }: ReturnType<typeof buildService>,
  to?: string,
) =>
  service.send({
    scope,
    details,
    requestedBy: 'client',
    channels: ['whatsapp', 'email'],
    email: { to, subject: 'Service agreement', body: 'Please find attached.' },
    shouldLogMessage: true,
  });

describe('ServiceAgreementService', () => {
  it('should send the agreement and save that it was sent', async () => {
    const built = buildService();

    await send(built);

    expect(built.sender.sendMedia).toHaveBeenCalledWith(
      expect.objectContaining({ to: '919876543210', kind: 'document' }),
    );
    expect(built.companies.update).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({
        serviceAgreementStatus: 'SENT',
        legalName: details.legalName,
      }),
    );
  });

  it('should leave sending to the recruiter when client sending is off', async () => {
    const settings = {
      templateId: 'arxena',
      isClientSendingEnabled: false,
      terms: {},
    };
    const byClient = buildService({ settings });
    const byRecruiter = buildService({ settings });

    await expect(send(byClient)).rejects.toThrow('recruiter');
    expect(byClient.sender.sendMedia).not.toHaveBeenCalled();
    await send(byRecruiter, 'recruiter');
    expect(byRecruiter.sender.sendMedia).toHaveBeenCalled();
  });

  it.each([
    ['the workspace has no agreement', { settings: null }],
    ['the company is confidential', { row: { companyName: 'confidential' } }],
    ['a term is still blank', { missingTerms: ['notice'] }],
    [
      'the company fields do not exist yet',
      { row: { hasAgreementFields: false } },
    ],
  ])('should not send when %s', async (_case, options) => {
    const built = buildService(options);

    await expect(send(built)).rejects.toThrow();
    expect(built.sender.sendMedia).not.toHaveBeenCalled();
  });

  it('should send another copy without undoing a signature', async () => {
    const built = buildService({ row: { status: 'SIGNED' } });

    await send(built);

    expect(built.sender.sendMedia).toHaveBeenCalled();
    expect(built.companies.update).not.toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({ serviceAgreementStatus: 'SENT' }),
    );
  });

  it.each([
    ['wake the main agent to follow up on', null, false],
    ['only note', 'SIGNED', true],
  ])(
    'should %s a copy the client chat sent when the status is %s',
    async (_case, status, isQuiet) => {
      const built = buildService({ row: { status } });

      await send(built);

      const event = built.publish.mock.calls[0][0].events[0];

      expect(event.isQuiet).toBe(isQuiet);
      expect(event.text.includes('Set a reminder')).toBe(!isQuiet);
    },
  );

  it('should not mark it as sent when WhatsApp refuses it', async () => {
    const built = buildService({ sent: null });

    await expect(send(built)).rejects.toThrow('WhatsApp');
    expect(built.companies.update).not.toHaveBeenCalled();
  });

  it('should send on both channels and keep the address the client gave', async () => {
    const built = buildService();

    const result = await sendOnBoth(built, 'asha@example.com');

    expect(built.sender.sendMedia).toHaveBeenCalled();
    expect(built.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'asha@example.com' }),
    );
    expect(result.failed).toEqual([]);
    expect(built.people.update).toHaveBeenCalledWith('person-1', {
      emails: { primaryEmail: 'asha@example.com' },
    });
  });

  it('should ask for the address before sending anything when there is none', async () => {
    const built = buildService();

    await expect(sendOnBoth(built)).rejects.toThrow('Ask for it');
    expect(built.sender.sendMedia).not.toHaveBeenCalled();
  });

  it('should use the address on record without changing it', async () => {
    const built = buildService({ row: { contactEmail: 'asha@example.com' } });

    await sendOnBoth(built);

    expect(built.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'asha@example.com' }),
    );
    expect(built.people.update).not.toHaveBeenCalled();
  });

  it('should still count as sent when only the email fails', async () => {
    const built = buildService({
      sendEmail: jest.fn().mockRejectedValue(new Error('mailbox expired')),
    });

    const result = await sendOnBoth(built, 'asha@example.com');

    expect(result.delivered).toEqual(['WhatsApp']);
    expect(result.failed[0]).toContain('mailbox expired');
    expect(built.companies.update).toHaveBeenCalled();
    expect(built.people.update).not.toHaveBeenCalled();
  });

  it('should tell the recruiter when the signed copy is in', async () => {
    const { service, companies, publish } = buildService({
      row: { status: 'SENT' },
    });

    await service.recordSignedCopy({ scope, file: pdf });

    expect(companies.update).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({ serviceAgreementStatus: 'SIGNED' }),
    );
    expect(publish.mock.calls[0][0].events[0]).toMatchObject({
      text: expect.stringMatching(/signed service agreement[^]*file-1/),
      isQuiet: false,
    });
  });

  it('should leave a doubtful copy for the recruiter to check', async () => {
    const { service, companies, publish } = buildService({
      row: { status: 'SENT' },
      check: { outcome: 'needs_review', reason: 'terms were changed' },
    });

    await service.recordSignedCopy({ scope, file: pdf });

    expect(companies.update).toHaveBeenCalledWith('company-1', {
      serviceAgreementStatus: 'RETURNED',
    });
    expect(publish.mock.calls[0][0].events[0]).toMatchObject({
      text: expect.stringContaining('terms were changed'),
    });
  });

  it('should ask for a new copy when it is not signed', async () => {
    const { service, companies, publish } = buildService({
      row: { status: 'SENT' },
      check: { outcome: 'rejected', reason: 'the signature is missing' },
    });

    await expect(
      service.recordSignedCopy({ scope, file: pdf }),
    ).rejects.toThrow('the signature is missing');
    expect(companies.update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('should keep a signature when the client later asks a question', async () => {
    const { service, companies, publish } = buildService({
      row: { status: 'SIGNED' },
    });

    await service.requestChange(scope, 'What is the notice period?');

    expect(companies.update).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalled();
  });
});
