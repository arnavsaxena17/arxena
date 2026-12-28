import {
  BadRequestException,
  Body,
  Controller,
  HttpException,
  InternalServerErrorException,
  Post,
  Req,
  UnauthorizedException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { spawn } from 'child_process';
import ffmpeg from 'fluent-ffmpeg';
import * as fs from 'fs';
import * as multer from 'multer';
import * as path from 'path';
import {
  buildCandidateFlagsPatchUpdate,
  extractWorkspaceMemberNode,
  findManyAttachmentsQuery,
  findWorkspaceMembersForArx,
  getAttachmentDownloadUrl,
  graphQltoUpdateOneCandidate,
  graphQueryToFindManyvideoInterviews,
  graphqQlToFindManyVideoInterviewQuestionsQuery,
  updateOneVideoInterviewMutation,
  workspaceMemberFilterById,
} from 'twenty-shared';
import { AttachmentProcessingService } from '../arx-chat/utils/attachment-processes';
import { StaticGraphQLService } from '../graphql/static-graphql.service';
import { WorkspaceQueryService } from '../workspace-modifications/workspace-modifications.service';
import { TranscriptionService } from './transcription.service';

interface GetInterviewDetailsResponse {
  workspaceMember: unknown;
  responseFromInterviewRequests: any;
  videoInterviewAttachmentResponse: any;
  questionsAttachments: {
    id: string;
    name: string;
    downloadUrl: string | null;
    fullPath?: string | null;
  }[];
}

@Controller('video-interview-controller')
export class VideoInterviewController {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly transcriptionService: TranscriptionService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {
    console.log(
      'GraphQL URL configured as in viceo interview controller:',
      process.env.GRAPHQL_URL,
    );
    console.log('JWT Secret present:', !!process.env.TWENTY_JWT_SECRET);
  }

  @Post('submit-response')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'video', maxCount: 1 },
        { name: 'audio', maxCount: 1 },
      ],
      {
        storage: multer.diskStorage({
          destination: './uploads',
          filename: (req, file, callback) => {
            try {
              console.log(
                `Received file in the uploads multer disk storage: ${file.originalname}`,
              );
              // Ensure uploads directory exists
              if (!fs.existsSync('./uploads')) {
                fs.mkdirSync('./uploads', { recursive: true });
              }
              callback(null, file.originalname);
            } catch (error) {
              console.error('Error in multer filename callback:', error);
              callback(error, '');
            }
          },
        }),
        limits: { fileSize: 100 * 1024 * 1024 },
        fileFilter: (req, file, callback) => {
          try {
            console.log(
              `Received file: ${file.fieldname}, mimetype: ${file.mimetype}`,
            );
            if (!file.mimetype) {
              return callback(
                new BadRequestException('Missing mimetype'),
                false,
              );
            }
            if (
              file.fieldname === 'video' &&
              !['video/webm', 'video/mp4'].includes(file.mimetype)
            ) {
              return callback(
                new BadRequestException(
                  `Invalid video format: ${file.mimetype}. Only webm or mp4 files are allowed.`,
                ),
                false,
              );
            }
            if (file.fieldname === 'audio' && file.mimetype !== 'audio/wav') {
              return callback(
                new BadRequestException(
                  `Invalid audio format: ${file.mimetype}. Only WAV files are allowed.`,
                ),
                false,
              );
            }
            callback(null, true);
          } catch (error) {
            console.error('Error in multer fileFilter:', error);
            callback(error, false);
          }
        },
      },
    ),
  )
  async submitResponse(
    @Req() req: {
      headers: Record<string, string | undefined>;
      body: any;
      user?: { accessToken?: string };
    },
    @UploadedFiles()
    files: { video?: Express.Multer.File[]; audio?: Express.Multer.File[] },
  ) {
    console.log('Received request data:: will start download');
    try {
      console.log('Step 1: Starting submission process');
      console.log('Response data:', req.body.responseData);
      // const { workspace } = await this.tokenService.validateToken(req);
      // console.log("REceived response data::", workspace)
      console.log('REceived response data::', req.body.responseData);
      // console.log('Received files:', JSON.stringify(files, null, 2));
      // console.log('Received response data:', JSON.stringify(responseData, null, 2));
      const interviewData = JSON.parse(req?.body?.interviewData);
      const workspaceToken = await this.getWorkspaceTokenForInterview(
        interviewData.id,
      );
      if (!workspaceToken) {
        throw new UnauthorizedException('Could not find valid workspace token');
      }
      const apiToken = workspaceToken;

      const currentQuestionIndex = JSON.parse(req?.body?.currentQuestionIndex);
      console.log('REceived interviewData:', interviewData);
      console.log('REceived currentQuestionIndex:', currentQuestionIndex);
      const questionId =
        interviewData.videoInterview.videoInterviewQuestions.edges[
          currentQuestionIndex
        ].node.id;
      if (!files.video) {
        throw new BadRequestException('Video file is required');
      }

      const videoFile = files.video[0];
      console.log('Video file received:', videoFile);

      let audioFile: Express.Multer.File | undefined;
      let audioFilePath: string | undefined;
      if (files.audio && files.audio.length > 0) {
        // Audio file was provided
        audioFile = files.audio[0];
        audioFilePath = `uploads/${audioFile.originalname}`;
        console.log('Audio file received:', audioFile);
      } else {
        console.log('No audio file received, will extract from video');

        // Ensure uploads directory exists
        if (!fs.existsSync('./uploads')) {
          fs.mkdirSync('./uploads', { recursive: true });
        }

        // Extract audio from video using ffmpeg
        const videoFilePath = `uploads/${videoFile.originalname}`;
        const extractedAudioFilename = `${path.parse(videoFile.originalname).name}_extracted_audio.wav`;
        audioFilePath = `uploads/${extractedAudioFilename}`;

        try {
          // Execute ffmpeg command to extract audio
          await new Promise((resolve, reject) => {
            const ffmpeg = spawn('ffmpeg', [
              '-i',
              videoFilePath,
              '-vn', // Disable video
              '-acodec',
              'pcm_s16le', // Use PCM 16-bit encoder
              '-ar',
              '16000', // Set sample rate to 16kHz
              '-ac',
              '1', // Set to mono
              audioFilePath as string,
            ]);

            ffmpeg.on('close', (code: number) => {
              if (code === 0) {
                console.log(`Successfully extracted audio to ${audioFilePath}`);
                resolve(null);
              } else {
                console.error(`ffmpeg process exited with code ${code}`);
                reject(new Error(`ffmpeg process exited with code ${code}`));
              }
            });

            ffmpeg.stderr.on('data', (data: unknown) => {
              console.log(`ffmpeg stderr: ${data}`);
            });
          });

          // Create a synthetic file object for the extracted audio
          audioFile = {
            fieldname: 'audio',
            originalname: extractedAudioFilename,
            encoding: '7bit',
            mimetype: 'audio/wav',
            destination: './uploads',
            filename: extractedAudioFilename,
            path: audioFilePath as string,
            size: fs.statSync(audioFilePath as string).size,
          } as Express.Multer.File;
        } catch (error) {
          console.error('Error extracting audio from video:', error);
          // Continue without audio if extraction fails
        }
      }

      // const audioFile = files.audio[0];

      console.log('audio file received:', audioFile);
      console.log('video file received:', videoFile);
      // Upload video file to Twenty
      let videoFilePath = `uploads/${videoFile.originalname}`;

      if (videoFile.mimetype !== 'video/webm') {
        videoFilePath = await this.convertToWebM(videoFilePath);
      }

      const videoAttachmentObj = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).uploadAttachmentFile(videoFilePath, apiToken);
      // Upload audio file to Twenty

      const audioAttachmentObj = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).uploadAttachmentFile(audioFilePath, apiToken);
      console.log('Audio attachment upload response:', audioAttachmentObj);
      console.log('interviewData::', interviewData);
      const videoFileName = videoFilePath.replace(`${process.cwd()}/`, '');
      const audioFileName = audioFilePath.replace(`${process.cwd()}/`, '');
      const videoDataToUploadInAttachmentTable = {
        input: {
          name: videoFileName,
          file: videoAttachmentObj
            ? [{ fileId: videoAttachmentObj.fileId, label: videoFileName }]
            : [],
          fileCategory: 'VIDEO',
          targetCandidateId: interviewData.candidate.id,
        },
      };
      console.log(
        'This is the video. Data to Uplaod in Attachment Table::',
        videoDataToUploadInAttachmentTable,
      );
      const videoAttachment = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).createAttachmentFromUploadedFile(
        videoDataToUploadInAttachmentTable,
        apiToken,
      );
      console.log('videoAttachment:', videoAttachment);

      const audioDataToUploadInAttachmentTable = {
        input: {
          name: audioFileName,
          file: audioAttachmentObj
            ? [{ fileId: audioAttachmentObj.fileId, label: audioFileName }]
            : [],
          fileCategory: 'AUDIO',
          targetCandidateId: interviewData.candidate.id,
        },
      };
      console.log(
        'This is the audio. Data to Uplaod in Attachment Table::',
        audioDataToUploadInAttachmentTable,
      );
      const audioAttachment = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).createAttachmentFromUploadedFile(
        audioDataToUploadInAttachmentTable,
        apiToken,
      );
      console.log('audioAttachment:', audioAttachment);
      // console.log('Audio file:', JSON.stringify(audioFile, null, 2));
      // console.log('Video file:', JSON.stringify(videoFile, null, 2));

      console.log('Starting audio transcription');
      const transcript = await this.transcriptionService.transcribeAudio(
        audioFile!.path,
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken),
      );
      console.log('Transcription completed::', transcript);
      const token = req.user?.accessToken;
      console.log('User token:', token ? 'Present' : 'Missing');
      // Create response mutation
      console.log('Preparing GraphQL mutation for response creation');
      console.log(
        'req.body?.responseDatareq.body?.responseData:',
        req.body?.responseData,
      );
      console.log(
        'req.body?.responseDatareq.body?.req.body?.responseData:',
        req.body,
      );
      console.log('This is the responseData:', interviewData?.name);
      console.log(
        'This is the responseData in questionsId:',
        req.body?.responseData?.videoInterviewQuestionId,
      );
      console.log(
        'This is the timeLimitAdherence:',
        req.body?.responseData?.timeLimitAdherence,
      );

      const createResponseVariables = {
        input: {
          name: `Response for ${interviewData?.name}`,
          videoInterviewId: interviewData.id.replace('/video-interview/', ''),
          videoInterviewQuestionId: questionId,
          transcript: transcript,
          completedResponse: true,
          candidateId: interviewData.candidate.id,
          projectId: interviewData.candidate.project.id,
          peopleId: interviewData.candidate.peopleId,
          timeLimitAdherence: req.body.responseData?.timeLimitAdherence || true,
        },
      };
      const graphqlQueryObjForCreationOfResponse =
        await this.staticGraphQLService.executeGraphQL(
          createvideoInterviewResponseMutation,
          createResponseVariables,
          apiToken,
        );

      console.log(
        'Sending GraphQL mutation for response creation::',
        graphqlQueryObjForCreationOfResponse,
      );
      // const responseResult = await this.staticGraphQLService.executeGraphQL(graphqlQueryObjForCreationOfResponse, apiToken);
      // console.log('Response creation result:', JSON.stringify(responseResult, null, 2));
      // console.log("ResponseResult data:", responseResult.data);/
      // console.log("ResponseResult ID:", responseResult?.data?.createVideoInterviewResponse.id);

      const responseId =
        graphqlQueryObjForCreationOfResponse.data.createVideoInterviewResponse
          .id;
      const videoDataToUploadInAttachmentResponseTable = {
        input: {
          name: videoFileName,
          file: videoAttachmentObj
            ? [{ fileId: videoAttachmentObj.fileId, label: videoFileName }]
            : [],
          fileCategory: 'VIDEO',
          videoInterviewResponseId: responseId,
        },
      };
      console.log(
        'This is the video. Data to Uplaod in Attachment Table::',
        videoDataToUploadInAttachmentResponseTable,
      );
      const videoAttachmentResponseUpload =
        await new AttachmentProcessingService(
          this.staticGraphQLService,
        ).createAttachmentFromUploadedFile(
          videoDataToUploadInAttachmentResponseTable,
          apiToken,
        );
      console.log(
        'videoAttachmentResponseUpload:',
        videoAttachmentResponseUpload,
      );
      const audioDataToUploadInAttachmentResponseTable = {
        input: {
          name: audioFileName,
          file: audioAttachmentObj
            ? [{ fileId: audioAttachmentObj.fileId, label: audioFileName }]
            : [],
          fileCategory: 'AUDIO',
          videoInterviewResponseId: responseId,
        },
      };
      console.log(
        'This is the audio. Data to Uplaod in Attachment Table::',
        audioDataToUploadInAttachmentTable,
      );
      const audioAttachmentResponseUpload =
        await new AttachmentProcessingService(
          this.staticGraphQLService,
        ).createAttachmentFromUploadedFile(
          audioDataToUploadInAttachmentResponseTable,
          apiToken,
        );
      console.log(
        'audioAttachmentResponseUpload:',
        audioAttachmentResponseUpload,
      );

      // Update Video Interview Status mutation
      console.log('Preparing GraphQL mutation for status update');

      const updateCandidateVariables = {
        idToUpdate: interviewData.candidate.id,
        input: {
          ...buildCandidateFlagsPatchUpdate(interviewData.candidate, {
            startVideoInterviewChatCompleted: true,
            ...(req.body.responseData.isLastQuestion && {
              statusNote: 'Video interview done.',
              statusSource: 'system' as const,
              statusSetAt: new Date().toISOString(),
            }),
          }),
          // The recruiter agent is told once the last answer is in
          ...(req.body.responseData.isLastQuestion
            ? { candConversationStatus: 'INTERVIEW' }
            : {}),
        },
      };

      const graphqlQueryObjForUpdationForCandidateStatus = JSON.stringify({
        query: graphQltoUpdateOneCandidate,
        variables: updateCandidateVariables,
      });

      try {
        const statusCandidateUpdateResult =
          await this.staticGraphQLService.executeGraphQL(
            graphQltoUpdateOneCandidate,
            updateCandidateVariables,
            apiToken,
          );
      } catch (e) {
        console.log('Error in candidate status update::', e);
      }

      const updateStatusVariables = {
        idToUpdate: interviewData.id.replace('/video-interview/', ''),
        input: {
          interviewStarted: true,
          interviewCompleted: req.body.responseData.isLastQuestion,
        },
      };
      const graphqlQueryObjForUpdationForStatus = JSON.stringify({
        query: updateOneVideoInterviewMutation,
        variables: updateStatusVariables,
      });
      console.log(
        'graphqlQueryObjForUpdationForStatus::',
        graphqlQueryObjForUpdationForStatus,
      );
      // console.log('Sending GraphQL mutation for status update');
      let statusResult;
      try {
        statusResult = await this.staticGraphQLService.executeGraphQL(
          updateOneVideoInterviewMutation,
          updateStatusVariables,
          apiToken,
        );
      } catch (e) {
        console.log('Error in UpdateOneVideoInterview status update::', e);
      }

      // console.log('Status update result:', JSON.stringify(statusResult, null, 2));

      console.log('Preparing response');
      const response = {
        response:
          graphqlQueryObjForCreationOfResponse?.data
            ?.createVideoInterviewResponse,
        status: statusResult?.updateVideoInterview,
        videoFile: videoFile?.filename,
        audioFile: audioFile?.filename,
      };
      console.log('Final response:', JSON.stringify(response, null, 2));

      return response;
    } catch (error) {
      console.error('Error in submitResponse:', error);
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new InternalServerErrorException(error.message);
    }
  }

  private async getWorkspaceTokenForInterview(interviewId: string) {
    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (workspaceId, dataSourceSchema, transactionManager) => {
          // Query to find the interview status
          const videoInterview =
            await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT * FROM ${dataSourceSchema}."_videoInterview"
           WHERE "_videoInterview"."id"::text ILIKE $1`,
              [`%${interviewId.replace('/video-interview/', '')}%`],
              workspaceId,
            );

          console.log('Workspace token for video interview:', videoInterview);
          if (videoInterview.length > 0) {
            console.log(
              'Workspace token for video interview where videointerview length is more than 0:',
              videoInterview,
            );
            // Get API keys for the workspace
            console.log('workspaceId::', workspaceId);
            const apiKeys = await this.workspaceQueryService.getApiKeys(
              workspaceId,
              dataSourceSchema,
            );
            console.log('API Keys foud::', apiKeys);

            if (apiKeys && apiKeys.length > 0) {
              const apiKeyToken =
                await this.workspaceQueryService.apiKeyService.generateApiKeyToken(
                  workspaceId,
                  apiKeys[0].id,
                );

              console.log('API Key Token::', apiKeyToken);
              if (apiKeyToken) {
                return apiKeyToken.token;
              }
            }
          }
          return null;
        },
        { requiredTable: '_videoInterview' },
      );
    const result = results.find((result) => result !== null);
    console.log('Result found::', result);
    // Return first non-null result
    return result;
  }

  private async convertToWebM(inputPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const outputPath = inputPath.replace(path.extname(inputPath), '.webm');
      ffmpeg(inputPath)
        .outputOptions('-c:v libvpx-vp9')
        .outputOptions('-crf 30')
        .outputOptions('-b:v 0')
        .outputOptions('-b:a 128k')
        .outputOptions('-c:a libopus')
        .save(outputPath)
        .on('end', () => {
          fs.unlinkSync(inputPath); // Remove the original file
          resolve(outputPath);
        })
        .on('error', (err) => {
          reject(new Error(`Error converting video: ${err.message}`));
        });
    });
  }

  // leaqve unauthenticated due to public candidate access to this endpoint
  @Post('get-questions')
  async getQuestions(
    @Req() req: {
      headers: Record<string, string | undefined>;
      body: any;
      user?: { accessToken?: string };
    },
    @Body() interviewData: { videoInterviewTemplateId: string },
  ) {
    const apiToken = req.headers.authorization.split(' ')[1]; // Assuming Bearer token

    const questionsVariables = {
      filter: {
        videoInterviewTemplateId: {
          eq: interviewData.videoInterviewTemplateId,
        },
      },
      limit: 30,
      orderBy: { position: 'AscNullsFirst' },
    };

    const graphqlQueryObjForVideoInterviewQuestions = JSON.stringify({
      query: graphqQlToFindManyVideoInterviewQuestionsQuery,
      variables: questionsVariables,
    });

    const result = await this.staticGraphQLService.executeGraphQL(
      graphqQlToFindManyVideoInterviewQuestionsQuery,
      questionsVariables,
      apiToken,
    );
    console.log('Result of video interview questions:', result);
    return result.videoInterviewQuestions.edges.map((edge: any) => edge.node);
  }

  @Post('update-feedback')
  async updateFeedback(
    @Req() req: {
      headers: Record<string, string | undefined>;
      body: any;
      user?: { accessToken?: string };
    },
    @Body() feedbackData,
  ) {
    const apiToken = req.headers.authorization.split(' ')[1]; // Assuming Bearer token

    console.log('This is the feedback obj', feedbackData);
    const updateStatusVariables = {
      idToUpdate: feedbackData.interviewId.replace('/video-interview/', ''),
      input: {
        feedback: feedbackData.feedback,
      },
    };

    const graphqlQueryObjForUpdationForStatus = JSON.stringify({
      query: updateOneVideoInterviewMutation,
      variables: updateStatusVariables,
    });

    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        updateOneVideoInterviewMutation,
        updateStatusVariables,
        apiToken,
      );
      console.log('Feedback updated successfully:', response.data);
      // Just send a simple response object instead of the full response
      return {
        statusCode: 200,
        message: 'Feedback updated successfully',
      };
    } catch (error) {
      // Handle the error without trying to serialize the full error object
      throw new HttpException(
        {
          statusCode: 500,
          message: 'Failed to update feedback',
        },
        500,
      );
    }
  }

  // leaqve unauthenticated due to public candidate access to this endpoint
  @Post('get-interview-details')
  async getInterViewDetails(
    @Req() req: any,
  ): Promise<GetInterviewDetailsResponse> {
    console.log('Got a request in get interview details');

    console.log(
      'This is the request body in get interview details:',
      req?.body,
    );
    // const apiToken = req.headers.authorization.split(' ')[1]; // Assuming Bearer token
    const { interviewId } = req.body;
    console.log('Get interview details hit', interviewId);
    const workspaceToken =
      await this.getWorkspaceTokenForInterview(interviewId);
    if (!workspaceToken) {
      console.log('NO WORKSPACE TOKEN FOUND');
      // throw new UnauthorizedException('Could not find valid workspace token');
    }
    const apiToken = workspaceToken || '';

    console.log('Api Token:', apiToken);
    console.log('Got video interview hit');
    if (req.method === 'POST') {
      console.log('Received interviewId:', interviewId);

      const InterviewStatusesVariables = {
        filter: {
          interviewLink: {
            primaryLinkUrl: {
              ilike: `%${interviewId}%`,
            },
          },
        },
      };

      const graphqlQueryObjForvideoInterviewQuestions = JSON.stringify({
        query: graphQueryToFindManyvideoInterviews,
        variables: InterviewStatusesVariables,
      });

      let responseFromInterviewRequests;
      let videoInterviewId;
      let workspaceMember;
      let responseForVideoInterviewIntroductionAttachment;
      let responseForVideoInterviewQuestionAttachments: any[] = [];
      let questionsAttachmentsResponse: any[] = [];

      try {
        const response = await this.staticGraphQLService.executeGraphQL(
          graphQueryToFindManyvideoInterviews,
          InterviewStatusesVariables,
          apiToken,
        );
        console.log('REhis response:', response?.data);
        console.log('REhis response:', response?.data?.data);
        responseFromInterviewRequests = response?.data;
        videoInterviewId =
          responseFromInterviewRequests?.data?.videoInterviews?.edges[0]?.node
            ?.videoInterviewTemplate?.id;

        console.log(
          'responseFromInterviewRequests?.data?.videoInterviews?.edges[0]?.node',
          responseFromInterviewRequests?.data?.videoInterviews?.edges[0]?.node,
        );
        const recruiterId =
          responseFromInterviewRequests?.data?.videoInterviews?.edges[0]?.node
            ?.candidate?.project?.recruiterId;

        const workspaceMembersResponse =
          await this.staticGraphQLService.executeGraphQL(
            findWorkspaceMembersForArx,
            workspaceMemberFilterById(recruiterId),
            apiToken,
          );
        workspaceMember = extractWorkspaceMemberNode(workspaceMembersResponse);
        console.log('workspaceMember:', workspaceMember);

        console.log('Received videoInterviewId:', videoInterviewId);
      } catch (error) {
        console.log('There was an error:', error);
        workspaceMember = null;
        console.error('Error fetching interview data:', error);
        responseFromInterviewRequests = null;
      }

      if (videoInterviewId) {
        const videoInterviewIntroductionAttachmentDataQuery = JSON.stringify({
          query: findManyAttachmentsQuery,
          variables: {
            filter: { videoInterviewTemplateId: { eq: videoInterviewId } },
            orderBy: { createdAt: 'DescNullsFirst' },
          },
        });

        const allQuestionIds =
          responseFromInterviewRequests?.data?.videoInterviews?.edges[0]?.node?.videoInterviewTemplate?.videoInterviewQuestions?.edges
            .map(
              (edge: { node: { id: string; createdAt: string } }) => edge.node,
            )
            .sort(
              (a, b) =>
                new Date(a.createdAt).getTime() -
                new Date(b.createdAt).getTime(),
            )
            .map((node) => node.id);
        console.log('Received allQuestionIds:', allQuestionIds);

        if (!allQuestionIds || allQuestionIds.length === 0) {
          console.log('No question IDs found, cannot proceed');
          throw new Error('No question IDs found');
        }

        try {
          console.log(
            'Going to get video interview introduction attachment data',
          );
          responseForVideoInterviewIntroductionAttachment =
            await this.staticGraphQLService.executeGraphQL(
              findManyAttachmentsQuery,
              {
                filter: { videoInterviewTemplateId: { eq: videoInterviewId } },
                orderBy: { createdAt: 'DescNullsFirst' },
              },
              apiToken,
            );
        } catch (error) {
          console.log(
            'Error fetching video interview introduction attachment data:',
            error,
          );
          responseForVideoInterviewIntroductionAttachment = null;
        }

        try {
          responseForVideoInterviewQuestionAttachments = await Promise.all(
            allQuestionIds.map((id) =>
              this.staticGraphQLService.executeGraphQL(
                findManyAttachmentsQuery,
                {
                  filter: { videoInterviewQuestionId: { eq: id } },
                  orderBy: { createdAt: 'DescNullsFirst' },
                },
                apiToken,
              ),
            ),
          );
        } catch (error) {
          console.log(
            'Error fetching video interview question attachments:',
            error,
          );
          responseForVideoInterviewQuestionAttachments = [];
        }

        questionsAttachmentsResponse =
          responseForVideoInterviewQuestionAttachments.flatMap(
            (response) =>
              response.data?.data?.attachments?.edges?.map(
                (edge: { node: Record<string, unknown> }) => ({
                  id: edge.node.id as string,
                  name: edge.node.name as string,
                  downloadUrl: getAttachmentDownloadUrl(edge.node),
                  fullPath: edge.node.fullPath as string | null | undefined,
                }),
              ) || [],
          );
      }

      const result: GetInterviewDetailsResponse = {
        workspaceMember,
        responseFromInterviewRequests,
        videoInterviewAttachmentResponse:
          responseForVideoInterviewIntroductionAttachment?.data || null,
        questionsAttachments: questionsAttachmentsResponse,
      };

      return result;
    } else {
      console.log('Invalid request method');
      return {
        workspaceMember: null,
        responseFromInterviewRequests: null,
        videoInterviewAttachmentResponse: null,
        questionsAttachments: [],
      };
    }
  }
}
