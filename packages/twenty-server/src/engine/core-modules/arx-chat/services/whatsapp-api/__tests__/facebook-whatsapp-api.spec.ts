import axios from 'axios';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { FacebookWhatsappChatApi } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/facebook-whatsapp-api';

jest.mock('axios');

const axiosRequestMock = axios.request as jest.MockedFunction<
  typeof axios.request
>;

const buildApi = () => {
  const workspaceQueryService = {
    getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
    getMetaWhatsappCredentials: jest.fn().mockResolvedValue({
      apiToken: 'token',
      phoneNumberId: '407894769081859',
    }),
  };

  return new FacebookWhatsappChatApi(
    workspaceQueryService as never,
    {} as never,
  );
};

const utilityMessage = {
  recipient: '918850185934',
  template_name: 'application03_any_source_passive_chat_any',
  candidateFirstName: 'Sarbvir Singh',
  recruiterName: 'Arnav Saxena',
  recruiterFirstName: 'Arnav',
  recruiterJobTitle: 'Director',
  recruiterCompanyName: '',
  recruiterCompanyDescription: '',
  jobPositionName: 'Multi-member demo 2026-10-08T12:00',
  companyName: 'Tech Corp',
  descriptionOneliner: '',
  jobLocation: 'Pune',
  videoInterviewLink: '',
  candidateSource: 'linkedin_search',
};

describe('FacebookWhatsappChatApi.sendWhatsappUtilityMessage', () => {
  beforeEach(() => {
    axiosRequestMock.mockReset();
  });

  it('should return the response when Meta returns a message id', async () => {
    axiosRequestMock.mockResolvedValue({
      data: { messages: [{ id: 'wamid.TEST.1' }] },
    } as never);

    const response = await buildApi().sendWhatsappUtilityMessage(
      utilityMessage as never,
      'api-token',
    );

    expect(response).toEqual({ messages: [{ id: 'wamid.TEST.1' }] });
  });

  it('should throw when Meta rejects the request with a 400', async () => {
    axiosRequestMock.mockRejectedValue({
      message: 'Request failed with status code 400',
      config: { data: '{}', url: 'https://graph.facebook.com', method: 'post' },
      response: { status: 400, data: { error: { code: 132000 } } },
    });

    await expect(
      buildApi().sendWhatsappUtilityMessage(
        utilityMessage as never,
        'api-token',
      ),
    ).rejects.toMatchObject({ message: 'Request failed with status code 400' });
  });

  it('should throw when Meta returns no message id', async () => {
    axiosRequestMock.mockResolvedValue({ data: {} } as never);

    await expect(
      buildApi().sendWhatsappUtilityMessage(
        utilityMessage as never,
        'api-token',
      ),
    ).rejects.toThrow('WhatsApp did not accept the message');
  });
});

describe('FacebookWhatsappChatApi.sendWhatsappTextMessage', () => {
  beforeEach(() => {
    axiosRequestMock.mockReset();
  });

  it('should refuse to call Meta when the recipient phone number is empty', async () => {
    await expect(
      buildApi().sendWhatsappTextMessage(
        {
          phoneNumberFrom: '918411937769',
          phoneNumberTo: '',
          messages: 'Hey Rohit',
        },
        'api-token',
      ),
    ).rejects.toThrow('Candidate has no phone number');

    expect(axiosRequestMock).not.toHaveBeenCalled();
  });

  it.each([
    ['919800000101', '919800000102', 0],
    ['919800000101', '919800000101', 1],
  ])(
    'should call Meta for %s in simulation only when the allowlist %s has it',
    async (recipient, allowlist, calls) => {
      const originalEnv = process.env;

      process.env = {
        ...originalEnv,
        CHAT_SIMULATION: 'true',
        CHAT_SIMULATION_ALLOWLIST: allowlist,
      };
      axiosRequestMock.mockResolvedValue({
        data: { messages: [{ id: 'wamid.TEST.1' }] },
      } as never);

      await buildApi().sendWhatsappUtilityMessage(
        { ...utilityMessage, recipient } as never,
        'api-token',
      );

      process.env = originalEnv;

      expect(axiosRequestMock).toHaveBeenCalledTimes(calls);
    },
  );
});

describe('FacebookWhatsappChatApi.uploadAndSendFileToWhatsApp', () => {
  const send = () =>
    buildApi().uploadAndSendFileToWhatsApp(
      {
        phoneNumberTo: '919800000101',
        fileData: { fileName: 'JD.pdf', filePath: '/tmp/JD.pdf' },
      } as never,
      { id: 'candidate-1' } as never,
      {} as never,
      { chatControlType: 'startChat' } as never,
      'api-token',
    );

  beforeEach(() => axiosRequestMock.mockReset());
  afterEach(() => jest.restoreAllMocks());

  it('should save the file name for the recruiter but not in the agent history', async () => {
    jest
      .spyOn(FacebookWhatsappChatApi.prototype, 'uploadFileToWhatsApp')
      .mockResolvedValue({ mediaID: 'media-1' } as never);
    jest
      .spyOn(
        FilterCandidates.prototype,
        'updateChatHistoryObjCreateChatMessageObj',
      )
      .mockImplementation(
        async (externalMessageId, _candidate, messageObj) =>
          ({ externalMessageId, messageObj }) as never,
      );
    const save = jest
      .spyOn(UpdateChat.prototype, 'updateCandidateEngagementDataInTable')
      .mockResolvedValue(undefined as never);

    axiosRequestMock.mockResolvedValue({
      data: { messages: [{ id: 'wamid.JD' }] },
    } as never);

    await send();

    expect(save.mock.calls[0][1]).toEqual({
      externalMessageId: 'wamid.JD',
      messageObj: [{ role: 'assistant', content: 'Sharing the JD' }],
      messages: [{ content: 'Sharing the JD\n[Attachment: JD.pdf]' }],
    });
  });

  it('should fail when the upload or the send is refused', async () => {
    const upload = jest
      .spyOn(FacebookWhatsappChatApi.prototype, 'uploadFileToWhatsApp')
      .mockResolvedValue(undefined as never);

    await expect(send()).rejects.toThrow('did not accept the file upload');

    upload.mockResolvedValue({ mediaID: 'media-1' } as never);
    axiosRequestMock.mockRejectedValue(new Error('Rejected by Meta'));

    await expect(send()).rejects.toThrow('Rejected by Meta');
  });
});
