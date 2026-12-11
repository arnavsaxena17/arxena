import { Test, type TestingModule } from '@nestjs/testing';

import { AxiosError } from 'axios';
import { FeatureFlagKey } from 'twenty-shared/types';

import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { LinkedinProviderIdStoreService } from 'src/engine/core-modules/linkedin-profile-runtime/services/linkedin-provider-id.store';
import { SendLinkedinConnectionRequestTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-linkedin-connection-request-tool';
import { OUTREACH_MOCK_UNIPILE_CONNECTION_RESPONSE_ID_PREFIX } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/is-outreach-mock-unipile-enabled.util';
import { createLinkedinUnipileMessagingServiceForTools } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/unipile-messaging-tool.util';

jest.mock(
  'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/unipile-messaging-tool.util',
  () => {
    const actual = jest.requireActual(
      'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/unipile-messaging-tool.util',
    );

    return {
      ...actual,
      createLinkedinUnipileMessagingServiceForTools: jest.fn(),
    };
  },
);

const VALID_PROVIDER_ID = 'ACoAAabcdefghij1234567890';

describe('SendLinkedinConnectionRequestTool', () => {
  let tool: SendLinkedinConnectionRequestTool;
  let findCandidate: jest.Mock;
  let resolveForSend: jest.Mock;
  let sendInvitation: jest.Mock;
  let isFeatureEnabled: jest.Mock;

  beforeEach(async () => {
    jest.clearAllMocks();

    findCandidate = jest.fn().mockResolvedValue({
      id: 'cand-1',
      outreachSequenceStage: 'QUEUED',
    });
    resolveForSend = jest.fn().mockResolvedValue(VALID_PROVIDER_ID);
    sendInvitation = jest.fn().mockResolvedValue({ id: 'invite-1' });
    isFeatureEnabled = jest.fn().mockResolvedValue(false);

    (
      createLinkedinUnipileMessagingServiceForTools as jest.Mock
    ).mockReturnValue({
      resolveProviderId: jest.fn(),
      sendInvitation,
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendLinkedinConnectionRequestTool,
        {
          provide: LinkedinProviderIdStoreService,
          useValue: { findCandidate, resolveForSend },
        },
        {
          provide: FeatureFlagService,
          useValue: { isFeatureEnabled },
        },
      ],
    }).compile();

    tool = module.get(SendLinkedinConnectionRequestTool);
  });

  it('reports a benign no-op when outreachSequenceStage is already CONNECTION_SENT', async () => {
    findCandidate.mockResolvedValue({
      id: 'cand-1',
      outreachSequenceStage: 'CONNECTION_SENT',
    });

    const result = await tool.execute(
      {
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        candidateId: 'cand-1',
        message: 'Hi',
      },
      { workspaceId: 'ws-1' },
    );

    expect(result).toEqual({
      success: true,
      alreadyDone: true,
      message: 'LinkedIn connection request was already sent to this recipient',
      result: {
        alreadyInvited: true,
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        message: 'Hi',
      },
    });
    expect(sendInvitation).not.toHaveBeenCalled();
    expect(resolveForSend).not.toHaveBeenCalled();
  });

  it('reports a benign no-op when Unipile says the recipient was already invited recently', async () => {
    sendInvitation.mockRejectedValue(
      new AxiosError(
        'Request failed with status code 422',
        'ERR_BAD_REQUEST',
        undefined,
        undefined,
        {
          status: 422,
          statusText: 'Unprocessable Entity',
          headers: {},
          config: {} as AxiosError['config'],
          data: {
            status: 422,
            type: 'errors/already_invited_recently',
            title: 'Should delay new invitation to this recipient',
            detail:
              'An invitation has already been sent recently to this recipient. Please try again later.',
          },
        },
      ),
    );

    const result = await tool.execute(
      {
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        candidateId: 'cand-1',
        message: 'Hi',
      },
      { workspaceId: 'ws-1' },
    );

    expect(result.success).toBe(true);
    expect(result.alreadyDone).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual(
      expect.objectContaining({ alreadyInvited: true }),
    );
  });

  it('still fails on unrelated Unipile errors', async () => {
    sendInvitation.mockRejectedValue(
      new AxiosError(
        'Request failed with status code 500',
        'ERR_BAD_RESPONSE',
        undefined,
        undefined,
        {
          status: 500,
          statusText: 'Internal Server Error',
          headers: {},
          config: {} as AxiosError['config'],
          data: { status: 500, type: 'errors/internal_error' },
        },
      ),
    );

    const result = await tool.execute(
      {
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        candidateId: 'cand-1',
        message: 'Hi',
      },
      { workspaceId: 'ws-1' },
    );

    expect(result.success).toBe(false);
    expect(result.alreadyDone).toBeUndefined();
    expect(result.error).toBeDefined();
  });

  it('sends when the candidate is still QUEUED', async () => {
    const result = await tool.execute(
      {
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        candidateId: 'cand-1',
        message: 'Hi',
      },
      { workspaceId: 'ws-1' },
    );

    expect(result.success).toBe(true);
    expect(sendInvitation).toHaveBeenCalledWith(
      'acc-1',
      'jane-doe',
      'Hi',
      VALID_PROVIDER_ID,
    );
  });

  it('returns mock success without calling Unipile when workspace flag is on', async () => {
    isFeatureEnabled.mockResolvedValue(true);

    const result = await tool.execute(
      {
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        candidateId: 'cand-1',
        message: 'Hi',
      },
      { workspaceId: 'ws-1' },
    );

    expect(isFeatureEnabled).toHaveBeenCalledWith(
      FeatureFlagKey.IS_OUTREACH_MOCK_UNIPILE_ENABLED,
      'ws-1',
    );
    expect(result.success).toBe(true);
    expect(result.message).toBe(
      'LinkedIn connection request sent successfully',
    );
    expect(result.result).toEqual(
      expect.objectContaining({
        mock: true,
        unipileAccountId: 'acc-1',
        linkedinProfileId: 'jane-doe',
        message: 'Hi',
        response: {
          id: expect.stringMatching(
            new RegExp(
              `^${OUTREACH_MOCK_UNIPILE_CONNECTION_RESPONSE_ID_PREFIX}-`,
            ),
          ),
        },
      }),
    );
    expect(sendInvitation).not.toHaveBeenCalled();
    expect(resolveForSend).not.toHaveBeenCalled();
    expect(
      createLinkedinUnipileMessagingServiceForTools,
    ).not.toHaveBeenCalled();
  });
});
