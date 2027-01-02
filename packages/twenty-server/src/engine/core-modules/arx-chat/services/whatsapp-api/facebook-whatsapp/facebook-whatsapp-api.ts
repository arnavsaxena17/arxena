import { exec } from 'child_process';
import fs, { createReadStream } from 'fs';
import path from 'path';

import axios, { ResponseType } from 'axios';
import FormData from 'form-data';
import {
  AttachmentMessageObject,
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  ChatRequestBody,
  FacebookWhatsappAttachmentChatRequestBody,
  Project,
  sendWhatsappTemplateMessageObjectType,
  SendWhatsappUtilityMessageObjectType,
  whatappUpdateMessageObjType,
  WhatsappMessageType,
} from 'twenty-shared';

import { ChatControls } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/chat-controls';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import {
  getContentTypeFromFileName,
  getTranscriptionFromWhisper,
} from 'src/engine/core-modules/arx-chat/utils/arx-chat-agent-utils';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { isSimulatedMediaId } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import {
  DEFAULT_WHATSAPP_GRAPH_VERSION,
  getSimulatedWhatsappResponse,
  postWhatsappMessage,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WhatsappMediaStorageService } from 'src/engine/core-modules/whatsapp-media/services/whatsapp-media-storage.service';
import { WhatsappTemplateMessages } from './whatsapp-template-messages';

export class FacebookWhatsappChatApi {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly whatsappMediaStorageService?: WhatsappMediaStorageService,
  ) {}

  async getWhatsappConfig(
    workspaceQueryService: WorkspaceQueryService,
    configType: WhatsappMessageType,
    apiToken: string,
  ) {
    const workspaceId =
      await workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const { apiToken: whatsappAPIToken, phoneNumberId } =
      await workspaceQueryService.getMetaWhatsappCredentials(workspaceId);

    return {
      method: 'post',
      maxBodyLength: Infinity,
      url: `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${phoneNumberId}/${configType}`,
      headers: {
        Authorization: `Bearer ${whatsappAPIToken}`,
        'Content-Type': 'application/json',
      },
    };
  }

  async getGraphApiConfig(apiToken: string, filePath: string) {
    console.log(
      `getGraphApiConfig for meta graph facebook api for ${DEFAULT_WHATSAPP_GRAPH_VERSION} official`,
    );
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const { apiToken: whatsappAPIToken, phoneNumberId } =
      await this.workspaceQueryService.getMetaWhatsappCredentials(workspaceId);
    const fileName = path.basename(filePath);
    const contentType = await getContentTypeFromFileName(fileName);
    const formData = new FormData();

    formData.append('file', createReadStream(filePath), {
      contentType,
      filename: fileName,
    });
    formData.append('messaging_product', 'whatsapp');

    return {
      url: `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${phoneNumberId}/media`,
      headers: {
        Authorization: `Bearer ${whatsappAPIToken}`,
        ...formData.getHeaders(),
      },
      formData,
    };
  }

  async uploadAndSendFileToWhatsApp(
    attachmentMessage: AttachmentMessageObject,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log('Send file');
    console.log('sendFileObj::y::', attachmentMessage);
    const filePath = attachmentMessage?.fileData?.filePath;
    const phoneNumberTo = attachmentMessage?.phoneNumberTo;

    if (!phoneNumberTo) {
      throw new Error('Candidate has no phone number to send a file to');
    }

    const attachmentText = 'Sharing the JD';
    const response = await this.uploadFileToWhatsApp(
      attachmentMessage,
      candidate,
      candidateJob,
      chatControl,
      apiToken,
    );
    const mediaID = response?.mediaID;

    // The chat tells the candidate the file is there unless this throws
    if (!mediaID) {
      throw new Error('WhatsApp did not accept the file upload');
    }

    const fileName = attachmentMessage?.fileData?.fileName;
    const sendTextMessageObj = {
      phoneNumberFrom: '918411937769',
      attachmentText: attachmentText,
      phoneNumberTo,
      mediaFileName: fileName ?? 'AttachmentFile',
      mediaID: mediaID,
    };
    const sentTurn: ChatHistoryItem[] = [
      { role: 'assistant', content: attachmentText },
    ];

    console.log('sednTextMessageObj::', sendTextMessageObj);
    await this.sendWhatsappAttachmentMessage(
      sendTextMessageObj,
      candidate,
      candidateJob,
      sentTurn,
      chatControl,
      filePath,
      apiToken,
    );
  }

  async sendWhatsappTextMessage(
    sendTextMessageObj: ChatRequestBody,
    apiToken: string,
  ) {
    const recipient = sendTextMessageObj.phoneNumberTo?.trim();

    if (!recipient) {
      throw new Error(
        'Candidate has no phone number to send a WhatsApp message to',
      );
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const { apiToken: whatsappAPIToken, phoneNumberId } =
      await this.workspaceQueryService.getMetaWhatsappCredentials(workspaceId);

    if (!whatsappAPIToken || !phoneNumberId) {
      throw new Error(
        'Missing Meta WhatsApp credentials: set facebook_whatsapp_api_token and facebook_whatsapp_phone_number_id on the workspace, or enable use_system_meta_account to use the instance Meta account',
      );
    }

    const response = await postWhatsappMessage({
      credentials: {
        phoneNumberId,
        apiToken: whatsappAPIToken,
        graphVersion: DEFAULT_WHATSAPP_GRAPH_VERSION,
      },
      payload: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient.replace('+', ''),
        type: 'text',
        text: { preview_url: false, body: sendTextMessageObj.messages },
      },
    });

    console.log('Status on sending that whatsaapp message::', response?.status);

    return response;
  }

  async uploadFileToWhatsApp(
    attachmentMessage: AttachmentMessageObject,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log('This is the upload file to whatsapp in arx chat');

    try {
      const filePath = attachmentMessage?.fileData?.filePath.slice();
      const fileName = path.basename(filePath);
      const contentType = await getContentTypeFromFileName(fileName);

      console.log(
        'This is the content type in upload file to whatsapp:',
        contentType,
      );
      console.log(
        'This is the file name in upload file to whatsapp:',
        fileName,
      );
      const fileData = createReadStream(filePath);
      const formData = new FormData();

      formData.append('file', fileData, {
        contentType: contentType,
        filename: fileName,
      });
      formData.append('messaging_product', 'whatsapp');
      let response;

      try {
        let response;

        console.log(
          'This is the process.env.SERVER_BASE_URL:',
          process.env.SERVER_BASE_URL,
        );
        response = await axios.post(
          process.env.SERVER_BASE_URL + '/meta-whatsapp-controller/uploadFile',
          { filePath: filePath },
          { headers: { Authorization: `Bearer ${apiToken}` } },
        );
        console.log(
          'This is the response data in upload file to whatsapp:',
          response.data,
        );
        if (!response?.data?.mediaID) {
          console.error(
            'Failed to upload JD to WhatsApp. Retrying it again...',
          );
          response = await axios.post(
            process.env.SERVER_BASE_URL +
              '/meta-whatsapp-controller/uploadFile',
            { filePath: filePath },
            { headers: { Authorization: `Bearer ${apiToken}` } },
          );
          if (!response?.data?.mediaID) {
            console.error(
              'Failed to upload JD to WhatsApp the second time. Bad luck! :(',
            );
            const whatappUpdateMessageObj: whatappUpdateMessageObjType =
              await new FilterCandidates(
                this.workspaceQueryService,
                this.staticGraphQLService,
              ).updateChatHistoryObjCreateChatMessageObj(
                'failed',
                candidate,
                [
                  {
                    role: 'user',
                    content: 'Failed to send JD to the candidate.',
                  },
                ],
                chatControl,
                apiToken,
              );

            await new UpdateChat(
              this.workspaceQueryService,
              this.staticGraphQLService,
            ).updateCandidateEngagementDataInTable(
              candidate,
              { ...whatappUpdateMessageObj, whatsappDeliveryStatus: 'failed' },
              apiToken,
            );
          }
        }
        console.log('media ID', response?.data?.mediaID);
        console.log('Request successful');
        console.log('****Response data********????:', response.data);
        console.log('media ID', response?.data?.mediaID);
        console.log('Request successful');

        return {
          mediaID: response?.data?.mediaID,
          status: 'success',
          fileName: fileName,
          contentType: contentType,
        };
      } catch (err) {
        console.error('Errir heree', response?.data);
        console.error('upload', err.toJSON());
        console.log(err.data);
      }
    } catch (error) {
      console.log('Error uploadFileToWhatsApp file from WhatsApp:', error);
    }
  }

  async uploadFileToWhatsAppUsingControllerApi(
    filePathArg: string,
    apiToken: string,
  ) {
    try {
      console.log('Upload file using controller api');
      const configType: WhatsappMessageType = 'media';

      const filePath = filePathArg.slice();
      const baseConfig = await this.getGraphApiConfig(apiToken, filePath);
      const fileName = path.basename(filePath);
      const contentType = await getContentTypeFromFileName(fileName);

      const formData = new FormData();

      formData.append('file', createReadStream(filePath), {
        contentType,
        filename: fileName,
      });
      formData.append('messaging_product', 'whatsapp');

      const config = {
        ...baseConfig,
        headers: {
          ...baseConfig.headers,
          ...formData.getHeaders(),
        },
      };
      const {
        data: { id: mediaId },
      } = await axios.post(config.url, formData, config);

      return {
        mediaID: mediaId,
        status: 'success',
        fileName,
        contentType,
      };
    } catch (error) {
      console.log(
        'Error downloading file from WhatsApp Controller API:',
        error,
      );
    }
  }

  async sendWhatsappAttachmentMessage(
    sendWhatsappAttachmentTextMessageObj: FacebookWhatsappAttachmentChatRequestBody,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    filePath: string,
    apiToken: string,
  ) {
    const configType: WhatsappMessageType = 'messages'; // Changed from 'media' to 'messages'

    const baseConfig = await this.getWhatsappConfig(
      this.workspaceQueryService,
      configType,
      apiToken,
    );
    const config = {
      ...baseConfig,
      data: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: sendWhatsappAttachmentTextMessageObj.phoneNumberTo,
        type: 'document',
        document: {
          id: sendWhatsappAttachmentTextMessageObj.mediaID,
          caption: sendWhatsappAttachmentTextMessageObj.attachmentText,
          filename:
            sendWhatsappAttachmentTextMessageObj.mediaFileName || 'attachment',
        },
      },
    };

    console.log('This is the config for sending attachment message:', config);

    const response =
      getSimulatedWhatsappResponse(
        sendWhatsappAttachmentTextMessageObj.phoneNumberTo,
      ) ??
      (await axios.request(config));
    const wamId = response?.data?.messages?.[0]?.id;

    if (!wamId) {
      throw new Error('WhatsApp did not accept the file');
    }

    // The file is out, so a failure to save it must not read as "not sent"
    try {
      if (!candidate) {
        console.log(
          'Candidate node not found, cannot proceed with sending the message',
        );

        return;
      }
      const whatappUpdateMessageObj = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateChatHistoryObjCreateChatMessageObj(
        wamId,
        candidate,
        mostRecentMessageArr,
        chatControl,
        apiToken,
      );

      if (whatappUpdateMessageObj) {
        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          {
            ...whatappUpdateMessageObj,
            // For the recruiter's transcript only: in the agent's own history
            // (messageObj) it could start typing this line instead of sending
            messages: [
              {
                content: `${sendWhatsappAttachmentTextMessageObj.attachmentText}\n[Attachment: ${sendWhatsappAttachmentTextMessageObj.mediaFileName}]`,
              },
            ],
          },
          apiToken,
        );
      }
    } catch (error) {
      console.log(error);
    }
  }

  async sendWhatsappTemplateMessage(
    sendTemplateMessageObj: sendWhatsappTemplateMessageObjectType,
    apiToken: string,
  ) {
    const configType: WhatsappMessageType = 'messages';
    const baseConfig = await this.getWhatsappConfig(
      this.workspaceQueryService,
      configType,
      apiToken,
    );

    const templateMessage =
      new WhatsappTemplateMessages().getTemplateMessageObj(
        sendTemplateMessageObj,
      );

    const config = {
      ...baseConfig,
      data: templateMessage,
    };

    try {
      const response =
        getSimulatedWhatsappResponse(
          sendTemplateMessageObj.recipient,
        ) ??
        (await axios.request(config));
      const messageId = response?.data?.messages?.[0]?.id;

      if (!messageId) {
        throw new Error(
          'WhatsApp did not accept the message (no message id returned)',
        );
      }

      return response?.data;
    } catch (error) {
      console.log('\nWhatsApp API Error Summary:');
      console.log('Error Message:', error.message);
      if (error.config) {
        console.log(
          '\nRequest Data:',
          JSON.stringify(error.config.data, null, 2),
        );
        console.log('\nRequest Parameters:', {
          url: error.config.url,
          method: error.config.method,
          auth: error.config.headers?.Authorization?.substring(0, 20) + '...',
        });
      }
      if (error.response) {
        console.log('\nResponse:', {
          status: error.response.status,
          data: error.response.data,
        });
      }
      throw error;
    }
  }

  async sendWhatsappUtilityMessage(
    sendUtilityMessageObj: SendWhatsappUtilityMessageObjectType,
    apiToken: string,
  ) {
    const configType: WhatsappMessageType = 'messages';

    const baseConfig = await this.getWhatsappConfig(
      this.workspaceQueryService,
      configType,
      apiToken,
    );
    const utilityMessage =
      new WhatsappTemplateMessages().getUpdatedUtilityMessageObj(
        sendUtilityMessageObj,
      );

    const config = {
      ...baseConfig,
      data: utilityMessage,
    };

    try {
      const response =
        getSimulatedWhatsappResponse(
          sendUtilityMessageObj.recipient,
        ) ??
        (await axios.request(config));
      const messageId = response?.data?.messages?.[0]?.id;

      if (!messageId) {
        throw new Error(
          'WhatsApp did not accept the message (no message id returned)',
        );
      }

      console.log(
        'Message to facebook is accepted (utility message',
        response?.data,
      );

      return response?.data;
    } catch (error) {
      console.log('\nWhatsApp API Error:', {
        error: JSON.stringify(error, null, 2),
        message: error.message,
        requestData: error.config
          ? JSON.stringify(error.config.data, null, 2)
          : undefined,
        params: error.config
          ? {
              url: error.config.url,
              method: error.config.method,
              auth:
                error.config.headers?.Authorization?.substring(0, 20) + '...',
            }
          : undefined,
        response: error.response && {
          status: error.response.status,
          data: error.response.data,
        },
      });
      throw error;
    }
  }

  async downloadWhatsappAttachmentMessage(
    sendTemplateMessageObj: {
      filename: string;
      mime_type: string;
      documentId: string;
    },
    candidateProfileData: CandidateNode,
    apiToken: string,
  ) {
    const configType: WhatsappMessageType = 'media';

    const baseConfig = await this.getWhatsappConfig(
      this.workspaceQueryService,
      configType,
      apiToken,
    );
    const getDocumentConfig = {
      ...baseConfig,
      method: 'get',
      url: `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${sendTemplateMessageObj.documentId}`,
      responseType: 'json' as ResponseType,
    };

    const filePath = `${process.cwd()}/${sendTemplateMessageObj.filename}`;

    // The lab has no Meta media to fetch: write a minimal valid PDF so the
    // upload + attachment creation below still runs.
    if (isSimulatedMediaId(sendTemplateMessageObj.documentId)) {
      fs.writeFileSync(
        filePath,
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
      );

      const uploaded = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).uploadAttachmentFile(
        filePath,
        apiToken,
        sendTemplateMessageObj.filename,
      );

      if (uploaded?.fileId) {
        await new AttachmentProcessingService(
          this.staticGraphQLService,
        ).createAttachmentFromUploadedFile(
          {
            input: {
              name: sendTemplateMessageObj.filename,
              file: [
                {
                  fileId: uploaded.fileId,
                  label: sendTemplateMessageObj.filename,
                },
              ],
              fileCategory: 'TEXT_DOCUMENT',
              targetCandidateId: candidateProfileData.id,
            },
          },
          apiToken,
        );
      }

      return;
    }

    const response = await axios.request(getDocumentConfig);
    const downloadConfig = {
      ...getDocumentConfig,
      url: response.data.url,
      responseType: 'stream' as ResponseType,
    };

    const fileDownloadResponse = await axios.request(downloadConfig);
    const writeStream = fs.createWriteStream(filePath);

    fileDownloadResponse.data.pipe(writeStream);

    await new Promise((resolve, reject) => {
      writeStream.on('finish', async () => {
        try {
          if (this.whatsappMediaStorageService) {
            const workspaceId =
              await this.workspaceQueryService.getWorkspaceIdFromToken(
                apiToken,
              );
            const fileBuffer = await fs.promises.readFile(filePath);
            const persistedMedia =
              await this.whatsappMediaStorageService.saveMedia({
                workspaceId,
                candidateId: candidateProfileData.id,
                mediaType: 'docs',
                fileName: sendTemplateMessageObj.filename,
                file: fileBuffer,
                mimeType: sendTemplateMessageObj.mime_type,
              });

            console.log(
              'Persisted WhatsApp document to storage:',
              persistedMedia.publicUrl,
            );
          }

          const uploaded = await new AttachmentProcessingService(
            this.staticGraphQLService,
          ).uploadAttachmentFile(
            filePath,
            apiToken,
            sendTemplateMessageObj.filename,
          );

          if (uploaded?.fileId) {
            await new AttachmentProcessingService(
              this.staticGraphQLService,
            ).createAttachmentFromUploadedFile(
              {
                input: {
                  name: sendTemplateMessageObj.filename,
                  file: [
                    {
                      fileId: uploaded.fileId,
                      label: sendTemplateMessageObj.filename,
                    },
                  ],
                  fileCategory: 'TEXT_DOCUMENT',
                  targetCandidateId: candidateProfileData.id,
                },
              },
              apiToken,
            );
          }
          resolve(null);
        } catch (error) {
          reject(error);
        }
      });
      writeStream.on('error', reject);
    });
  }

  async getWhatsappTemplates(apiToken: string) {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const { apiToken: whatsappAPIToken, assetId } =
        await this.workspaceQueryService.getMetaWhatsappCredentials(
          workspaceId,
        );
      const facebookWhatsappAssetId = assetId || '201570686381881';

      const config = {
        method: 'get',
        url: `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${facebookWhatsappAssetId}/message_templates`,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${whatsappAPIToken}`,
        },
      };
      // Use a Map to track unique templates by ID
      const templatesMap = new Map();
      let nextPageUrl = config.url;

      while (nextPageUrl) {
        const response = await axios.get(nextPageUrl, {
          headers: config.headers,
        });

        // Add only UTILITY templates to map using ID as key to automatically deduplicate
        response.data.data.forEach((template) => {
          if (template.category === 'UTILITY') {
            templatesMap.set(template.name, template);
          }
        });
        nextPageUrl = response.data.paging?.next || null;
      }
      // Convert map values back to array
      const uniqueTemplates = Array.from(templatesMap.values());

      return uniqueTemplates;
    } catch (error: any) {
      const errorResponse = {
        status: error.response?.status,
        message: error.message,
        details: error.response?.data,
      };

      console.error('Error fetching WhatsApp templates:', errorResponse);
    }
  }

  async sendWhatsappMessageVIAFacebookAPI(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    try {
      // console.log('Sending message to whatsapp via facebook api', {
      //   messageType: whatappUpdateMessageObj.messageType,
      //   chatControls: chatControl,
      // });

      if (whatappUpdateMessageObj?.messageType === 'botMessage') {
        // console.log(
        //   'TEmplate Message or Text Message depends on :',
        //   whatappUpdateMessageObj?.messages[0]?.content,
        // );
        const response: any = await new ChatControls(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).runChatControlMessageSending(
          whatappUpdateMessageObj,
          candidateJob,
          chatControl,
          candidate,
          apiToken,
        );

        if (!candidate) {
          console.log(
            'Candidate node not found, cannot proceed with sending the message',
          );
          return { status: 'failed', message: 'Candidate node not found' };
        }

        // Meta accepts the send and rejects it later on the status webhook, so
        // a missing wamid here means the request itself was refused.
        const wamId =
          response?.data?.messages?.[0]?.id ?? response?.messages?.[0]?.id;

        if (!wamId) {
          return {
            status: 'failed',
            message:
              'WhatsApp did not accept the message (no message id returned)',
          };
        }

        const whatappUpdateMessageObjAfterWAMidUpdate =
          await new FilterCandidates(
            this.workspaceQueryService,
            this.staticGraphQLService,
          ).updateChatHistoryObjCreateChatMessageObj(
            wamId,
            candidate,
            mostRecentMessageArr,
            chatControl,
            apiToken,
          );

        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          whatappUpdateMessageObjAfterWAMidUpdate,
          apiToken,
        );

        return { status: 'success' };
      }

      console.log('passing a human message so, going to trash it');

      return { status: 'success' };
    } catch (error) {
      console.log('Error sending message to WhatsApp via Facebook API:', error);

      return {
        status: 'failed',
        message:
          error instanceof Error
            ? error.message
            : 'Error sending message via Facebook API',
      };
    }
  }

  async handleAudioMessage(
    audioMessageObject: {
      filename: string;
      mime_type: string;
      audioId: string;
    },
    candidateProfileData: CandidateNode,
    apiToken: string,
  ) {
    const configType: WhatsappMessageType = 'media';

    const baseConfig = await this.getWhatsappConfig(
      this.workspaceQueryService,
      configType,
      apiToken,
    );
    const audioConfig = {
      ...baseConfig,
      method: 'get',
      url: `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${audioMessageObject.audioId}`,
      responseType: 'json' as ResponseType,
    };

    const audioDir = `${process.cwd()}/.voice-messages/${candidateProfileData.id}`;

    await fs.promises.mkdir(audioDir, { recursive: true });
    const filePath = `${audioDir}/${audioMessageObject.filename}`;

    try {
      const response = await axios.request(audioConfig);

      await new Promise<void>((resolve, reject) => {
        exec(
          `curl --location '${response.data.url}' --header 'Authorization: Bearer ${baseConfig.headers.Authorization}' --output ${filePath}`,
          (error, stdout) => {
            error ? reject(error) : resolve();
          },
        );
      });

      if (this.whatsappMediaStorageService) {
        const workspaceId =
          await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
        const fileBuffer = await fs.promises.readFile(filePath);
        const persistedMedia = await this.whatsappMediaStorageService.saveMedia(
          {
            workspaceId,
            candidateId: candidateProfileData.id,
            mediaType: 'audio',
            fileName: audioMessageObject.filename,
            file: fileBuffer,
            mimeType: audioMessageObject.mime_type,
          },
        );

        console.log(
          'Persisted WhatsApp audio to storage:',
          persistedMedia.publicUrl,
        );
      }

      const uploaded = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).uploadAttachmentFile(filePath, apiToken, audioMessageObject.filename);
      const audioTranscriptionText = await getTranscriptionFromWhisper(
        filePath,
        this.workspaceQueryService.meteredLlmService,
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken),
      );

      return {
        databaseFilePath: uploaded?.url,
        audioTranscriptionText,
      };
    } catch (error) {
      console.error('Audio processing error:', error);
      throw error;
    }
  }
}
