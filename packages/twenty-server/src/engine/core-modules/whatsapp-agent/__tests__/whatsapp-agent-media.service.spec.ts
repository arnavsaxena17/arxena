import axios from 'axios';

import { WhatsappAgentMediaService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-media.service';

jest.mock('axios');

const axiosMock = axios as jest.Mocked<typeof axios>;

describe('WhatsappAgentMediaService', () => {
  const originalPhoneNumberId = process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
  const originalApiToken = process.env.FACEBOOK_WHATSAPP_API_TOKEN;

  const fileAiChatService = {
    uploadFile: jest.fn(),
  };
  const meteredLlmService = {
    openAiTranscription: jest.fn(),
  };

  const buildService = () =>
    new WhatsappAgentMediaService(
      fileAiChatService as never,
      meteredLlmService as never,
    );

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'fb-token';
    jest.clearAllMocks();
  });

  afterAll(() => {
    if (originalPhoneNumberId === undefined) {
      delete process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
    } else {
      process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = originalPhoneNumberId;
    }

    if (originalApiToken === undefined) {
      delete process.env.FACEBOOK_WHATSAPP_API_TOKEN;
    } else {
      process.env.FACEBOOK_WHATSAPP_API_TOKEN = originalApiToken;
    }
  });

  describe('downloadMedia', () => {
    it('should follow the media URL with the bearer token', async () => {
      axiosMock.get
        .mockResolvedValueOnce({
          data: {
            url: 'https://lookaside.fbsbx.com/media/1',
            mime_type: 'application/pdf',
          },
        })
        .mockResolvedValueOnce({ data: Buffer.from('pdf-bytes') });

      const result = await buildService().downloadMedia('1135690179465351');

      expect(result).toEqual({
        buffer: Buffer.from('pdf-bytes'),
        mimeType: 'application/pdf',
      });
      expect(axiosMock.get).toHaveBeenNthCalledWith(
        1,
        'https://graph.facebook.com/v27.0/1135690179465351',
        expect.objectContaining({
          headers: { Authorization: 'Bearer fb-token' },
        }),
      );
      expect(axiosMock.get).toHaveBeenNthCalledWith(
        2,
        'https://lookaside.fbsbx.com/media/1',
        expect.objectContaining({
          headers: { Authorization: 'Bearer fb-token' },
          responseType: 'arraybuffer',
        }),
      );
    });

    it('should return null when the media lookup has no URL', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: {} });

      expect(await buildService().downloadMedia('missing')).toBeNull();
    });

    it('should return null when the agent number is not configured', async () => {
      delete process.env.FACEBOOK_WHATSAPP_API_TOKEN;

      expect(await buildService().downloadMedia('any')).toBeNull();
      expect(axiosMock.get).not.toHaveBeenCalled();
    });
  });

  describe('storeAsAgentChatFile', () => {
    it('should store the bytes as an agent chat file', async () => {
      fileAiChatService.uploadFile.mockResolvedValue({ id: 'file-1' });

      const result = await buildService().storeAsAgentChatFile({
        buffer: Buffer.from('bytes'),
        filename: 'JD.pdf',
        workspaceId: 'workspace-1',
      });

      expect(result).toEqual({ id: 'file-1', filename: 'JD.pdf' });
      expect(fileAiChatService.uploadFile).toHaveBeenCalledWith({
        file: Buffer.from('bytes'),
        filename: 'JD.pdf',
        workspaceId: 'workspace-1',
      });
    });

    it('should return null when the upload fails', async () => {
      fileAiChatService.uploadFile.mockRejectedValue(new Error('boom'));

      expect(
        await buildService().storeAsAgentChatFile({
          buffer: Buffer.from('bytes'),
          filename: 'JD.pdf',
          workspaceId: 'workspace-1',
        }),
      ).toBeNull();
    });
  });

  describe('transcribeAudio', () => {
    it('should bill the transcription as AI_TRANSCRIPTION', async () => {
      meteredLlmService.openAiTranscription.mockResolvedValue({
        text: 'attach this JD to the project',
        durationSeconds: 4,
      });

      const result = await buildService().transcribeAudio({
        buffer: Buffer.from('ogg-bytes'),
        filename: 'voice-note-1.ogg',
        workspaceId: 'workspace-1',
        userWorkspaceId: 'user-workspace-1',
      });

      expect(result).toBe('attach this JD to the project');
      expect(meteredLlmService.openAiTranscription).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'workspace-1',
          feature: 'AI_TRANSCRIPTION',
          userWorkspaceId: 'user-workspace-1',
        }),
        expect.anything(),
        expect.objectContaining({
          model: 'openai/whisper-1',
          filename: 'voice-note-1.ogg',
        }),
      );
    });

    it('should return null when the transcript is empty', async () => {
      meteredLlmService.openAiTranscription.mockResolvedValue({
        text: '   ',
        durationSeconds: 1,
      });

      expect(
        await buildService().transcribeAudio({
          buffer: Buffer.from('ogg-bytes'),
          filename: 'voice-note-1.ogg',
          workspaceId: 'workspace-1',
          userWorkspaceId: 'user-workspace-1',
        }),
      ).toBeNull();
    });
  });
});
