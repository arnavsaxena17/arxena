import { google, type Auth } from 'googleapis';

import { MailerService } from 'src/engine/core-modules/gmail-sender/gmail-sender.service';
import { type GoogleConnectedAccountAuthService } from 'src/engine/core-modules/google-auth/google-connected-account-auth.service';

describe('MailerService', () => {
  it('should encode the subject so a dash or accent arrives intact', async () => {
    const send = jest.fn().mockResolvedValue({});

    jest
      .spyOn(google, 'gmail')
      .mockReturnValue({ users: { messages: { send } } } as never);

    await new MailerService(
      {} as GoogleConnectedAccountAuthService,
    ).sendMailsWithAttachments({} as Auth.OAuth2Client, {
      sendEmailFrom: 'recruiter@example.com',
      sendEmailNameFrom: 'Renée',
      sendEmailTo: 'candidate@example.com',
      subject: 'Plant Head — Pune',
      message: 'Hello',
    });

    const email = Buffer.from(
      send.mock.calls[0][0].requestBody.raw,
      'base64url',
    ).toString();
    const subject = email.match(/^Subject: =\?UTF-8\?B\?(.+)\?=\r$/m)?.[1];

    expect(Buffer.from(subject ?? '', 'base64').toString()).toBe(
      'Plant Head — Pune',
    );
  });
});
