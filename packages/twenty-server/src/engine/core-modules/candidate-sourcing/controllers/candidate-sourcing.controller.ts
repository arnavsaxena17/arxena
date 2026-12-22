import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import * as multer from 'multer';

import { isNonEmptyString } from '@sniptt/guards';
import axios from 'axios';
import { promises as fsPromises } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  buildProjectConfigUpdate,
  CandidateEdge,
  CandidateEnrichmentEdge,
  CreateOneVideoInterviewTemplate,
  getGraphqlToFindManyProjects,
  graphqlMutationToDeleteManyAttachments,
  graphqlMutationToDeleteManyCandidates,
  graphqlMutationToDeleteManyPeople,
  graphqlMutationToDeleteManyVideoInterviewTemplates,
  graphqlMutationToDeleteOneProject,
  graphqlQueryToFindManyPeople,
  graphqlToAddNewProject,
  graphqlToFetchAllCandidateData,
  graphqlToFetchAllCandidateDataWithFieldValues,
  graphQlTofindManyCandidateEnrichments,
  graphqlToFindManyProjects,
  graphQltoUpdateOneCandidate,
  graphQLToUpdateOneWorkspaceMemberArx,
  mergeChatQuestionsPreservingOrder,
  mutations,
  PageInfo,
  parseRowOtherFields,
  PersonCandidateDraft,
  PersonEdge,
  PersonNode,
  Project,
  ProjectEdge,
  queries,
  resolveIsOrgChartEnabledFromWorkspace,
  UpdateOneProject,
} from 'twenty-shared';
import { FileFolder } from 'twenty-shared/types';
import { v4 } from 'uuid';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import {
  JobDescriptionParseRequest,
  ParsedJobDescription,
} from 'src/engine/core-modules/candidate-search/types/candidate-search-request.type';
import { ProcessAiFiltersService } from 'src/engine/core-modules/candidate-sourcing/jobs/process-ai-filters.service';
import { ProcessCandidatesService } from 'src/engine/core-modules/candidate-sourcing/jobs/process-candidates.service';
import { AiFilteringService } from 'src/engine/core-modules/candidate-sourcing/services/ai-filtering.service';
import { CandidateWorkspaceGraphQLService } from 'src/engine/core-modules/candidate-sourcing/services/candidate-workspace-graphql.service';
import { CandidateService } from 'src/engine/core-modules/candidate-sourcing/services/candidate.service';
import { FilterDescriptionProcessorService } from 'src/engine/core-modules/candidate-sourcing/services/filter-description-processor.service';
import { JDParserService } from 'src/engine/core-modules/candidate-sourcing/services/jd-parser.service';
import { OtherFieldsService } from 'src/engine/core-modules/candidate-sourcing/services/other-fields.service';
import { PersonService } from 'src/engine/core-modules/candidate-sourcing/services/person.service';
import { UploadProgressPubSubService } from 'src/engine/core-modules/candidate-sourcing/services/upload-progress-pubsub.service';
import { type JobDetails } from 'src/engine/core-modules/candidate-sourcing/types/job-details.interface';
import { hydrateLinkedinPremiumCandidates } from 'src/engine/core-modules/candidate-sourcing/utils/hydrate-linkedin-premium-from-fetch.util';
import {
  createProjectIdErrorResponse,
  validateAndExtractProjectId,
} from 'src/engine/core-modules/candidate-sourcing/utils/project-id.utils';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { GoogleSheetsService } from 'src/engine/core-modules/google-sheets/google-sheets.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { FetchLinkedinProfileService } from 'src/engine/core-modules/linkedin-profile-runtime/services/fetch-linkedin-profile.service';
import { PROJECT_PROMPTS_VERSION } from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';

const extensionForMimeType = (mimeType: string): string => {
  const subtype = mimeType.split('/')[1]?.split(';')[0]?.trim();

  return isNonEmptyString(subtype) ? subtype.replace(/[^a-z0-9]/gi, '') : 'bin';
};

const fileCategoryForMimeType = (mimeType: string): string => {
  if (mimeType.startsWith('image/')) {
    return 'IMAGE';
  }

  if (mimeType.startsWith('audio/')) {
    return 'AUDIO';
  }

  if (mimeType.startsWith('video/')) {
    return 'VIDEO';
  }

  if (
    mimeType === 'application/pdf' ||
    mimeType.includes('wordprocessingml') ||
    mimeType === 'application/msword' ||
    mimeType.startsWith('text/')
  ) {
    return 'TEXT_DOCUMENT';
  }

  return 'OTHER';
};

const getCandidateProjectIdForByLinkedInUrls = (
  candidate: Record<string, unknown>,
): string | undefined => {
  const projectId = candidate['projectId'];

  if (isNonEmptyString(projectId)) {
    return projectId.trim();
  }

  const project = candidate['project'];

  if (typeof project === 'object' && project !== null) {
    const nestedProjectId = (project as { id?: unknown }).id;

    if (isNonEmptyString(nestedProjectId)) {
      return nestedProjectId.trim();
    }
  }

  return undefined;
};

@Controller('candidate-sourcing')
export class CandidateSourcingController {
  constructor(
    private readonly sheetsService: GoogleSheetsService,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly candidateService: CandidateService,
    private readonly processCandidatesService: ProcessCandidatesService,
    private readonly processAiFiltersService: ProcessAiFiltersService,
    private readonly personService: PersonService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly aiFilteringService: AiFilteringService,
    private readonly filterDescriptionProcessorService: FilterDescriptionProcessorService,
    private readonly uploadProgressPubSubService: UploadProgressPubSubService,
    private readonly jdParserService: JDParserService,
    private readonly candidateWorkspaceGraphQLService: CandidateWorkspaceGraphQLService,
    private readonly otherFieldsService: OtherFieldsService,
    private readonly fileStorageService: FileStorageService,
    private readonly fetchLinkedinProfileService: FetchLinkedinProfileService,
    private readonly fileService: FileService,
    private readonly attachmentProcessing: AttachmentProcessingService,
  ) {}

  @Post('update-candidate')
  @UseGuards(JwtAuthGuard)
  async updateCandidateSpreadsheet(@Req() request: any): Promise<object> {
    console.log(
      'Updating candidate spreadsheet',
      'CandidateSourcingController',
    );
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { candidate, jobId, jobName } = request.body;
      const jobObject = await this.findJob(jobName, apiToken);

      if (!jobObject?.googleSheetId) {
        throw new Error('No Google Sheet ID found for job');
      }
      const auth =
        await this.sheetsService.loadSavedCredentialsIfExist(apiToken);

      if (!auth) {
        throw new Error('Failed to authenticate with Google');
      }

      // Update the sheet
      await this.sheetsService.updateCandidateInSheet(
        auth,
        jobObject.googleSheetId,
        candidate,
        apiToken,
      );

      return {
        status: 'Success',
        message: 'Candidate updated in spreadsheet',
      };
    } catch (err: any) {
      console.error('Error updating candidate spreadsheet:', err);

      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('find-many-ai-filters')
  @UseGuards(JwtAuthGuard)
  async findManyAiFilters(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        graphQlTofindManyCandidateEnrichments,
        {},
        apiToken,
      );
      const candidateEnrichments = response?.data?.data
        ?.candidateEnrichments as
        | {
            edges: CandidateEnrichmentEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      return {
        status: 'Success',
        data:
          candidateEnrichments?.edges?.map((edge: any) => ({
            ...edge.node,
            fields: edge.node.fields ?? edge.node.filterFields ?? [],
          })) ?? [],
      };
    } catch (err: any) {
      console.error('Error in findManyAiFilters:', err);
      return { status: 'Failed', error: err };
    }
  }

  @Post('update-snapshot-profiles')
  @UseGuards(JwtAuthGuard)
  async updateProfiles(@Req() request: any) {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const { candidateIds, uniqueStringKeys, personIds, objectNameSingular } =
      request.body as {
        candidateIds: string[];
        uniqueStringKeys: string[];
        personIds: string[];
        objectNameSingular: string;
      };

    console.log('jobCandidateIds::', candidateIds);
    console.log('objectNameSingular::', objectNameSingular);
    console.log('uniqueStringKeys::', uniqueStringKeys);
    console.log('personIds::', personIds);

    try {
      for (let i = 0; i < candidateIds.length; i++) {
        const candidateId = candidateIds[i] || '';
        const personId = personIds[i] || '';
        const uniqueStringKey = uniqueStringKeys[i] || '';

        await this.personService.purchaseAndUpdateApnaProfile(
          'update-snapshot-profiles',
          'update-snapshot-profiles',
          candidateId, // Pass individual ID instead of array
          personId, // Pass individual ID instead of array
          uniqueStringKey, // Pass individual key instead of array
          apiToken,
          '',
        );
      }

      return { status: 'Success' };
    } catch (error: any) {
      console.log('Error in updateProfiles:', error);

      return { status: 'Failed', error: error.message };
    }
  }

  @Post('process-ai-filters')
  @UseGuards(JwtAuthGuard)
  async processAiFilters(@Req() request: any): Promise<object> {
    try {
      console.log('Processing AI filters via controller - queueing job');
      const apiToken = request?.headers?.authorization
        ?.split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const origin = request.headers.origin;

      const projectId = request.body.projectId ?? request.body.jobId;
      const projectIdValidation = validateAndExtractProjectId(projectId);
      if (!projectIdValidation.isValid) {
        return createProjectIdErrorResponse(projectIdValidation.error!);
      }

      const aiFiltersRequest = {
        aiFilters: request?.body?.aiFilters ?? request?.body?.enrichments,
        objectNameSingular: request?.body?.objectNameSingular,
        availableSortDefinitions: request?.body?.availableSortDefinitions || [],
        availableFilterDefinitions:
          request?.body?.availableFilterDefinitions || [],
        objectRecordId: request?.body?.objectRecordId,
        selectedRecordIds: request?.body?.selectedRecordIds,
        projectId: projectIdValidation.projectId!,
      };

      await this.processAiFiltersService.send(
        aiFiltersRequest,
        apiToken,
        origin,
      );

      return {
        status: 'success',
        message: 'AI filter processing queued successfully',
        projectId: aiFiltersRequest.projectId,
        jobId: aiFiltersRequest.projectId,
      };
    } catch (err: any) {
      console.error('Error in process AI filters controller:', err);
      return {
        status: 'error',
        error: err.message,
        details: err.response?.data || err.stack,
      };
    }
  }

  async findJob(path_position: string, apiToken: string): Promise<any> {
    console.log('Going to find job by path_position id:', path_position);
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const workspaceKeys =
      await this.workspaceQueryService.getWorkspaceKeys(workspaceId);
    const isOrgChartEnabled = resolveIsOrgChartEnabledFromWorkspace(
      workspaceKeys?.is_org_chart_enabled,
    );
    const query = getGraphqlToFindManyProjects(isOrgChartEnabled);
    const variables = {
      filter: { pathPosition: { in: [path_position] } },
      limit: 30,
      orderBy: [{ position: 'AscNullsFirst' }],
    };
    const response = await this.staticGraphQLService.executeGraphQL(
      query,
      variables,
      apiToken,
    );
    const projects = response?.data?.data?.projects as
      | {
          edges: ProjectEdge[];
          pageInfo: PageInfo;
        }
      | undefined;
    const project = projects?.edges[0]?.node;
    console.log('This is the project:', project);
    return project;
  }

  @Post('process-job-candidate-refresh-data')
  @UseGuards(JwtAuthGuard)
  async refreshChats(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, ''); // Assuming Bearer token

    try {
      // const { candidateIds } = body;
      const objectNameSingular = request.body.objectNameSingular;

      console.log('thisi s objectNameSingular:', objectNameSingular);
      const url =
        process.env.ENV_NODE === 'production'
          ? 'https://arxena.com/sync_job_candidate'
          : 'http://localhost:5050/sync_job_candidate';

      console.log('url:', url);
      const response = await axios.post(
        url,
        { objectNameSingular: objectNameSingular },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken}`,
          },
        },
      );

      return { status: 'Success' };
    } catch (err: any) {
      console.error('Error in refresh chats:', err);

      return { status: 'Failed', error: err };
    }
  }

  @Post('transcribe-call')
  @UseGuards(JwtAuthGuard)
  async transcribeCall(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, ''); // Assuming Bearer token

    try {
      // const { candidateIds } = body;
      const phoneCallIds = request.body.phoneCallIds;
      const url =
        process.env.ENV_NODE === 'production'
          ? 'https://arxena.com/transcribe_call'
          : 'http://localhost:5050/transcribe_call';

      console.log('url:', url);
      const response = await axios.post(
        url,
        { phoneCallIds: phoneCallIds },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken}`,
          },
        },
      );
      console.log('Received this response:', response.data);
      return { status: 'Success' };
    } catch (err: any) {
      console.error('Error in refresh chats:', err);
      return { status: 'Failed', error: err };
    }
  }

  getJobCandidatePathPosition(jobName: string): string {
    return this.toCamelCase(jobName)
      .replace('-', '')
      .replace(' ', '')
      .replace('#', '')
      .replace('/', '')
      .replace('+', '')
      .replace('(', '')
      .replace(')', '')
      .replace(',', '')
      .replace('.', '');
  }

  toCamelCase(str: string): string {
    return str
      .toLowerCase()
      .replace(/[-_\s]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''));
  }

  @Post([
    'create-project-in-arxena-and-sheets',
    'create-job-in-arxena-and-sheets',
  ])
  @UseGuards(JwtAuthGuard)
  async createJobInArxena(@Req() req: any): Promise<any> {
    console.log('going to create job in arxena');
    const apiToken = req.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const origin = req.headers['x-origin-domain'] || req.headers.origin;
    try {
      if (!req?.body?.job_name || !req?.body?.new_job_id) {
        throw new Error('Missing required fields: job_name or new_job_id');
      }
      const jobId = req?.body?.id_to_update;

      console.log('this is the job name:', req.body.job_name);
      console.log('this is the job id:', req.body.new_job_id);
      await new Promise((resolve) => setTimeout(resolve, 500));

      let googleSheetUrl = '';
      let googleSheetId = '';

      await this.createVideoInterviewTemplate(
        req.body.job_name,
        jobId,
        apiToken,
      );

      // disabling sheets for now
      // const { googleSheetId: googleSheetIdFromRequest, googleSheetUrl: googleSheetUrlFromRequest } = req.body;
      // const { googleSheetId, googleSheetUrl } = await this.createSpreadsheet(
      //   req.body.job_name,
      //   apiToken,
      // );

      await this.updateTwentyJob(
        req.body.job_name,
        req.body.new_job_id,
        googleSheetUrl ?? '',
        googleSheetId ?? '',
        apiToken,
        req.body.id_to_update,
        origin,
      );

      const response = await this.callCreateNewJobInArxena(
        req.body.job_name,
        req.body.new_job_id,
        googleSheetId,
        googleSheetUrl,
        apiToken,
      );

      return {
        ...response?.data?.data?.createJob,
        // googleSheetId,
        // googleSheetUrl,
      };
    } catch (error: any) {
      console.log('Error in createJobInArxena:', error);

      return { error: error.message };
    }
  }

  async createVideoInterviewTemplate(
    jobName: string,
    jobId: string,
    apiToken: string,
  ) {
    try {
      console.log('Going to create video interview templates');
      console.log(
        'Going to create video interview templates for ob ide:',
        jobId,
      );
      const videoInterviewModels =
        await this.candidateWorkspaceGraphQLService.getVideoInterviewModels(
          apiToken,
        );

      console.log('videoInterviewModels:', videoInterviewModels);
      const videoInterviewModelId = videoInterviewModels[0]?.node?.id;

      console.log('videoInterviewModelId:', videoInterviewModelId);
      const variables = {
        input: {
          name: jobName + ' Interview Template',
          jobId: jobId,
          introduction: `Hi, I am Arnav Saxena. I am a Director at Arxena, a US based recruitment firm.
          Thanks so much for your application for the role of a ${jobName}.
          We are excited to get to know you a little better!
          So we have 3 questions in the steps ahead!
          You'll need about 10 to 15 minutes and a strong signal to complete this.
          When you click the I'm ready lets go button, you'll be taken to the first question, you'll have 4 minutes to record your answer.
          If this is your first time doing this interview this way, please don't stress about getting the perfect video. We are more interested in getting to know you and not getting the perfect video.
          So relax, take a breath and get started!`,
          instructions: `Before you begin the interview:
          1. Find a quiet place with good internet connectivity
          2. Ensure you are in a well-lit area where your face is clearly visible
          3. Dress professionally for the interview
          4. Look directly at the camera while speaking
          5. Speak clearly at a moderate pace
          You will have 4 minutes to answer each question. Good luck!`,
          videoInterviewModelId: videoInterviewModelId,
        },
      };

      console.log('Thesea are the variables:', variables);
      const query = CreateOneVideoInterviewTemplate;
      const data = { query, variables };
      const response = await this.staticGraphQLService.executeGraphQL(
        CreateOneVideoInterviewTemplate,
        variables,
        apiToken,
      );

      console.log('response:', response.data);
    } catch (error: any) {
      console.log('Error in creating video interview template ', error);
    }
  }

  async updateTwentyJob(
    jobName: string,
    newJobId: string,
    googleSheetUrl: string,
    googleSheetId: string | null,
    apiToken: string,
    idToUpdate: string,
    origin: string,
  ) {
    try {
      const jobCode = `${String.fromCharCode(65 + Math.floor(Math.random() * 10))}${String.fromCharCode(65 + Math.floor(Math.random() * 10))} ${Math.floor(
        Math.random() * 100,
      )
        .toString()
        .padStart(2, '0')}`;
      console.log('Going to get current user in updateTwentyJob');
      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getCurrentUser(apiToken, origin);
      const recruiterId = currentUser?.workspaceMember?.id;
      console.log(
        'This is the currentUser?.workspaces:',
        JSON.stringify(currentUser?.workspaces),
      );
      console.log('This is the current user:', currentUser);
      console.log('This is the recruiter id:', recruiterId);

      const responseToUpdateJob =
        await this.staticGraphQLService.executeGraphQL(
          UpdateOneProject,
          {
            idToUpdate: idToUpdate,
            input: {
              pathPosition: this.getJobCandidatePathPosition(jobName),
              recruiterId: recruiterId,
              arxenaSiteId: newJobId,
              jobCode: jobCode,
              isActive: true,
              jobLocation: 'India',
              googleSheetUrl: {
                primaryLinkLabel: googleSheetUrl,
                primaryLinkUrl: googleSheetUrl,
              },
              ...(googleSheetId && { googleSheetId: googleSheetId }),
            },
          },
          apiToken,
        );

      console.log(
        'Response from update job in create Job IN Arxena:',
        responseToUpdateJob.data.data,
      );
    } catch (error: any) {
      console.error('Error updating Twenty job:', error);
    }
  }

  private async createSpreadsheet(
    jobName: string,
    apiToken: string,
  ): Promise<{ googleSheetId: string | null; googleSheetUrl: string | null }> {
    let googleSheetId: string | null = null;
    let googleSheetUrl: string | null = null;

    try {
      console.log('Going to create spreadsheet for job:', jobName);
      const auth =
        await this.sheetsService.loadSavedCredentialsIfExist(apiToken);

      if (auth) {
        const spreadsheetTitle = `${jobName}`;

        console.log('Creating spreadsheet with title:', spreadsheetTitle);
        const spreadsheet = await this.sheetsService.createSpreadsheetForJob(
          spreadsheetTitle,
          apiToken,
        );

        console.log('this is spreadsheet:', spreadsheet);
        googleSheetId = spreadsheet?.googleSheetId ?? null;
        googleSheetUrl = spreadsheet?.googleSheetUrl;
      }
    } catch (spreadsheetError: any) {
      console.log(
        'Warning: Failed to create spreadsheet error:',
        spreadsheetError,
      );
      console.log(
        'Warning: Failed to create spreadsheet:',
        spreadsheetError.message,
      );
    }

    return { googleSheetId, googleSheetUrl };
  }

  private async callCreateNewJobInArxena(
    jobName: string,
    newJobId: string,
    googleSheetId: string | null,
    googleSheetUrl: string | null,
    apiToken: string,
  ): Promise<any> {
    console.log('Creating new job in Arxena::', jobName, newJobId, apiToken);
    console.log('ENV NODE::', process.env.ENV_NODE);
    try {
      const url =
        process.env.ENV_NODE === 'production'
          ? 'https://arxena.com/create_new_job'
          : 'http://localhost:5050/create_new_job';
      const response = await axios.post(
        url,
        {
          job_name: jobName,
          new_job_id: newJobId,
          googleSheetId,
          googleSheetUrl,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken}`,
          },
        },
      );
      console.log('Response from create new job in Arxena::', response.data);

      return response.data;
    } catch (error: any) {
      console.error('Error calling create new job in Arxena:', error);
      return { data: error.message };
    }
  }

  @Post('refresh-table-data')
  @UseGuards(JwtAuthGuard)
  async refreshTableData(@Req() req: any) {
    console.log('Called refresh table data API');
    const apiToken = req.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const recruiterId = req.body?.recruiterId;
    console.log('recruiterId::', recruiterId);

    // Note: Table refresh is now handled via other mechanisms
    // This endpoint is kept for backward compatibility
    return {
      status: 'Success',
      message: 'Table refresh request received',
    };
  }

  // The extension and site post to upload-profiles; the upload_profiles_to_crm
  // agent tool posts to upload-profiles-to-crm (renamed in 2.25). Same handler.
  @Post(['upload-profiles', 'upload-profiles-to-crm'])
  @UseGuards(JwtAuthGuard)
  async uploadProfiles(@Req() req: any) {
    console.log('Called upload profiles API');
    const apiToken = req.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const origin = req.headers['x-origin-domain'] || req.headers.origin;

    try {
      const data = req.body;

      if (!data) {
        return {
          status: 'fail',
          message: 'No data provided',
        };
      }

      console.log(
        'Received upload profiles request data keys:',
        Object.keys(data),
      );
      console.log('Data source:', data.data_source);
      console.log('Popup data:', data.popup_data);
      console.log('Job data:', data.job);
      console.log('JSON data type:', typeof data.json_data);

      // Handle different data source formats similar to Python implementation
      let candidates: any[] = [];
      let dataSource = '';
      let jobId = '';
      let jobName = '';
      let recruiterId = '';

      // Prefer projectId / twenty_job_id; keep legacy job_id for CRX/site
      const resolveUploadProjectId = (payload: Record<string, any>): string =>
        payload.projectId ||
        payload.twenty_job_id ||
        payload.popup_data?.twenty_job_id ||
        payload.popup_data?.projectId ||
        payload.job?.id ||
        payload.popup_data?.job_id ||
        payload.job?.job_id ||
        payload.job_id ||
        '';

      // jobName is what the upload_profiles_to_crm tool schema asks for
      const resolveUploadProjectName = (payload: Record<string, any>): string =>
        payload.projectName ||
        payload.jobName ||
        payload.job_name ||
        payload.popup_data?.projectName ||
        payload.popup_data?.job_name ||
        payload.job?.name ||
        payload.job?.job_name ||
        '';

      if (data.csv_excel_data) {
        // Handle CSV/Excel data upload
        console.log('Processing CSV/Excel data upload');
        return {
          status: 'fail',
          message: 'CSV/Excel upload not yet implemented in NestJS',
        };
      } else if (data.popup_data?.job_data_source === 'spreadsheet_import') {
        // Handle spreadsheet import
        candidates = data.candidates || [];
        dataSource = data.popup_data.job_data_source;
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId =
          data.popup_data.recruiterId ||
          data.job?.recruiterId ||
          data.recruiterId ||
          '';
      } else if (data.candidates) {
        // Handle general candidates upload
        candidates = data.candidates;
        dataSource = data.data_source || '';
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId =
          data.popup_data?.recruiterId ||
          data.job?.recruiterId ||
          data.recruiterId ||
          '';
      } else if (data.resdex_profile_data) {
        // Handle Resdex profile data
        candidates = JSON.parse(data.resdex_profile_data);
        dataSource = 'profile_data_naukri';
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId = data.recruiterId || data.job?.recruiterId || '';
      } else if (
        data.linkedin_premium_profile_data ||
        data.linkedinUrl ||
        data.linkedin_url
      ) {
        const premiumPayload = data.linkedin_premium_profile_data ?? {
          linkedin_url: data.linkedinUrl || data.linkedin_url,
          linkedinUrl: data.linkedinUrl || data.linkedin_url,
        };
        candidates = Array.isArray(premiumPayload)
          ? premiumPayload
          : [premiumPayload];
        dataSource = 'linkedin_premium';
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId = data.recruiterId || data.job?.recruiterId || '';
      } else if (data.linkedin_search_results) {
        // Handle LinkedIn search results
        candidates = data.linkedin_search_results;
        dataSource = 'linkedin_search';
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId = data.recruiterId || data.job?.recruiterId || '';
        console.log(`Processing ${candidates.length} LinkedIn search results`);
      } else if (data.json_data) {
        // Handle generic JSON data with nested structure
        try {
          const jsonData =
            typeof data.json_data === 'string'
              ? JSON.parse(data.json_data)
              : data.json_data;
          console.log(
            'Parsed JSON data structure:',
            Array.isArray(jsonData) ? 'Array' : typeof jsonData,
          );
          console.log(
            'JSON data sample:',
            JSON.stringify(jsonData).substring(0, 200) + '...',
          );
          if (jsonData.data?.users) {
            candidates = jsonData.data.users;
            console.log('Using jsonData.data.users, count:', candidates.length);
          } else if (Array.isArray(jsonData)) {
            candidates = jsonData;
            console.log('Using jsonData array, count:', candidates.length);
          } else {
            candidates = [jsonData];
            console.log('Using single jsonData wrapped in array');
          }
        } catch (parseError: any) {
          console.error('Error parsing JSON data:', parseError);
          return {
            status: 'fail',
            message: 'Invalid JSON data format',
            error: parseError.message,
          };
        }

        dataSource = data.data_source || '';
        jobId = resolveUploadProjectId(data);
        jobName = resolveUploadProjectName(data);
        recruiterId =
          data.popup_data?.recruiterId ||
          data.job?.recruiterId ||
          data.recruiterId ||
          '';
      } else {
        return {
          status: 'fail',
          message: 'No valid data format found in request',
        };
      }

      console.log(
        `Processing ${candidates.length} candidates from data source: ${dataSource}`,
      );
      console.log(
        `Job ID: ${jobId}, Job Name: ${jobName}, Recruiter ID: ${recruiterId}`,
      );

      // Additional debugging for job information extraction
      console.log('Job information extraction debug:');
      console.log('- data.popup_data:', data.popup_data);
      console.log('- Selected jobId:', jobId);
      console.log('- Selected jobName:', jobName);

      if (!candidates || candidates.length === 0) {
        return {
          status: 'fail',
          message: 'No candidates found in request data',
        };
      }

      if (!dataSource) {
        return {
          status: 'fail',
          message: 'Data source not specified',
        };
      }

      if (!jobId || !jobName) {
        return {
          status: 'fail',
          message: 'Job ID and Job Name are required',
        };
      }

      const timestamp = new Date().toISOString();
      // Generate a unique upload session ID for this request to ensure each upload gets processed
      // even if multiple requests come in simultaneously for the same job
      const uploadSessionId = v4();

      // Get recruiter ID for progress reporting
      let actualRecruiterId: string = recruiterId;
      if (!actualRecruiterId) {
        try {
          const currentUser = await new WorkspaceMemberArxService(
            this.staticGraphQLService,
          ).getCurrentUser(apiToken, origin);
          actualRecruiterId = currentUser?.workspaceMember?.id ?? '';
          console.log(
            '🔍 [UploadProfiles] Extracted recruiter ID from current user:',
            actualRecruiterId,
          );
          console.log(
            '🔍 [UploadProfiles] Current user workspace member:',
            currentUser?.email,
          );
          console.log('🔍 [UploadProfiles] Current user id:', currentUser?.id);
        } catch (userError: any) {
          console.warn(
            'Could not get current user for progress reporting:',
            userError.message,
          );
        }
      } else {
        console.log(
          '🔍 [UploadProfiles] Using provided recruiter ID:',
          actualRecruiterId,
        );
      }

      // Calculate total batches for progress tracking
      const batchSize = 30;
      const totalBatches = Math.ceil(candidates.length / batchSize);

      // Publish upload started notification
      if (actualRecruiterId) {
        try {
          console.log('Publishing upload started notification...');
          await this.uploadProgressPubSubService.publishUploadStarted(
            actualRecruiterId,
            candidates.length,
            totalBatches,
          );
          console.log('Successfully published upload started notification');
        } catch (pubSubError: any) {
          console.warn('Pub-sub notification failed:', pubSubError.message);
        }
      } else {
        console.warn(
          'No recruiterId available, skipping upload started notification',
        );
      }

      if (dataSource === 'linkedin_premium') {
        try {
          const workspaceId =
            await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
          candidates = await hydrateLinkedinPremiumCandidates(
            candidates,
            (linkedinUrl) =>
              this.fetchLinkedinProfileService.execute({
                workspaceId,
                input: { linkedinUrl },
              }),
          );
        } catch (hydrateError) {
          console.warn(
            'fetch-linkedin-profile hydration failed; using CRX parse payload',
            hydrateError instanceof Error ? hydrateError.message : hydrateError,
          );
        }
      }

      // Check if we support this data source with new transformation pipeline
      if (this.processCandidatesService.isDataSourceSupported(dataSource)) {
        console.log(
          `Using new transformation pipeline for data source: ${dataSource}`,
        );
        const queueStartChatAfter =
          data.queue_start_chat_after === true || data.start_chat === true;
        const options =
          dataSource === 'linkedin_premium' && queueStartChatAfter
            ? { queueStartChatAfter: true }
            : undefined;
        await this.processCandidatesService.queueRawDataForProcessing(
          candidates,
          dataSource,
          jobId,
          jobName,
          actualRecruiterId || '',
          timestamp,
          origin,
          apiToken,
          uploadSessionId,
          options,
        );
      } else {
        console.log(
          `Data source ${dataSource} not supported by new pipeline, using legacy processing`,
        );

        // For backward compatibility, fall back to legacy processing
        await this.processCandidatesService.send(
          candidates,
          jobId,
          jobName,
          timestamp,
          apiToken,
          actualRecruiterId || '',
          origin,
        );
      }

      return {
        status: 'ok',
        data: { isMultiprocess: true },
        message: 'Profiles upload processing queued successfully',
        jobId: jobId,
      };
    } catch (error: any) {
      console.error('Error in uploadProfiles:', error);

      // Publish upload error notification
      try {
        const currentUser = await new WorkspaceMemberArxService(
          this.staticGraphQLService,
        ).getCurrentUser(apiToken, origin);
        const recruiterId = currentUser?.workspaceMember?.id;
        if (recruiterId) {
          await this.uploadProgressPubSubService.publishUploadError(
            recruiterId,
            error.message || 'Unknown error occurred',
          );
        }
      } catch (pubSubError: any) {
        console.warn('Pub-sub error notification failed:', pubSubError.message);
      }

      return {
        status: 'fail',
        message: 'Failed to perform operation',
        error: error.message,
      };
    }
  }

  @Post('post-candidates')
  @UseGuards(JwtAuthGuard)
  async sourceCandidates(@Req() req: any) {
    console.log('Called post candidates API');
    const apiToken = req.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const origin = req.headers['x-origin-domain'] || req.headers.origin;
    const jobId = req.body?.job_id;
    const jobName = req.body?.job_name;
    const recruiterId = req.body?.recruiterId;
    const dataSource = req.body?.data_source || req.body?.dataSource;

    console.log('arxenaSiteId:', jobId);
    console.log('dataSource:', dataSource);
    const data: PersonCandidateDraft[] = req.body?.data;

    console.log(
      'Data len of candidates received in post candidates API:',
      data.length,
    );
    console.log('First candidats:', data[0]);
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 1000));
    const timestamp = req.body?.timestamp || new Date().toISOString();
    try {
      // Process profiles and get all the necessary data
      const jobIdProcesed = await this.processCandidatesService.send(
        data,
        jobId,
        jobName,
        timestamp,
        apiToken,
        recruiterId || '',
        origin,
      );
      console.log('recruiterId::', recruiterId);
      // const gateway = this.webSocketGateway.sendToUser.getInstance();

      // Note: Progress notifications are now handled via Redis pub-sub
      console.log('Candidates processing started for job:', jobId);

      return {
        status: 'success',
        message: 'Candidate processing queued successfully',
        jobId: jobId,
      };
    } catch (error: any) {
      console.error('Error in sourceCandidates:', error);

      return {
        status: 'error',
        error: error.message,
        details: error.response?.data || error.stack,
      };
    }
  }

  @Post(['get-project-by-id', 'get-job-by-id'])
  @UseGuards(JwtAuthGuard)
  async getJobById(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const projectId = request.body.projectId ?? request.body.jobId;

      if (!projectId) {
        return {
          status: 'Failed',
          message: 'Missing required field: projectId',
        };
      }
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const workspaceKeys =
        await this.workspaceQueryService.getWorkspaceKeys(workspaceId);
      const isOrgChartEnabled = resolveIsOrgChartEnabledFromWorkspace(
        workspaceKeys?.is_org_chart_enabled,
      );
      const query = getGraphqlToFindManyProjects(isOrgChartEnabled);

      const response = await this.staticGraphQLService.executeGraphQL(
        query,
        {
          filter: { id: { eq: projectId } },
          limit: 1,
          orderBy: [{ position: 'AscNullsFirst' }],
        },
        apiToken,
      );

      const projects = response?.data?.data?.projects?.edges || [];
      const project = projects.length > 0 ? projects[0].node : null;

      if (!project) {
        return {
          status: 'Failed',
          message: 'Project not found',
        };
      }

      return {
        status: 'Success',
        project,
        // Legacy alias for callers still reading `.job`
        job: project,
      };
    } catch (err: any) {
      console.error('Error fetching project by ID:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post(['get-all-projects', 'get-all-jobs'])
  @UseGuards(JwtAuthGuard)
  async getJobs(@Req() request: any) {
    const apiToken = request?.headers?.authorization
      ?.split(' ')[1]
      .replace(/[\r\n]+/g, '');
    let projects: Array<{ node: Project; cursor?: string }> = [];

    if (!apiToken) {
      return { projects, jobs: projects };
    }

    try {
      projects =
        await this.candidateWorkspaceGraphQLService.fetchAllProjectEdgesForNav(
          apiToken,
        );
      console.log('Number of projects in get all projects:', projects.length);
    } catch (error: any) {
      console.error('Error fetching projects in get all projects:', error);
      projects = [];
    }

    return { projects, jobs: projects };
  }

  @Post(['post-project', 'post-job'])
  @UseGuards(JwtAuthGuard)
  async postJob(@Req() request: any) {
    let uuid;

    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const data = request.body;

      // A project with no recruiter cannot start a candidate chat: the chat
      // resolves its sender from recruiterId. Fall back to the caller when the
      // request does not name one.
      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getCurrentUser(apiToken, request.headers.origin);
      const recruiterId =
        data?.recruiterId || currentUser?.workspaceMember?.id || undefined;

      const graphqlVariables = {
        input: {
          name: data?.job_name,
          arxenaSiteId: data?.job_id,
          isActive: true,
          jobLocation: data?.jobLocation,
          jobCode: data?.jobCode,
          recruiterId,
          companyId: data?.companyId,
        },
      };

      const responseNew = await this.staticGraphQLService.executeGraphQL(
        graphqlToAddNewProject,
        graphqlVariables,
        apiToken,
      );
      console.log('responseNew:', responseNew);
      await this.markOldJobsInactive(apiToken);

      const createProject = responseNew?.data?.data?.createProject as
        | {
            id: string;
          }
        | undefined;
      console.log('Response from create project', responseNew.data);
      uuid = createProject?.id;

      return { status: 'success', job_uuid: uuid, project_uuid: uuid };
    } catch (error: any) {
      console.log('Error in postJob', error);

      return { error: error.message };
    }
  }

  @Post(['mark-old-projects-inactive', 'mark-old-jobs-inactive'])
  @UseGuards(JwtAuthGuard)
  async markOldJobsInactive(@Req() req: any) {
    console.log('markOldJobsInactive');

    const apiToken =
      typeof req === 'string'
        ? req
        : req.headers.authorization.split(' ')[1].replace(/[\r\n]+/g, '');
    console.log('Marking old projects inactive in this function');
    const responseForAllProjects =
      await this.staticGraphQLService.executeGraphQL(
        graphqlToFindManyProjects,
        {},
        apiToken,
      );
    console.log('responseForAllProjects:', responseForAllProjects);
    const projects = responseForAllProjects?.data?.data?.projects?.edges || [];

    const sortedProjects = projects.sort((a: any, b: any) => {
      const dateA = new Date(a.node.createdAt);
      const dateB = new Date(b.node.createdAt);
      return dateB.getTime() - dateA.getTime();
    });
    for (let i = 0; i < sortedProjects.length; i++) {
      const projectId = sortedProjects[i].node.id;
      const isActive = sortedProjects[i].node.isActive;
      if (isActive && i >= 5) {
        console.log('Marking project inactive:', projectId);
        await this.staticGraphQLService.executeGraphQL(
          UpdateOneProject,
          {
            idToUpdate: projectId,
            input: {
              id: projectId,
              isActive: false,
            },
          },
          apiToken,
        );
      }
    }
  }

  @Post('add-questions')
  @UseGuards(JwtAuthGuard)
  async addQuestions(@Req() request: any) {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const data = request.body;
      const arxenaSiteId = data?.job_id;
      const jobName = data?.job_name;
      const jobObject: Project =
        await this.candidateWorkspaceGraphQLService.getJobDetails(
          arxenaSiteId,
          jobName,
          apiToken,
        );

      if (!jobObject?.id) {
        return {
          status: 'Failed',
          message: 'Job not found',
        };
      }

      const questions = Array.isArray(data?.questions) ? data.questions : [];
      const existingQuestions =
        await this.otherFieldsService.fetchJobChatQuestions(
          jobObject.id,
          apiToken,
        );

      console.log('Number Questions:', questions?.length);
      const mergedQuestions = mergeChatQuestionsPreservingOrder(
        existingQuestions,
        questions,
      );

      await this.otherFieldsService.updateProjectChatQuestions(
        jobObject.id,
        mergedQuestions,
        apiToken,
      );

      return { status: 'success' };
    } catch (error: any) {
      console.log('Error in add questions', error);

      return { error: (error as Error).message };
    }
  }

  @Post('update-chat-questions')
  @UseGuards(JwtAuthGuard)
  async updateChatQuestions(@Req() request: any) {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const projectId = request.body.projectId ?? request.body.jobId;
      const { chatQuestions, previousQuestions } = request.body;

      if (!projectId || !Array.isArray(chatQuestions)) {
        return {
          status: 'Failed',
          message: 'projectId and chatQuestions are required',
        };
      }

      await this.otherFieldsService.updateProjectChatQuestions(
        projectId,
        chatQuestions,
        apiToken,
        Array.isArray(previousQuestions) ? previousQuestions : [],
      );

      return { status: 'success' };
    } catch (error: any) {
      console.log('Error in update chat questions', error);

      return { error: (error as Error).message };
    }
  }

  @Post('update-candidate-field-value')
  @UseGuards(JwtAuthGuard)
  async updateCandidateFieldValue(@Req() request: any): Promise<object> {
    try {
      console.log('Going to update candidate field value::');
      console.log('request.body::', request.body);
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { candidateId, fieldName, value } = request.body;

      if (!candidateId || !fieldName) {
        return {
          status: 'Failed',
          message: 'Missing required fields: candidateId or fieldName',
        };
      }

      const result = await this.candidateService.updateCandidateFieldValue(
        candidateId,
        fieldName,
        value,
        apiToken,
      );

      return {
        status: 'Success',
        message: 'Candidate field value updated successfully',
        result,
      };
    } catch (err: any) {
      console.error('Error updating candidate field value:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('update-candidate-field')
  @UseGuards(JwtAuthGuard)
  async updateCandidateField(@Req() request: any): Promise<object> {
    try {
      const origin =
        request.headers['x-origin-domain'] || request.headers.origin;
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { candidateId, fieldName, value, personId } = request.body;

      if (!candidateId || !fieldName) {
        return {
          status: 'Failed',
          message: 'Missing required fields: candidateId or fieldName',
        };
      }

      const result = await this.candidateService.updateCandidateField(
        personId,
        candidateId,
        fieldName,
        value,
        apiToken,
        origin,
      );

      return {
        status: 'Success',
        message: 'Candidate field updated successfully',
        result,
      };
    } catch (err: any) {
      console.error('Error updating candidate field:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post(['get-candidate-fields-by-project', 'get-candidate-fields-by-job'])
  @UseGuards(JwtAuthGuard)
  async getCandidateFieldsByJob(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const projectId = request.body.projectId ?? request.body.jobId;

      console.log('Fetching candidate fields for projectId:', projectId);

      const projectIdValidation = validateAndExtractProjectId(projectId);
      if (!projectIdValidation.isValid) {
        return createProjectIdErrorResponse(projectIdValidation.error!);
      }

      const actualProjectId = projectIdValidation.projectId!;
      console.log('Using actual projectId:', actualProjectId);

      const candidateFields =
        await this.candidateService.getCandidateFieldsByProjectId(
          actualProjectId,
          apiToken,
        );

      console.log(
        `Found ${candidateFields?.length || 0} candidate fields for project ${actualProjectId}`,
      );

      const formattedFields = candidateFields.map((field: string) => ({
        name: field || '',
        label: field || '',
      }));

      formattedFields.push({
        name: 'jobTitle',
        label: 'jobTitle',
      });

      return {
        status: 'Success',
        candidateFields: formattedFields,
        otherFieldKeys: formattedFields,
      };
    } catch (err: any) {
      console.error('Error fetching candidate fields by project:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('find-job')
  @UseGuards(JwtAuthGuard)
  async findJobByPathPosition(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const { path_position } = request.body;

    try {
      if (!path_position) {
        return {
          status: 'Failed',
          message: 'Missing required field: path_position',
        };
      }

      const job = await this.findJob(path_position, apiToken);

      return {
        status: 'Success',
        job: job,
      };
    } catch (err: any) {
      console.error('Error finding job by path position:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post([
    'update-project-in-arxena-and-sheets',
    'update-job-in-arxena-and-sheets',
  ])
  @UseGuards(JwtAuthGuard)
  async updateJobInArxena(@Req() req: any): Promise<any> {
    console.log('going to update job in arxena');
    const apiToken = req.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');

    try {
      if (!req?.body?.job_name || !req?.body?.arxena_site_id) {
        throw new Error('Missing required fields: job_name or arxena_site_id');
      }

      console.log('this is the job name:', req.body.job_name);
      console.log('this is the arxena site id:', req.body.arxena_site_id);

      const response = await this.callUpdateJobInArxena(
        req.body.job_name,
        req.body.arxena_site_id,
        apiToken,
      );

      return {
        ...response?.data,
      };
    } catch (error: any) {
      console.log('Error in updateJobInArxena:', error);

      return { error: error.message };
    }
  }

  private async callUpdateJobInArxena(
    jobName: string,
    arxenaSiteId: string,
    apiToken: string,
  ): Promise<any> {
    try {
      console.log('going to update job in arxena');

      const url =
        process.env.ENV_NODE === 'production'
          ? 'https://arxena.com/update_one_job'
          : 'http://localhost:5050/update_one_job';

      console.log('url:', url);
      const response = await axios.post(
        url,
        { job_name: jobName, arxena_site_id: arxenaSiteId },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken}`,
          },
        },
      );
      console.log('response:', response.data);
      return response.data;
    } catch (error: any) {
      console.error('Error calling update job in Arxena:', error);
      return { data: error.message };
    }
  }

  // Helper function for exponential backoff retry
  private async retryWithExponentialBackoff<T>(
    operation: () => Promise<T>,
    maxRetries: number = 3,
    initialDelayMs: number = 1000,
  ): Promise<T> {
    let retryCount = 0;
    let delay = initialDelayMs;

    while (true) {
      try {
        return await operation();
      } catch (error: any) {
        retryCount++;
        if (retryCount >= maxRetries) {
          throw error; // If we've hit max retries, throw the last error
        }

        // Calculate delay with exponential backoff (2^retryCount * initialDelay)
        delay = Math.min(initialDelayMs * Math.pow(2, retryCount), 10000); // Cap at 10 seconds
        console.log(`Retry ${retryCount} failed. Retrying in ${delay}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  @Post('process-filter-description')
  @UseGuards(JwtAuthGuard)
  async processAiFilter(@Req() request: any): Promise<object> {
    try {
      const { filterDescription, candidateFields } = request.body;

      if (!filterDescription) {
        return {
          status: 'Failed',
          message: 'Missing required field: filterDescription',
        };
      }

      console.log(`Processing filter description: ${filterDescription}`);

      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      const filterConfig =
        await this.filterDescriptionProcessorService.generateSingleFilter(
          filterDescription,
          workspaceId,
        );

      // Validate that the selected metadata fields are valid
      const validatedFields =
        this.filterDescriptionProcessorService.validateSelectedFields(
          filterConfig.selectedMetadataFields,
        );

      if (
        validatedFields.length !== filterConfig.selectedMetadataFields.length
      ) {
        console.warn(
          'Some selected metadata fields were invalid and filtered out',
        );
        filterConfig.selectedMetadataFields = validatedFields;
      }

      return {
        status: 'success',
        data: filterConfig,
      };
    } catch (err: any) {
      console.error('Error in process AI filter:', err);
      return {
        status: 'failed',
        error: err.message,
      };
    }
  }

  @Post('compute-tokens')
  @UseGuards(JwtAuthGuard)
  async computeTokens(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const aiFilters = request.body.aiFilters ?? request.body.enrichments;
      const selectedRecordIds = request.body.selectedRecordIds;
      const projectId = request.body.projectId ?? request.body.jobId;

      if (!aiFilters) {
        return {
          status: 'Failed',
          message: 'Missing required field: aiFilters',
        };
      }

      const projectIdValidation = validateAndExtractProjectId(projectId);
      if (!projectIdValidation.isValid) {
        return createProjectIdErrorResponse(projectIdValidation.error!);
      }

      const aiFiltersRequest = {
        aiFilters,
        selectedRecordIds,
        projectId: projectIdValidation.projectId!,
        objectNameSingular: '',
        availableSortDefinitions: [],
        availableFilterDefinitions: [],
        objectRecordId: '',
      };

      const tokenAnalysis = await this.aiFilteringService.computeTokens(
        aiFiltersRequest,
        apiToken,
      );

      return {
        status: 'success',
        data: tokenAnalysis,
      };
    } catch (err: any) {
      console.error('Error computing tokens:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('test-snackbar')
  @UseGuards(JwtAuthGuard)
  async testSnackbar(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { recruiterId, message, variant } = request.body;

      if (!recruiterId) {
        return {
          status: 'Failed',
          message: 'Missing required field: recruiterId',
        };
      }

      // Note: Test snackbar functionality is now handled via Redis pub-sub
      console.log('Test snackbar request received:', {
        recruiterId,
        message,
        variant,
      });

      return {
        status: 'Success',
        message: 'Test snackbar event received (handled via pub-sub)',
      };
    } catch (err: any) {
      console.error('Error processing test snackbar:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('test-whatsapp-failure-notification')
  @UseGuards(JwtAuthGuard)
  async testWhatsAppFailureNotification(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { recruiterId, phoneNumber, message, error } = request.body;

      if (!recruiterId) {
        return {
          status: 'Failed',
          message: 'Missing required field: recruiterId',
        };
      }

      // Note: WhatsApp failure notifications are now handled via Redis pub-sub
      const testData = {
        phoneNumber: phoneNumber || '918976372055',
        message: message || 'Test WhatsApp message',
        error: error || 'Connection timeout',
        timestamp: new Date().toISOString(),
        jid: `${phoneNumber || '918976372055'}@s.whatsapp.net`,
      };

      console.log('Test WhatsApp failure notification received:', testData);

      return {
        status: 'Success',
        message:
          'Test WhatsApp failure notification received (handled via pub-sub)',
        data: testData,
      };
    } catch (err: any) {
      console.error(
        'Error processing test WhatsApp failure notification:',
        err,
      );
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('send-ai-filtering-progress')
  @UseGuards(JwtAuthGuard)
  async sendAiFilteringProgress(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const {
        recruiterId,
        step,
        message,
        progress_percentage,
        total_records,
        processed_records,
        current_enrichment,
        total_enrichments,
        timestamp,
      } = request.body;

      if (!recruiterId) {
        return {
          status: 'Failed',
          message: 'Missing required field: recruiterId',
        };
      }

      console.log('AI filtering progress update received:', {
        recruiterId,
        step,
        message,
        progress_percentage,
        total_records,
        processed_records,
        current_enrichment,
        total_enrichments,
        timestamp,
      });

      return {
        status: 'Success',
        message: 'AI filtering progress update received (handled via pub-sub)',
      };
    } catch (err: any) {
      console.error('Error processing AI filtering progress:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('update-table-data')
  @UseGuards(JwtAuthGuard)
  async updateDataTable(@Req() request: any): Promise<object> {
    try {
      console.log('Going to update table data');
      console.log('request.body::', request.body);
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { recruiterId } = request.body;

      if (!recruiterId) {
        return {
          status: 'Failed',
          message: 'Missing required field: recruiterId',
        };
      }

      // Note: Table data updates are now handled via Redis pub-sub
      console.log(
        'Table data update request received for recruiter:',
        recruiterId,
      );

      return {
        status: 'Success',
        message: 'Data table refresh request received (handled via pub-sub)',
      };
    } catch (err: any) {
      console.error('Error processing table data update:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('send-notification-to-recruiter')
  @UseGuards(JwtAuthGuard)
  async sendNotificationToRecruiter(@Req() request: any): Promise<object> {
    try {
      console.log('Going to send notification to recruiter');
      console.log('request.body::', request.body);
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { message } = request.body;
      const origin = request.headers.origin;

      console.log('Origin in sendNotificationToRecruiter:', origin);

      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getCurrentUser(apiToken, origin);
      const recruiterId = currentUser?.workspaceMember?.id;

      if (!recruiterId) {
        return {
          status: 'Failed',
          message: 'Missing required field: recruiterId',
        };
      }

      console.log('recruiterId::', recruiterId);

      // Note: Notifications are now handled via Redis pub-sub
      console.log('Notification request received:', {
        recruiterId,
        message: message || 'Sending notification to recruiter',
        timestamp: new Date().toISOString(),
      });

      return {
        status: 'Success',
        message: 'Notification request received (handled via pub-sub)',
      };
    } catch (err: any) {
      console.error('Error processing notification:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('get-phone-number-status')
  @UseGuards(JwtAuthGuard)
  async getPhoneNumberStatus(@Req() request: any): Promise<object> {
    try {
      console.log('Getting phone number status');
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const phoneNumber =
        request.body?.phoneNumber || request.body?.phone_number;

      if (!phoneNumber) {
        return {
          status: 'Failed',
          message: 'Missing required field: phoneNumber',
        };
      }

      console.log(`Getting status for phone number: ${phoneNumber}`);

      const personObj: PersonNode | undefined = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).getPersonDetailsByPhoneNumber(String(phoneNumber), apiToken);

      const candidateNode = personObj?.candidates?.edges?.[0]?.node;
      const projectInfo = candidateNode?.project;

      if (!candidateNode || !projectInfo) {
        console.log(
          'No candidate/project found for phone number, returning empty status payload',
        );
        return {
          status: 'success',
          job_name: '',
          job_status: '',
          job_id: '',
          candidate_id: '',
          person_id: personObj?.id || '',
        };
      }

      const responseObj = {
        status: 'success',
        job_name: projectInfo?.name || '',
        job_id: projectInfo?.id || '',
        job_status: candidateNode?.status || '',
        candidate_id: candidateNode?.id || '',
        person_id: personObj?.id || '',
      };

      console.log('get-phone-number-status response:', responseObj);
      return responseObj;
    } catch (err: any) {
      console.error('Error getting phone number status:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('update-candidate-status')
  @UseGuards(JwtAuthGuard)
  async updateCandidateStatus(@Req() request: any): Promise<object> {
    try {
      console.log('Going to update candidate status');
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { phone_number, candidate_status, candidate_id } = request.body;

      console.log(
        `Got phone number: ${phone_number}, status: ${candidate_status}, candidate_id: ${candidate_id}`,
      );

      // Status mapping from labels to values (matching the STATUS_LABELS_REVERSE)
      const STATUS_LABELS_REVERSE: Record<string, string> = {
        'Not Interested': 'NOT_INTERESTED',
        Interested: 'INTERESTED',
        'CV Received': 'CV_RECEIVED',
        'Not Fit': 'NOT_FIT',
        Screening: 'SCREENING',
        'Recruiter Interview': 'RECRUITER_INTERVIEW',
        'CV Sent': 'CV_SENT',
        'Client Interview': 'CLIENT_INTERVIEW',
        Negotiation: 'NEGOTIATION',
      };

      // Map status from label to value
      const status_value =
        STATUS_LABELS_REVERSE[candidate_status] || candidate_status;
      console.log(
        `Mapped status from '${candidate_status}' to '${status_value}'`,
      );

      if (!candidate_id) {
        console.error('No candidate_id provided for status update');
        return {
          status: 'Failed',
          message: 'Missing required field: candidate_id',
        };
      }

      // Use the imported GraphQL mutation

      // Prepare the GraphQL variables
      const variables = {
        idToUpdate: candidate_id,
        input: {
          status: status_value,
        },
      };

      console.log('Making GraphQL request to update candidate status:', {
        variables,
      });

      // Make the GraphQL request
      const response = await this.staticGraphQLService.executeGraphQL(
        graphQltoUpdateOneCandidate,
        variables,
        apiToken,
      );

      if (response?.data?.data?.updateCandidate) {
        console.log(
          'Successfully updated candidate status in Twenty:',
          response.data,
        );

        return {
          status: 'Success',
          candidate_id: candidate_id,
          candidate_status: status_value,
          message: 'Candidate status updated successfully in Twenty',
        };
      } else {
        console.error('Failed to update candidate status in Twenty:', response);
        return {
          status: 'Failed',
          message: 'Failed to update candidate status',
          error: response?.data?.errors || 'Unknown error',
        };
      }
    } catch (err: any) {
      console.error('Error updating candidate status:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  @Post('get_user_obj')
  @UseGuards(JwtAuthGuard)
  async getUserObj(@Req() request: any): Promise<object> {
    try {
      console.log('Going to get user object', 'CandidateSourcingController');
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const origin =
        request.headers['x-origin-domain'] || request.headers.origin;

      let chromeExtensionId = 'najjmciobphkllanmfgffjjjcbejnbci'; // default

      // Extract extension ID from origin if it's a chrome extension
      if (origin && origin.startsWith('chrome-extension://')) {
        chromeExtensionId = origin.replace('chrome-extension://', '');
      }
      console.log(
        `chromeExtensionId in getUserObj: ${chromeExtensionId}`,
        'CandidateSourcingController',
      );
      // Get current user data using the same approach as WorkspaceMemberArxService
      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getCurrentUser(apiToken, origin);
      // Get all jobs for the user using staticGraphQLService
      const responseFromGetAllJobs =
        await this.staticGraphQLService.executeGraphQL(
          graphqlToFindManyProjects,
          {
            filter: { isActive: { eq: true } },
            limit: 30,
            orderBy: [{ position: 'AscNullsFirst' }],
          },
          apiToken,
        );
      const jobs: any[] =
        responseFromGetAllJobs?.data?.data?.projects?.edges || [];

      const workspaceMember = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getFromCurrentUser(apiToken, origin);

      // Map jobs to the expected format
      const mappedJobs = jobs.map((jobEdge: any) => {
        const job = jobEdge.node;
        return {
          user_id: currentUser?.id || 'dummy_user_id',
          job_id: job.id,
          job_name: job.name,
          jobCode: job.jobCode || '',
          job_company_name: job.name, // Using job name as company name for now
          job_company_id: job.pathPosition || 'dummy_company_id',
          sublists: [
            {
              sublist_name: job.name,
              sublist_id: job.id,
              created_date: job.createdAt,
            },
          ],
          start_date: job.createdAt,
          status: job.isActive ? 'active' : 'inactive',
          hot_columns: this.getDefaultHotColumns(),
          statuses: this.getDefaultStatuses(),
        };
      });

      // Create the user object matching the expected structure
      const userObj = {
        _id: currentUser?.id || 'dummy_user_id',
        full_name:
          [workspaceMember?.name?.firstName, workspaceMember?.name?.lastName]
            .filter(Boolean)
            .join(' ')
            .trim() ||
          `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() ||
          'Dummy User',
        email: currentUser?.email || 'dummy@example.com',
        phone: workspaceMember?.phoneNumber || '+1234567890',
        token: 'some',
        origin: currentUser?.currentWorkspace?.subdomain || 'colorful-panther',
        currentWorkspaceMemberId:
          currentUser?.workspaceMember?.id || 'dummy_workspace_member_id',
        twentyId: currentUser?.id || 'dummy_twenty_id',
        currentWorkspaceId:
          currentUser?.currentWorkspace?.id || 'dummy_workspace_id',
        plan: {
          credits: 0,
          queries: 10,
          customer_status: 'plan_0',
          plan: 'plan_0',
        },
        grouped_users: [],
        registration_ip_address: '127.0.0.1',
        reg_timestamp: currentUser?.createdAt || new Date().toISOString(),
        ipinfo_resp: {},
        stripe_customer_id: 'cus_dummy_customer_id',
        twenty_api_key: apiToken,
        jobs: mappedJobs,
        chrome_extension_id: chromeExtensionId,
        all_jobs: mappedJobs.map((job) => ({
          user_id: job.user_id,
          job_id: job.job_id,
          job_name: job.job_name,
          start_date: job.start_date,
          status: job.status,
        })),
      };

      return {
        status: 'successful_fid',
        user_obj: userObj,
      };
    } catch (err: any) {
      console.error('Error in getUserObj:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  // Persists the Chrome extension ID on the current user's workspaceMember.
  @Post('set-chrome-extension-id')
  @UseGuards(JwtAuthGuard)
  async setChromeExtensionId(@Req() request: any): Promise<object> {
    console.log(
      'Going to set chrome extension id',
      'CandidateSourcingController',
    );
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const rawBody = request.body ?? {};
      let chromeExtensionId = '';
      if (typeof rawBody.chromeextensionId === 'string') {
        chromeExtensionId = rawBody.chromeextensionId.trim();
      }
      if (!chromeExtensionId && typeof rawBody.chromeExtensionId === 'string') {
        chromeExtensionId = rawBody.chromeExtensionId.trim();
      }
      if (!chromeExtensionId && typeof rawBody.extension_id === 'string') {
        chromeExtensionId = rawBody.extension_id.trim();
      }

      if (!chromeExtensionId) {
        return {
          status: 'Failed',
          message:
            'Missing chromeextensionId (or chromeExtensionId / extension_id)',
        };
      }

      const origin =
        request.headers['x-origin-domain'] || request.headers.origin || '';

      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getCurrentUser(apiToken, origin);
      const workspaceMemberId = currentUser?.workspaceMember?.id;
      if (!workspaceMemberId) {
        return {
          status: 'Failed',
          message: 'No workspace member on current user',
        };
      }

      const updateResponse = await this.staticGraphQLService.executeGraphQL(
        graphQLToUpdateOneWorkspaceMemberArx,
        {
          idToUpdate: workspaceMemberId,
          input: { chromeExtensionId },
        },
        apiToken,
      );

      const updated = updateResponse?.data?.data?.updateWorkspaceMember?.id;
      const gqlErrors = updateResponse?.data?.errors;

      if (!updated || gqlErrors?.length) {
        console.error(
          'setChromeExtensionId GraphQL error:',
          gqlErrors ?? updateResponse?.data,
        );
        return {
          status: 'Failed',
          message: 'Failed to update workspace member',
          error: gqlErrors ?? updateResponse?.data,
        };
      }

      return {
        status: 'Success',
        workspaceMemberId: updated,
        chromeExtensionId,
      };
    } catch (err: any) {
      console.error('Error in setChromeExtensionId:', err);
      return {
        status: 'Failed',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private getDefaultHotColumns() {
    return [
      // { type: 'text', data: 'Remarks', width: 110, title: 'Remarks', id: 1 },
      // { type: 'text', data: 'full_name', width: 110, title: 'Name', id: 2 },
      // { type: 'text', data: 'job_company_name', width: 110, title: 'Company', id: 3 },
      // { type: 'text', data: 'job_title', width: 180, title: 'Job Title', id: 4 },
      // { type: 'text', data: 'std_function', width: 90, title: 'Function', id: 5, className: 'htCenter' },
      // { type: 'text', data: 'std_grade', width: 75, title: 'Grade', id: 6, className: 'htCenter' },
      // { type: 'text', data: 'profile_url', width: 80, title: 'Profile URL', id: 7, renderer: 'html', className: 'htCenter' },
      // { type: 'dropdown', data: 'current_status', title: 'Status', source: ['Sourced', 'Enriched', 'Contacted', 'Disinterested', 'Interested', 'On Hold', 'CV Sent', 'Client Interview', 'Joined'], width: 120, id: 8, className: 'htCenter' },
      // { type: 'text', data: 'std_function_root', width: 100, title: 'Func Root', id: 9, className: 'htCenter' },
      // { type: 'text', data: 'profile_title', width: 200, title: 'Profile Intro', id: 10 },
      // { type: 'text', data: 'skills', width: 250, title: 'Skills', id: 11 },
      // { type: 'text', title: 'Education Institute Ug', data: 'education_institute_ug', width: 110, id: 12 },
      // { type: 'text', title: 'Education Institute Pg', data: 'education_institute_pg', width: 110, id: 13 },
      // { type: 'text', data: 'phone_numbers', width: 110, title: 'Mobile Phone', id: 14 },
      // { type: 'text', data: 'email_address', width: 100, title: 'E-mail Address', id: 15 },
      // { type: 'numeric', data: 'inferred_salary', width: 70, title: 'Salary', id: 16, className: 'htCenter' },
      // { type: 'numeric', data: 'inferred_years_experience', width: 70, title: 'Experience', id: 17, className: 'htCenter' },
      // { type: 'numeric', data: 'priority', width: 50, title: 'Priority', id: 18, className: 'htCenter' },
      // { type: 'text', data: 'location_name', width: 90, title: 'Location', id: 19 },
      // { type: 'text', data: 'std_location', width: 100, title: 'Std. Location', id: 20 },
      // { type: 'text', data: 'notice_period', width: 90, title: 'Notice Period', id: 21 },
      // { type: 'text', data: 'resume_link', width: 80, title: 'Resume URL', id: 22, renderer: 'html', className: 'htCenter' },
      // { type: 'text', data: 'naukri_search_url', width: 80, title: 'Naukri Search URL', id: 23, renderer: 'html', className: 'htCenter' },
      // { type: 'numeric', data: 'distance_from_location', width: 60, title: 'Distance from Location', id: 24 },
      // { type: 'numeric', data: 'distance_from_job', width: 60, title: 'Distance from Job', id: 25 },
      // { type: 'text', data: 'job_company_id', width: 60, title: 'Org Chart', id: 26 },
      // { type: 'text', data: 'std_company_name', width: 60, title: 'Company Name', id: 27 },
      // { type: 'numeric', data: 'current_role_tenure', width: 60, title: 'Current Role Tenure', id: 28 },
      // { type: 'numeric', data: 'total_tenure', width: 60, title: 'Total Tenure', id: 29 },
      // { type: 'numeric', data: 'total_job_changes', width: 60, title: 'Total Job Changes', id: 30 },
      // { type: 'numeric', data: 'average_tenure', width: 60, title: 'Average Tenure', id: 31 },
      // { type: 'numeric', data: 'count_promotions', width: 60, title: 'Count Promotions', id: 32 },
      // { type: 'numeric', data: 'job_company_linkedin_url', width: 60, title: 'Employees in Function', id: 33, renderer: 'html' },
      // { type: 'numeric', data: 'count_org', width: 60, title: 'Employees in Company', id: 34 },
      // { type: 'numeric', data: 'employees_at_location', width: 60, title: 'Employees at Location', id: 35 },
      // { type: 'numeric', data: 'current_salary', width: 60, title: 'Salary', id: 36, className: 'htCenter' },
      // { type: 'numeric', data: 'years_of_experience', width: 60, title: 'Experience', id: 37, className: 'htCenter' },
      // { type: 'text', data: 'industry', width: 60, title: 'Industry', id: 38 },
      // { type: 'text', data: 'nationality', width: 60, title: 'Nationality', id: 39 },
      // { type: 'text', data: 'year_of_passing', width: 60, title: 'Year Of Passing', id: 40 },
      // { type: 'text', data: 'blank_3', width: 60, title: 'Blank_3', id: 41 },
      // { type: 'numeric', data: 'data_source', width: 60, title: 'Source', id: 42 },
      // { type: 'numeric', data: 'upload_count', width: 50, title: 'Pull ID', id: 43, className: 'htCenter' },
      // { type: 'text', data: 'last_updated', width: 115, title: 'Last Updated', readOnly: 1, editor: 0, id: 44 },
      // { type: 'text', data: 'first_name', width: 60, title: 'First Name', id: 45 },
      // { type: 'text', data: 'last_name', width: 60, title: 'Last Name', id: 46 },
      // { type: 'text', data: 'job_name', width: 80, title: 'Job', id: 47, readOnly: 1, editor: 0, className: 'htCenter' },
      // { type: 'text', data: '_id', width: 60, title: 'ID', readOnly: 1, editor: 0, id: 48 },
      // { type: 'text', data: 'uniqueStringKey', width: 60, title: 'uniqueStringKey', readOnly: 1, editor: 0, id: 49 }
    ];
  }

  private getDefaultStatuses() {
    return [
      { status_name: 'Sourced', status_value: 'sourced', progress_value: 1 },
      { status_name: 'Enriched', status_value: 'enriched', progress_value: 2 },
      {
        status_name: 'Contacted',
        status_value: 'contacted',
        progress_value: 3,
      },
      {
        status_name: 'Disinterested',
        status_value: 'disinterested',
        progress_value: 4,
      },
      {
        status_name: 'Interested',
        status_value: 'interested',
        progress_value: 5,
      },
      {
        status_name: 'On Hold',
        status_value: 'on_hold_by_recruiter',
        progress_value: 6,
      },
      {
        status_name: 'CV Sent',
        status_value: 'on_hold_by_recruiter',
        progress_value: 7,
      },
      {
        status_name: 'Client Interview',
        status_value: 'client_interview',
        progress_value: 8,
      },
      { status_name: 'Joined', status_value: 'joined', progress_value: 9 },
    ];
  }

  @Post('update-contact')
  @UseGuards(JwtAuthGuard)
  async updateContact(@Req() request: any): Promise<object> {
    try {
      console.log('This is the request in update contact:', request.body);
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const contactData = request.body || {};
      const origin =
        request.headers['x-origin-domain'] || request.headers.origin;
      console.log('This is the data in update contact:', contactData);

      // Check if this is a direct download (skip processing if true)
      const directDownload = contactData.direct_download || false;
      console.log(
        'This is the direct_download in update contact:',
        directDownload,
      );

      if (!directDownload) {
        // Process the contact data using candidateService
        // This is similar to the Flask implementation's update_contact_with_contact_data
        await this.candidateService.processContactData(
          contactData,
          origin,
          apiToken,
        );
      } else {
        console.log(
          'Ignoring the update of contact as direct_download is true',
        );
      }

      const responseObj = {
        status: 'success',
      };

      console.log('This is the response_obj from update_contact:', responseObj);
      return responseObj;
    } catch (error: any) {
      console.error('Error in update-contact:', error);
      return {
        status: 'fail',
        message: 'Failed to update contact',
        error: error.message,
      };
    }
  }

  @Post('test-cv-upload')
  @UseGuards(JwtAuthGuard)
  async testCvUpload(@Req() request: any): Promise<object> {
    console.log('Test CV upload endpoint reached');
    console.log('Authorization header:', request.headers.authorization);
    return { status: 'success', message: 'Test endpoint reached' };
  }

  // Repair/backfill: ensure a candidate's resume(s) are attached to every candidate that shares its
  // identity (same email / phone / uniqueStringKey / profile URL) across jobs. Pass any one of the
  // matching candidate IDs.
  @Post('replicate-cv-attachments')
  @UseGuards(JwtAuthGuard)
  async replicateCvAttachments(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const candidateId = request.body?.candidateId;
      if (!candidateId) {
        return { status: 'error', message: 'Missing candidateId' };
      }

      const result =
        await this.candidateService.replicateCvAttachmentsAcrossMatchingCandidates(
          candidateId,
          apiToken,
        );

      return {
        status: 'success',
        message: `Replicated CV attachments across ${result.matchedCandidateIds.length} candidate(s); created ${result.attachmentsCreated} attachment record(s)`,
        ...result,
      };
    } catch (error: any) {
      console.error('Error replicating CV attachments:', error);
      return {
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Failed to replicate CV attachments',
      };
    }
  }

  // Pass { "projectId": "<id>" } (or legacy "jobId") to scope writes to one project.
  @Post('bulk-backfill-cv-attachments')
  @UseGuards(JwtAuthGuard)
  async bulkBackfillCvAttachments(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const dryRun = request.body?.dryRun === true;
      const projectId =
        request.body?.projectId ?? request.body?.jobId ?? undefined;

      const result = await this.candidateService.bulkBackfillCvAttachments(
        apiToken,
        dryRun,
        projectId,
      );

      const scope = projectId ? `project ${projectId}` : 'the whole workspace';
      return {
        status: 'success',
        message: dryRun
          ? `Dry run (${scope}): would create ${result.attachmentsCreated} attachment record(s) across ${result.groupsWithReplication} identity group(s)`
          : `Created ${result.attachmentsCreated} attachment record(s) across ${result.groupsWithReplication} identity group(s) (${scope})`,
        ...result,
      };
    } catch (error: any) {
      console.error('Error in bulk CV attachment backfill:', error);
      return {
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Failed to run bulk CV attachment backfill',
      };
    }
  }

  @Post('test-cv-upload-no-auth')
  async testCvUploadNoAuth(@Req() request: any): Promise<object> {
    console.log('Test CV upload endpoint reached (no auth)');
    return { status: 'success', message: 'Test endpoint reached (no auth)' };
  }

  @Post('test-file-upload-no-auth')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
      storage: multer.memoryStorage(), // Store in memory temporarily
      fileFilter: (req, file, callback) => {
        console.log('Multer file filter called (no auth):', {
          fieldname: file.fieldname,
          originalname: file.originalname,
          mimetype: file.mimetype,
        });
        callback(null, true);
      },
    }),
  )
  async testFileUploadNoAuth(
    @Req() request: any,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<object> {
    console.log('Test file upload endpoint reached (no auth)');
    console.log('File:', file);
    return {
      status: 'success',
      message: 'Test file upload reached (no auth)',
      file: file?.originalname,
    };
  }

  @Post('update-contact-with-cv-no-auth')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
      storage: multer.memoryStorage(), // Store in memory temporarily
      fileFilter: (req, file, callback) => {
        console.log('Multer file filter called (no auth):', {
          fieldname: file.fieldname,
          originalname: file.originalname,
          mimetype: file.mimetype,
        });
        callback(null, true);
      },
    }),
  )
  async updateContactWithCvNoAuth(
    @Req() request: any,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<object> {
    try {
      if (!file) {
        console.error('No file provided in request');
        return {
          status: 'error',
          message: 'No file provided',
        };
      }

      console.log('File details:', {
        originalname: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
      });

      return {
        status: 'success',
        message: 'CV upload test successful (no auth)',
        file: file.originalname,
        candidateData: request.body.candidate_data,
        uniqueStringKey: request.body.uniqueStringKey,
      };
    } catch (error: any) {
      console.error('Error processing CV upload test:', error);
      return {
        status: 'error',
        message: error.message || 'Failed to process CV upload test',
        details: error.stack,
      };
    }
  }

  @Post('update-contact-with-cv')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
      storage: multer.memoryStorage(), // Store in memory temporarily
      fileFilter: (req, file, callback) => {
        console.log('Multer file filter called:', {
          fieldname: file.fieldname,
          originalname: file.originalname,
          mimetype: file.mimetype,
        });
        callback(null, true);
      },
    }),
  )
  async updateContactWithCv(
    @Req() request: any,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<object> {
    try {
      console.log(
        'Received direct CV upload from extension hit update-contact-with-cv',
      );
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      console.log(
        'Request body x-origin-domain:',
        request.body['x-origin-domain'],
      );
      if (!request.headers['x-origin-domain']) {
        // Check if 'x-origin-domain' is present in the form fields in addition to headers
        if (
          !request.headers['x-origin-domain'] &&
          request.body['x-origin-domain']
        ) {
          request.headers['x-origin-domain'] = request.body['x-origin-domain'];
        }
      }
      const origin =
        request.headers['x-origin-domain'] || request.headers.origin || '';
      console.log('Origin in updateContactWithCv:', origin);
      if (!file) {
        console.error('No file provided in request');
        return {
          status: 'error',
          message: 'No file provided',
        };
      }

      let candidateData: any = {};
      let uniqueStringKey = '';
      let profileDataStr = '';
      let resdex_key: string | undefined;
      let resdex_encryptedResId: string | undefined;
      let resdex_doubleEncryptedUserName: string | undefined;
      let resdex_download_resId: string | undefined;
      let resdex_download_uname: string | undefined;

      try {
        const candidateDataStr = request.body.candidate_data || '{}';
        candidateData = JSON.parse(candidateDataStr);
        uniqueStringKey = request.body.uniqueStringKey || '';
        profileDataStr = request.body.profile_data;

        // Extract Resdex identity fields when present
        resdex_key = candidateData.resdex_key;
        resdex_encryptedResId = candidateData.resdex_encryptedResId;
        resdex_doubleEncryptedUserName =
          candidateData.resdex_doubleEncryptedUserName;
        resdex_download_resId = candidateData.resdex_download_resId;
        resdex_download_uname = candidateData.resdex_download_uname;
      } catch (parseError: any) {
        console.error('Error parsing form data:', parseError);
        return {
          status: 'error',
          message: 'Invalid form data format',
          error: parseError.message,
        };
      }

      let jobName = 'default_job';
      let jobProcess = {};

      // Process profile data if provided
      if (profileDataStr) {
        try {
          const profileData = JSON.parse(profileDataStr);
          const directDownload = profileData.direct_download || false;
          console.log('This is the profileData:', profileData);
          console.log(
            'This is the direct_download in updateContactWithCv:',
            directDownload,
          );
          // Extract job name from popup_data
          if (profileData.popup_data?.job_name) {
            jobName = profileData.popup_data.job_name;
          }

          if (!directDownload) {
            console.log(
              'This is the direct_download in updateContactWithCv if condition:',
              directDownload,
            );
            const contactData = {
              json_data: profileData.json_data || '{}',
              popup_data: profileData.popup_data || {},
              data_source: profileData.data_source || '',
            };
            await this.candidateService.processContactData(
              contactData,
              origin,
              apiToken,
            );
          } else {
            // Even for direct downloads, ensure candidate exists in the specified job
            // This ensures CV uploads are associated with the correct job
            console.log(
              'Direct download detected, but ensuring candidate exists in specified job',
            );
            const contactData = {
              json_data: profileData.json_data || '{}',
              popup_data: profileData.popup_data || {},
              data_source: profileData.data_source || '',
              direct_download: true,
            };
            // Process contact data to ensure candidate is created/updated in the job
            // This is important for CV uploads to be associated with the correct job
            await this.candidateService.processContactData(
              contactData,
              origin,
              apiToken,
            );
            // Add a small delay to allow candidate creation/update to complete
            // This ensures the candidate exists in the job before CV upload
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }

          // Extract job info from profile data
          const jsonDataStr = profileData.json_data || '{}';
          const jsonData = JSON.parse(jsonDataStr);
          // If profileData contains more accurate Resdex identity, prefer it
          if (!resdex_key && jsonData.resdex_key) {
            resdex_key = jsonData.resdex_key;
          }
          if (!resdex_encryptedResId && jsonData.resdex_encryptedResId) {
            resdex_encryptedResId = jsonData.resdex_encryptedResId;
          }
          if (
            !resdex_doubleEncryptedUserName &&
            jsonData.resdex_doubleEncryptedUserName
          ) {
            resdex_doubleEncryptedUserName =
              jsonData.resdex_doubleEncryptedUserName;
          }
          const profileUrl = jsonData.profile_url || jsonData.window_url;
          if (profileUrl) {
            console.log('Profile URL found:', profileUrl);
          }
        } catch (error: any) {
          console.error('Error extracting job info from profile data:', error);
          // Continue processing even if profile data parsing fails
        }
      }

      // Use job name from candidate data if not found in profile
      if (!jobName || jobName === 'default_job') {
        jobName = candidateData.job_name || 'default_job';
      }

      // Generate unique string key if not provided

      // Get workspace information
      let workspaceId;
      try {
        workspaceId =
          await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
        if (!workspaceId) {
          throw new Error('Could not get workspace ID from token');
        }
      } catch (error: any) {
        console.error('Error getting workspace ID:', error);
        return {
          status: 'error',
          message: 'Failed to get workspace information',
          error: error.message,
        };
      }

      // File storage accepts only alphanumerics, dots, dashes and underscores
      // in a path segment; job names and CV file names carry spaces and more
      const toPathSegment = (value: string): string =>
        value.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') ||
        'untitled';
      const fileName = toPathSegment(
        file.originalname ||
          request.body.file_name ||
          `cv_${uniqueStringKey}.pdf`,
      );
      const jobFolder = toPathSegment(String(jobName ?? ''));
      const filePath = `workspace-${workspaceId}/client_uploads/client_cv_uploads/${jobFolder}/${fileName}`;

      try {
        // Ensure the file buffer is valid
        if (!file.buffer || file.buffer.length === 0) {
          throw new Error('File buffer is empty or invalid');
        }

        await this.fileStorageService.write({
          file: file.buffer as Uint8Array,
          name: fileName,
          mimeType: file.mimetype,
          folder: `workspace-${workspaceId}/client_uploads/client_cv_uploads/${jobFolder}`,
        });
        console.log(`Saved CV file to storage: ${filePath}`);
      } catch (fileError: any) {
        console.error('Error saving file:', fileError);
        return {
          status: 'error',
          message: 'Failed to save file',
          error: fileError.message,
        };
      }

      // Process the contact data - use profileData if available, otherwise fallback to candidateData
      let contactData: any;
      let profileUrl = '';

      // Prepare popup_data with job information
      let popupData: any = {};
      if (profileDataStr) {
        try {
          const profileData = JSON.parse(profileDataStr);
          popupData = profileData.popup_data || {};
        } catch (error: any) {
          console.warn('Error parsing profileData for popup_data:', error);
        }
      }

      // Add job information to popup_data if not already present
      if (!popupData.job_name && jobName && jobName !== 'default_job') {
        popupData.job_name = jobName;
      }
      if (
        !popupData.twenty_job_id &&
        !popupData.job_id &&
        candidateData.job_id
      ) {
        popupData.twenty_job_id = candidateData.job_id;
      }
      if (!popupData.recruiterId) {
        try {
          const workspaceMember = await new WorkspaceMemberArxService(
            this.staticGraphQLService,
          ).getFromCurrentUser(apiToken, origin);
          if (workspaceMember?.id) {
            popupData.recruiterId = workspaceMember.id;
          }
        } catch (error: any) {
          console.warn('Could not get recruiter ID for popup_data:', error);
        }
      }

      if (profileDataStr) {
        try {
          const profileData = JSON.parse(profileDataStr);
          const jsonDataStr = profileData.json_data || '{}';
          const jsonData = JSON.parse(jsonDataStr);
          profileUrl = jsonData.profile_url || jsonData.candidate_profile || '';

          contactData = {
            profile_url: profileUrl,
            json_data: jsonDataStr,
            popup_data: popupData, // Include popup_data with job information
          };
        } catch (error: any) {
          console.error(
            'Error parsing profileData for contact processing:',
            error,
          );
          // Fallback to candidateData
          profileUrl = candidateData.profile_url || '';
          contactData = {
            profile_url: profileUrl,
            json_data: JSON.stringify(candidateData),
            popup_data: popupData, // Include popup_data with job information
          };
        }
      } else {
        // Fallback to candidateData if no profileData
        profileUrl = candidateData.profile_url || '';
        console.log(
          'Using candidateData for contact processing, profile_url:',
          profileUrl,
        );

        contactData = {
          profile_url: profileUrl,
          json_data: JSON.stringify(candidateData),
          popup_data: popupData, // Include popup_data with job information
        };
      }

      // If Resdex identity says this CV/contact pairing is unsafe, strip phone/email from json_data
      if (
        resdex_encryptedResId &&
        resdex_download_resId &&
        resdex_encryptedResId !== resdex_download_resId
      ) {
        try {
          const parsed = JSON.parse(contactData.json_data || '{}');
          if (parsed.phone_number || parsed.email_address) {
            console.warn(
              '[updateContactWithCv] Resdex encryptedResId mismatch for CV upload. ' +
                'Removing phone_number and email_address from contact data to avoid wrong merge.',
            );
            delete parsed.phone_number;
            delete parsed.email_address;
            contactData.json_data = JSON.stringify(parsed);
          }
        } catch (stripError) {
          console.warn(
            '[updateContactWithCv] Failed to strip phone/email on identifier mismatch:',
            stripError,
          );
        }
      }

      // Process the CV upload with error handling
      try {
        await this.candidateService.processCvUploadToTwenty(
          contactData,
          filePath,
          uniqueStringKey,
          apiToken,
          origin,
        );
        console.log('CV processing completed successfully');
      } catch (cvError) {
        console.error('Error processing CV:', cvError);
        return {
          status: 'error',
          message: 'CV saved to storage but failed to attach to candidate',
          error: cvError instanceof Error ? cvError.message : String(cvError),
          file_path: filePath,
          uniqueStringKey,
        };
      }

      // Update table data with error handling
      try {
        const workspaceMember = await new WorkspaceMemberArxService(
          this.staticGraphQLService,
        ).getFromCurrentUser(apiToken, origin);

        await this.candidateService.updateTableData(
          workspaceMember?.id || workspaceId,
          apiToken,
        );
        console.log('[CV-Upload] Update table data completed');
      } catch (error: any) {
        console.error('[CV-Upload] Error updating table data:', error);
        // Don't fail the whole request if table update fails
      }

      // Return response similar to original update_contact
      const responseObj: Record<string, any> = {
        status: 'success',
        message: 'CV uploaded and processed successfully',
        file_path: filePath,
        uniqueStringKey: uniqueStringKey,
      };

      // Add job info to response if available
      if (jobName && jobName !== 'default_job') {
        responseObj['job_name'] = jobName;
      }
      if (Object.keys(jobProcess).length > 0) {
        responseObj['job_process'] = jobProcess;
      }

      console.log('CV upload completed successfully:', responseObj);
      return responseObj;
    } catch (error: any) {
      console.error('Error processing CV upload:', error);
      return {
        status: 'error',
        message: error.message || 'Failed to process CV upload',
        details: error.stack,
      };
    }
  }

  @Post('chatkit-session')
  @UseGuards(JwtAuthGuard)
  async createChatKitSession(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { workflowId, userId } = request.body;

      if (!workflowId) {
        return {
          status: 'Failed',
          message: 'Missing required field: workflowId',
        };
      }

      // Use OpenAI API to create a ChatKit session
      const openaiApiKey = process.env.OPENAI_API_KEY;

      if (!openaiApiKey) {
        return {
          status: 'Failed',
          message: 'OpenAI API key not configured',
        };
      }

      // Generate a device/user ID if not provided
      const deviceId =
        userId ||
        `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      try {
        const response = await axios.post(
          'https://api.openai.com/v1/chatkit/sessions',
          {
            workflow: { id: workflowId },
            user: deviceId,
          },
          {
            headers: {
              'Content-Type': 'application/json',
              'OpenAI-Beta': 'chatkit_beta=v1',
              Authorization: `Bearer ${openaiApiKey}`,
            },
          },
        );

        return {
          status: 'Success',
          client_secret: response.data.client_secret,
        };
      } catch (openaiError: any) {
        console.error(
          'Error creating ChatKit session:',
          openaiError.response?.data || openaiError.message,
        );
        return {
          status: 'Failed',
          message: 'Failed to create ChatKit session',
          error:
            openaiError.response?.data?.error?.message || openaiError.message,
        };
      }
    } catch (err: any) {
      console.error('Error in createChatKitSession:', err);
      return {
        status: 'Failed',
        error: err.message,
      };
    }
  }

  /**
   * Update contact information from enrichment results.
   * POST /candidate-sourcing/update-contact-from-enrichment
   */
  @Post('update-contact-from-enrichment')
  @UseGuards(JwtAuthGuard)
  async updateContactFromEnrichment(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const { linkedinUrl, emails, phones, candidateId } = request.body;
      const projectId = request.body.projectId ?? request.body.jobId;

      if (!linkedinUrl) {
        return {
          status: 'error',
          message: 'linkedinUrl is required',
        };
      }

      // projectId/jobName optional — required for org chart, optional for DataTable/CRX

      let candidates: any[] = [];
      if (candidateId) {
        const foundCandidates =
          await this.candidateService.findCandidatesByProfileUrl(
            linkedinUrl,
            apiToken,
          );
        if (foundCandidates.length > 0) {
          const foundCandidate = foundCandidates.find(
            (c: any) => c.id === candidateId,
          );
          candidates = foundCandidate ? [foundCandidate] : [];
        }
      } else {
        candidates = await this.candidateService.findCandidatesByProfileUrl(
          linkedinUrl,
          apiToken,
        );

        if (projectId && candidates.length > 0) {
          const project =
            await this.candidateWorkspaceGraphQLService.getJobDetails(
              projectId,
              '',
              apiToken,
            );
          if (project) {
            candidates = candidates.filter((candidate: any) => {
              return (
                getCandidateProjectIdForByLinkedInUrls(
                  candidate as Record<string, unknown>,
                ) === projectId
              );
            });
          }
        }
      }

      if (!candidates || candidates.length === 0) {
        return {
          status: 'error',
          message:
            'Candidate not found. Please save the candidate to a job first using upload-profiles.',
        };
      }

      // Update email and phone for each candidate
      for (const candidate of candidates) {
        const personId = candidate.peopleId || null;

        // Update email if provided
        if (emails && Array.isArray(emails) && emails.length > 0) {
          const primaryEmail = emails[0];
          const additionalEmails = emails.slice(1);

          await this.candidateService.handleEmailUpdateWithStructure(
            candidate.id,
            personId,
            {
              primaryEmail,
              additionalEmails,
            },
            apiToken,
          );
        }

        // Update phone if provided
        if (phones && Array.isArray(phones) && phones.length > 0) {
          const phoneNumber = phones[0];
          await this.candidateService.updateCandidateField(
            personId || '',
            candidate.id,
            'phoneNumber',
            phoneNumber,
            apiToken,
            'contact_enrichment',
          );
        }
      }

      return {
        status: 'success',
        message: 'Contact information updated successfully',
        updatedCandidates: candidates.length,
      };
    } catch (error: any) {
      console.error('Error updating contact from enrichment:', error);
      return {
        status: 'error',
        message: error.message || 'Failed to update contact information',
      };
    }
  }

  /**
   * Check which LinkedIn URLs have saved candidates.
   * GET /candidate-sourcing/candidates/by-linkedin-urls?linkedinUrls=...&projectId=...
   * Legacy query param `jobId` is still accepted.
   */
  @Get('candidates/by-linkedin-urls')
  @UseGuards(JwtAuthGuard)
  async getCandidatesByLinkedInUrls(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const linkedinUrls = request.query.linkedinUrls
        ? Array.isArray(request.query.linkedinUrls)
          ? request.query.linkedinUrls
          : request.query.linkedinUrls.split(',')
        : [];
      const projectId = request.query.projectId ?? request.query.jobId;

      if (!linkedinUrls || linkedinUrls.length === 0) {
        return {
          status: 'error',
          message: 'linkedinUrls query parameter is required',
        };
      }

      const results: Record<
        string,
        {
          saved: boolean;
          candidateIds?: string[];
          projectIds?: string[];
          jobIds?: string[];
        }
      > = {};
      const isNonEmptyString = (value: unknown): value is string =>
        typeof value === 'string' && value.length > 0;

      for (const linkedinUrl of linkedinUrls) {
        try {
          const candidates =
            await this.candidateService.findCandidatesByProfileUrl(
              linkedinUrl,
              apiToken,
            );

          if (candidates && candidates.length > 0) {
            const candidateIds = candidates.map((c: any) => c.id);
            const projectIds = candidates
              .map((c: any) =>
                getCandidateProjectIdForByLinkedInUrls(
                  c as Record<string, unknown>,
                ),
              )
              .filter(isNonEmptyString);

            if (projectId) {
              const filteredCandidates = candidates.filter(
                (c: any) =>
                  getCandidateProjectIdForByLinkedInUrls(
                    c as Record<string, unknown>,
                  ) === projectId,
              );
              const filteredProjectIds = filteredCandidates
                .map((c: any) =>
                  getCandidateProjectIdForByLinkedInUrls(
                    c as Record<string, unknown>,
                  ),
                )
                .filter(isNonEmptyString);
              results[linkedinUrl] = {
                saved: filteredCandidates.length > 0,
                candidateIds:
                  filteredCandidates.length > 0
                    ? filteredCandidates.map((c: any) => c.id)
                    : undefined,
                projectIds:
                  filteredProjectIds.length > 0
                    ? filteredProjectIds
                    : undefined,
                jobIds:
                  filteredProjectIds.length > 0
                    ? filteredProjectIds
                    : undefined,
              };
            } else {
              results[linkedinUrl] = {
                saved: true,
                candidateIds,
                projectIds: projectIds.length > 0 ? projectIds : undefined,
                jobIds: projectIds.length > 0 ? projectIds : undefined,
              };
            }
          } else {
            results[linkedinUrl] = {
              saved: false,
            };
          }
        } catch (error: any) {
          console.error(`Error checking candidates for ${linkedinUrl}:`, error);
          results[linkedinUrl] = {
            saved: false,
          };
        }
      }

      return {
        status: 'success',
        results,
      };
    } catch (error: any) {
      console.error('Error getting candidates by LinkedIn URLs:', error);
      return {
        status: 'error',
        message: error.message || 'Failed to check candidates',
      };
    }
  }

  @Post('get-queries-and-mutations')
  async getQueriesAndMutations(): Promise<object> {
    const allQueries = {
      queries: queries,
      mutations: mutations,
    };
    return allQueries;
  }

  @Post('search-candidates-sql')
  @UseGuards(JwtAuthGuard)
  async searchCandidates(@Req() request: any) {
    try {
      const startTime = performance.now();
      let lastStepTime = startTime;
      const timings: Record<string, number> = {};
      const body = request.body;
      const token = request.headers.authorization
        .split(' ')[1]
        .replace(/\r|\n/g, '');
      const payload =
        await this.workspaceQueryService.getWorkspaceIdFromToken(token);
      timings['extract_and_token'] = performance.now() - lastStepTime;
      lastStepTime = performance.now();

      const projectIdsFilter =
        body.filter?.projectId?.in ?? body.filter?.jobsId?.in;
      if (!projectIdsFilter || !Array.isArray(projectIdsFilter)) {
        throw new HttpException(
          'Invalid projectId/jobsId filter',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!body.limit || typeof body.limit !== 'number') {
        throw new HttpException(
          'Invalid limit parameter',
          HttpStatus.BAD_REQUEST,
        );
      }

      const dataSourceSchema =
        this.workspaceQueryService.getDataSourceSchema(payload);
      const sql = `
        SELECT
          c.id, c.name, c."updatedAt", c."createdAt", c."status", p."jobTitle", c."whatsappProvider",
          c."candConversationStatus", c."peopleId", c.source, c.campaign,
          c."projectId", c.remarks, c."messagingChannel", c."candidateFlags", p."uniqueStringKey",
          c."chatCount", c."otherFields",
          COALESCE(JSON_AGG(CASE WHEN wm.id IS NOT NULL THEN JSON_BUILD_OBJECT('updatedAt', wm."updatedAt", 'messageObj', wm."messageObj", 'createdAt', wm."createdAt", 'whatsappDeliveryStatus', wm."whatsappDeliveryStatus", 'id', wm.id, 'name', wm.name, 'recruiterId', wm."recruiterId", 'message', wm.message, 'candidateId', wm."candidateId", 'projectId', wm."projectId", 'position', wm.position, 'phoneTo', wm."phoneTo", 'phoneFrom', wm."phoneFrom") ELSE NULL END) FILTER (WHERE wm.id IS NOT NULL), '[]'::json) as chatMessages
        FROM ${dataSourceSchema}."_candidate" c
        LEFT JOIN ${dataSourceSchema}."person" p ON c."peopleId" = p.id AND p."deletedAt" IS NULL
        LEFT JOIN ${dataSourceSchema}."_chatMessage" wm ON c.id = wm."candidateId"
        WHERE c."deletedAt" IS NULL
          AND COALESCE(c."candidateFlags"->>'stopChat', 'false') = 'false'
          AND COALESCE(c."candidateFlags"->>'startChat', 'false') = 'true'
          AND COALESCE(c."candidateFlags"->>'startVideoInterviewChatCompleted', 'false') != 'true'
          AND COALESCE(c."candidateFlags"->>'startMeetingSchedulingChatCompleted', 'false') != 'true'
          AND c."projectId" = ANY($1) ${body.lastCursor ? 'AND c."updatedAt" < $3' : ''}
        GROUP BY c.id, p."jobTitle", p."uniqueStringKey"
        ORDER BY c."updatedAt" DESC
        LIMIT $2
      `;

      const shouldFetchAllPages = body.fetchAllPages === true;
      let allResults: any[] = [];
      let currentCursor = body.lastCursor;
      let hasMorePages = true;
      let pageCount = 0;
      let lastBatchLength = 0;
      const maxPages = body.maxPages || 100;

      while (hasMorePages && pageCount < maxPages) {
        const params = [
          projectIdsFilter,
          body.limit,
          ...(currentCursor ? [new Date(currentCursor)] : []),
        ];
        const batch =
          await this.workspaceQueryService.executeWorkspaceRawQuery<any[]>(
            sql,
            params,
            payload,
          );
        lastBatchLength = batch.length;
        allResults = allResults.concat(batch);
        hasMorePages = batch.length === body.limit;
        if (hasMorePages && batch.length > 0) {
          currentCursor = batch[batch.length - 1].updatedAt.toISOString();
        }
        pageCount++;
      }

      const result = allResults;
      const totalTime = performance.now() - startTime;
      const edges = result.map((row: any) => ({
        cursor: row.updatedAt.toISOString(),
        node: {
          id: row.id,
          name: row.name,
          updatedAt: row.updatedAt,
          createdAt: row.createdAt,
          status: row.status,
          jobTitle: row.jobTitle,
          whatsappProvider: row.whatsappProvider,
          phoneNumber: row.phone_number || { primaryPhoneNumber: '' },
          email: row.email || { primaryEmail: '' },
          candConversationStatus: row.candConversationStatus,
          peopleId: row.peopleId,
          source: row.source,
          campaign: row.campaign,
          jobsId: row.projectId ?? row.jobsId,
          remarks: row.remarks,
          messagingChannel: row.messagingChannel,
          candidateFlags: row.candidateFlags,
          uniqueStringKey: row.uniqueStringKey,
          hiringNaukriUrl: row.hiring_naukri_url || {
            primaryLinkUrl: '',
            primaryLinkLabel: '',
          },
          resdexNaukriUrl: row.resdex_naukri_url || {
            primaryLinkUrl: '',
            primaryLinkLabel: '',
          },
          linkedinUrl: row.linkedin_url || {
            primaryLinkUrl: '',
            primaryLinkLabel: '',
          },
          otherFields: parseRowOtherFields(row),
          chatMessages: {
            edges: (row.chatMessages || row.whatsapp_messages || []).map(
              (wm: any) => ({ node: wm }),
            ),
          },
          chatCount: row.chatCount,
        },
      }));
      const pageInfo = {
        hasNextPage: shouldFetchAllPages
          ? false
          : lastBatchLength === body.limit,
        endCursor:
          result.length > 0
            ? result[result.length - 1].updatedAt.toISOString()
            : null,
      };
      return {
        data: { candidates: { edges, pageInfo } },
        executionTime: totalTime,
      };
    } catch (error: any) {
      console.error('Error in search Candidates:', error);
      throw new HttpException(
        error.message || 'Failed to search candidates',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('get-candidates-graphql-queries-execution-service')
  async getCandidatesGraphQLQueriesExecutionService(
    @Req() request: any,
  ): Promise<object> {
    const apiToken = request.headers.authorization
      ?.split(' ')[1]
      ?.replace(/[\r\n]+/g, '');
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateDataWithFieldValues,
      {},
      apiToken,
    );
    return response;
  }

  @Post('get-candidate-id-by-hiring-naukri-url')
  @UseGuards(JwtAuthGuard)
  async getCandidateIdsByHiringNaukriURL(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const hiringNaukriUrl = request.body.hiringNaukriUrl;
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        {
          filter: {
            people: {
              hiringNaukriUrl: { primaryLinkUrl: { eq: hiringNaukriUrl } },
            },
          },
        },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | { edges: CandidateEdge[]; pageInfo: PageInfo }
        | undefined;
      const candidateId = candidates?.edges[0]?.node?.id;
      return { candidateId };
    } catch (err: any) {
      return { candidateId: null };
    }
  }

  @Post('get-candidate-id-by-resdex-naukri-url')
  @UseGuards(JwtAuthGuard)
  async getCandidateIdsByResdexNaukriURL(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const resdexNaukriUrl = request.body.resdexNaukriUrl;
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        {
          filter: {
            people: {
              resdexNaukriUrl: { primaryLinkUrl: { eq: resdexNaukriUrl } },
            },
          },
        },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | { edges: CandidateEdge[]; pageInfo: PageInfo }
        | undefined;
      const candidateId = candidates?.edges[0]?.node?.id;
      return { candidateId };
    } catch (err: any) {
      return { candidateId: null };
    }
  }

  @Post('get-ids-by-unique-string-key')
  @UseGuards(JwtAuthGuard)
  async getIdsByUniqueStringKey(
    @Req() request: any,
  ): Promise<{ candidateIds: string[]; personId: string | undefined }> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlQueryToFindManyPeople,
        {
          filter: { uniqueStringKey: { eq: request.body.uniqueStringKey } },
        },
        apiToken,
      );
      const people = response?.data?.data?.people as
        | { edges: PersonEdge[]; pageInfo: PageInfo }
        | undefined;
      const candidateIds =
        people?.edges[0]?.node?.candidates?.edges
          ?.map((edge: any) => edge.node?.id)
          .filter((id: string) => id) || [];
      return { candidateIds, personId: people?.edges[0]?.node?.id };
    } catch (err: any) {
      return { candidateIds: [], personId: undefined };
    }
  }

  @Post('get-id-by-naukri-url')
  @UseGuards(JwtAuthGuard)
  async getCandidateIdByNaukriURL(
    @Req() request: any,
  ): Promise<{ candidateId: string | null }> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    try {
      const url =
        request.body[
          request.body.resdexNaukriUrl ? 'resdexNaukriUrl' : 'hiringNaukriUrl'
        ];
      const type = request.body.resdexNaukriUrl ? 'resdex' : 'hiring';
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        {
          filter: { [`${type}NaukriUrl`]: { url: { eq: url } } },
        },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | { edges: CandidateEdge[]; pageInfo: PageInfo }
        | undefined;
      const candidateId = candidates?.edges[0]?.node?.id || null;
      return { candidateId };
    } catch (err: any) {
      return { candidateId: null };
    }
  }

  @Post('delete-people-and-candidates-from-candidate-id')
  @UseGuards(JwtAuthGuard)
  async deletePeopleFromCandidateIds(@Req() request: any): Promise<object> {
    const candidateId = request.body.candidateId;
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');

    const candidateObjresponse = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      {
        filter: { id: { eq: candidateId } },
      },
      apiToken,
    );
    const candidateObj = candidateObjresponse?.data?.data?.candidates as
      | { edges: CandidateEdge[]; pageInfo: PageInfo }
      | undefined;
    const candidateNode = candidateObj?.edges[0]?.node;

    if (!candidateNode) {
      return { status: 'Failed', message: 'Candidate not found' };
    }
    const personId = candidateNode?.people?.id;
    if (!personId) {
      return { status: 'Failed', message: 'Person ID not found' };
    }

    try {
      await this.staticGraphQLService.executeGraphQL(
        graphqlMutationToDeleteManyCandidates,
        {
          filter: { id: { in: [candidateId] } },
        },
        apiToken,
      );
    } catch (err: any) {
      return { status: 'Failed', message: 'Error deleting candidate' };
    }
    try {
      await this.staticGraphQLService.executeGraphQL(
        graphqlMutationToDeleteManyPeople,
        {
          filter: { id: { in: [personId] } },
        },
        apiToken,
      );
      return { status: 'Success' };
    } catch (err: any) {
      return { status: 'Failed', message: 'Error deleting person' };
    }
  }

  @Post('delete-people-and-candidates-from-person-id')
  @UseGuards(JwtAuthGuard)
  async deletePeopleFromPersonIds(@Req() request: any): Promise<object> {
    const personId = request.body.personId;
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');

    const personresponse = await this.staticGraphQLService.executeGraphQL(
      graphqlQueryToFindManyPeople,
      {
        filter: { id: { eq: personId } },
      },
      apiToken,
    );
    const personObj = personresponse?.data?.data?.people as
      | { edges: PersonEdge[]; pageInfo: PageInfo }
      | undefined;
    const personNode = personObj?.edges[0]?.node;

    if (!personNode) {
      return { status: 'Failed', message: 'Candidate not found' };
    }
    const candidateId = personNode?.candidates?.edges[0]?.node?.id;
    if (!candidateId) {
      return { status: 'Failed', message: 'candidateId ID not found' };
    }

    try {
      await this.staticGraphQLService.executeGraphQL(
        graphqlMutationToDeleteManyCandidates,
        {
          filter: { id: { in: [candidateId] } },
        },
        apiToken,
      );
    } catch (err: any) {
      return { status: 'Failed', message: 'Error deleting candidate' };
    }
    try {
      await this.staticGraphQLService.executeGraphQL(
        graphqlMutationToDeleteManyPeople,
        {
          filter: { id: { in: [personId] } },
        },
        apiToken,
      );
      return { status: 'Success' };
    } catch (err: any) {
      return { status: 'Failed', message: 'Error deleting person' };
    }
  }

  @Post('delete-people-and-candidates-bulk')
  @UseGuards(JwtAuthGuard)
  async deletePeopleAndCandidatesBulk(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const { candidateIds, personIds } = request.body;
    const BATCH_SIZE = 100;
    const results: { succeeded: string[]; failed: string[] } = {
      succeeded: [],
      failed: [],
    };

    if (!candidateIds?.length && !personIds?.length) {
      return {
        status: 'Failed',
        message: 'No personIds or candidateIds provided',
        results,
      };
    }

    const processBatch = async <T>(
      items: T[],
      batchSize: number,
      processor: (batch: T[]) => Promise<void>,
    ): Promise<void> => {
      for (let i = 0; i < items.length; i += batchSize) {
        await processor(items.slice(i, i + batchSize));
      }
    };

    if (candidateIds?.length) {
      await processBatch<string>(
        candidateIds as string[],
        BATCH_SIZE,
        async (batchCandidateIds) => {
          try {
            const candidatesResponse =
              await this.staticGraphQLService.executeGraphQL(
                graphqlToFetchAllCandidateData,
                {
                  filter: { id: { in: batchCandidateIds } },
                },
                apiToken,
              );
            const candidates = candidatesResponse?.data?.data?.candidates as
              | { edges: CandidateEdge[]; pageInfo: PageInfo }
              | undefined;
            const candidateNodes = candidates?.edges || [];
            const foundCandidateIds = candidateNodes
              .map((edge: CandidateEdge) => edge.node?.id)
              .filter((id: string | undefined): id is string => Boolean(id));
            const personIdsFromCandidates = candidateNodes
              .map((edge: CandidateEdge) => edge.node?.people?.id)
              .filter((id: string | undefined): id is string => Boolean(id));

            if (foundCandidateIds.length === 0) {
              results.failed.push(...batchCandidateIds);

              return;
            }

            await this.staticGraphQLService.executeGraphQL(
              graphqlMutationToDeleteManyCandidates,
              {
                filter: { id: { in: foundCandidateIds } },
              },
              apiToken,
            );
            if (personIdsFromCandidates.length > 0) {
              await this.staticGraphQLService.executeGraphQL(
                graphqlMutationToDeleteManyPeople,
                {
                  filter: { id: { in: personIdsFromCandidates } },
                },
                apiToken,
              );
            }
            results.succeeded.push(...foundCandidateIds);
            const missingCandidateIds = batchCandidateIds.filter(
              (candidateId) => !foundCandidateIds.includes(candidateId),
            );
            results.failed.push(...missingCandidateIds);
          } catch (err: any) {
            results.failed.push(...batchCandidateIds);
          }
        },
      );
    }

    if (personIds?.length) {
      await processBatch<string>(
        personIds as string[],
        BATCH_SIZE,
        async (batchPersonIds) => {
          try {
            const peopleResponse =
              await this.staticGraphQLService.executeGraphQL(
                graphqlQueryToFindManyPeople,
                {
                  filter: { id: { in: batchPersonIds } },
                },
                apiToken,
              );
            const people = peopleResponse?.data?.data?.people as
              | { edges: PersonEdge[]; pageInfo: PageInfo }
              | undefined;
            const peopleNodes = people?.edges || [];
            const foundPersonIds = peopleNodes
              .map((edge: PersonEdge) => edge.node?.id)
              .filter((id: string | undefined): id is string => Boolean(id));
            const candidateIdsFromPeople = peopleNodes
              .flatMap((edge: PersonEdge) => edge.node?.candidates?.edges || [])
              .map((edge) => edge?.node?.id)
              .filter((id: string | undefined): id is string => Boolean(id));

            if (foundPersonIds.length === 0) {
              results.failed.push(...batchPersonIds);

              return;
            }

            if (candidateIdsFromPeople.length > 0) {
              await this.staticGraphQLService.executeGraphQL(
                graphqlMutationToDeleteManyCandidates,
                {
                  filter: { id: { in: candidateIdsFromPeople } },
                },
                apiToken,
              );
            }
            await this.staticGraphQLService.executeGraphQL(
              graphqlMutationToDeleteManyPeople,
              {
                filter: { id: { in: foundPersonIds } },
              },
              apiToken,
            );
            results.succeeded.push(...foundPersonIds);
            const missingPersonIds = batchPersonIds.filter(
              (personId) => !foundPersonIds.includes(personId),
            );
            results.failed.push(...missingPersonIds);
          } catch (err: any) {
            results.failed.push(...batchPersonIds);
          }
        },
      );
    }

    if (results.succeeded.length === 0 && results.failed.length > 0) {
      return {
        status: 'Failed',
        message: `Failed to delete ${results.failed.length} items`,
        results,
      };
    }

    if (results.failed.length > 0) {
      return {
        status: 'Partial',
        message: `Successfully deleted ${results.succeeded.length} items, failed to delete ${results.failed.length} items`,
        results,
      };
    }
    return {
      status: 'Success',
      message: `Successfully deleted ${results.succeeded.length} items`,
      results,
    };
  }

  @Post('delete-project')
  @UseGuards(JwtAuthGuard)
  async deleteProject(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      ?.split(' ')[1]
      ?.replace(/[\r\n]+/g, '');

    if (!apiToken) {
      return { status: 'Failed', message: 'Missing authorization token' };
    }

    const projectId = request.body.projectId ?? request.body.jobId;
    const deleteCandidates = request.body.deleteCandidates === true;
    const projectIdValidation = validateAndExtractProjectId(projectId);

    if (!projectIdValidation.isValid) {
      return createProjectIdErrorResponse(projectIdValidation.error!);
    }

    const actualProjectId = projectIdValidation.projectId!;
    const deleted: Record<string, number> = {};
    const errors: string[] = [];

    const softDeleteByFilter = async (
      mutation: string,
      filter: Record<string, unknown>,
      label: string,
    ) => {
      try {
        const response = await this.staticGraphQLService.executeGraphQL(
          mutation,
          { filter },
          apiToken,
        );
        const payload = response?.data?.data ?? {};
        const deletedRecords = Object.values(payload)[0];
        const deletedCount = Array.isArray(deletedRecords)
          ? deletedRecords.length
          : 0;
        deleted[label] = deletedCount;
      } catch (error: any) {
        const message =
          error instanceof Error ? error.message : `Failed to delete ${label}`;
        errors.push(`${label}: ${message}`);
      }
    };

    // Soft-delete project-scoped records created with / for a project
    await softDeleteByFilter(
      graphqlMutationToDeleteManyAttachments,
      { targetProjectId: { eq: actualProjectId } },
      'attachments',
    );
    await softDeleteByFilter(
      graphqlMutationToDeleteManyVideoInterviewTemplates,
      { projectId: { eq: actualProjectId } },
      'videoInterviewTemplates',
    );

    if (deleteCandidates) {
      const BATCH_SIZE = 100;
      const candidateIds: string[] = [];
      let hasNextPage = true;
      let lastCursor: string | undefined;

      while (hasNextPage) {
        const candidatesResponse =
          await this.staticGraphQLService.executeGraphQL(
            graphqlToFetchAllCandidateData,
            {
              filter: { projectId: { eq: actualProjectId } },
              limit: BATCH_SIZE,
              ...(lastCursor ? { lastCursor } : {}),
            },
            apiToken,
          );
        const candidates = candidatesResponse?.data?.data?.candidates as
          | { edges: CandidateEdge[]; pageInfo: PageInfo }
          | undefined;
        const edges = candidates?.edges ?? [];
        candidateIds.push(
          ...edges
            .map((edge) => edge?.node?.id)
            .filter((id): id is string => Boolean(id)),
        );
        hasNextPage = candidates?.pageInfo?.hasNextPage === true;
        lastCursor = candidates?.pageInfo?.endCursor ?? undefined;
        if (edges.length === 0) {
          hasNextPage = false;
        }
      }

      let candidatesDeleted = 0;
      let candidatesFailed = 0;

      for (let index = 0; index < candidateIds.length; index += BATCH_SIZE) {
        const batchCandidateIds = candidateIds.slice(index, index + BATCH_SIZE);

        try {
          const candidatesResponse =
            await this.staticGraphQLService.executeGraphQL(
              graphqlToFetchAllCandidateData,
              { filter: { id: { in: batchCandidateIds } } },
              apiToken,
            );
          const candidates = candidatesResponse?.data?.data?.candidates as
            | { edges: CandidateEdge[]; pageInfo: PageInfo }
            | undefined;
          const personIdsFromCandidates = (candidates?.edges ?? [])
            .map((edge) => edge.node?.people?.id)
            .filter((id): id is string => Boolean(id));

          await this.staticGraphQLService.executeGraphQL(
            graphqlMutationToDeleteManyCandidates,
            { filter: { id: { in: batchCandidateIds } } },
            apiToken,
          );

          if (personIdsFromCandidates.length > 0) {
            await this.staticGraphQLService.executeGraphQL(
              graphqlMutationToDeleteManyPeople,
              { filter: { id: { in: personIdsFromCandidates } } },
              apiToken,
            );
          }

          candidatesDeleted += batchCandidateIds.length;
        } catch (error: any) {
          candidatesFailed += batchCandidateIds.length;
          const message =
            error instanceof Error
              ? error.message
              : 'Failed to delete candidates';
          errors.push(`candidates batch: ${message}`);
        }
      }

      deleted.candidates = candidatesDeleted;
      if (candidatesFailed > 0) {
        deleted.candidatesFailed = candidatesFailed;
      }
    }

    try {
      await this.staticGraphQLService.executeGraphQL(
        graphqlMutationToDeleteOneProject,
        { idToDelete: actualProjectId },
        apiToken,
      );
      deleted.project = 1;
    } catch (error: any) {
      const message =
        error instanceof Error ? error.message : 'Failed to delete project';
      return {
        status: 'Failed',
        message,
        deleted,
        errors: [...errors, message],
      };
    }

    if (errors.length > 0) {
      return {
        status: 'Partial',
        message: deleteCandidates
          ? 'Project deleted with some dependency cleanup errors'
          : 'Project deleted with some dependency cleanup errors',
        deleted,
        errors,
      };
    }

    return {
      status: 'Success',
      message: deleteCandidates
        ? 'Project and its candidates deleted successfully'
        : 'Project deleted successfully',
      deleted,
    };
  }

  @Post('upload-jd')
  @UseGuards(JwtAuthGuard)
  async uploadJD(@Req() request: any) {
    try {
      const projectId = request.body.projectId ?? request.body.jobId;
      const { attachmentUrl } = request.body;
      if (!projectId || !attachmentUrl) {
        throw new HttpException(
          'Missing projectId or attachmentUrl',
          HttpStatus.BAD_REQUEST,
        );
      }
      const authToken = request.headers.authorization.split(' ')[1];
      const result = await this.jdParserService.processJDFromAttachmentUrl(
        projectId,
        attachmentUrl,
        authToken,
      );
      return result;
    } catch (error: any) {
      throw new HttpException(
        error.message || 'Failed to process JD',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Attach a file the agent already holds (an AgentChat upload, e.g. a JD the
   * recruiter sent on WhatsApp) to a project, and optionally parse it into the
   * project's fields. The file has to be re-uploaded into the attachment FILES
   * field: that field only accepts files written for it, so an AgentChat file
   * cannot be referenced directly.
   */
  @Post('attach-file-to-project')
  @UseGuards(JwtAuthGuard)
  async attachFileToProject(@Req() request: any) {
    try {
      const projectId = request.body.projectId ?? request.body.jobId;
      const { fileId, name, parseJd } = request.body;

      if (!projectId || !fileId) {
        throw new HttpException(
          'Missing projectId or fileId',
          HttpStatus.BAD_REQUEST,
        );
      }

      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      const file = await this.fileService.getFileContentById({
        fileId,
        workspaceId,
        fileFolder: FileFolder.AgentChat,
      });

      if (!file) {
        throw new HttpException('File not found', HttpStatus.NOT_FOUND);
      }

      const fileName = isNonEmptyString(name)
        ? name
        : `attachment-${fileId}.${extensionForMimeType(file.mimeType)}`;
      const tempPath = join(
        tmpdir(),
        `attach-${Date.now()}-${fileName.replace(/[^\w.-]/g, '_')}`,
      );

      try {
        await fsPromises.writeFile(tempPath, file.buffer);

        const uploaded = await this.attachmentProcessing.uploadAttachmentFile(
          tempPath,
          apiToken,
          fileName,
        );

        if (!uploaded?.fileId) {
          throw new HttpException(
            'Failed to store the file for the project',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }

        const attachmentResponse =
          await this.attachmentProcessing.createAttachmentFromUploadedFile(
            {
              input: {
                name: fileName,
                file: [{ fileId: uploaded.fileId, label: fileName }],
                fileCategory: fileCategoryForMimeType(file.mimeType),
                targetProjectId: projectId,
              },
            },
            apiToken,
          );

        const attachmentId =
          attachmentResponse?.data?.data?.createAttachment?.id ?? null;

        if (parseJd === false) {
          return { success: true, attachmentId, parsed: null };
        }

        const jobDetails = await this.jdParserService.processJDFromFile(
          tempPath,
          apiToken,
        );
        const parsed = this.buildProjectUpdateFromJobDetails(jobDetails);

        await this.staticGraphQLService.executeGraphQL(
          UpdateOneProject,
          { idToUpdate: projectId, input: parsed },
          apiToken,
        );

        return { success: true, attachmentId, parsed };
      } finally {
        await fsPromises.unlink(tempPath).catch(() => undefined);
      }
    } catch (error: any) {
      throw new HttpException(
        error.message || 'Failed to attach the file to the project',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Mirrors what the web JD upload writes back to the project, so a JD sent on
  // WhatsApp lands the same way as one uploaded in the app.
  private buildProjectUpdateFromJobDetails(
    jobDetails: JobDetails,
  ): Record<string, unknown> {
    return {
      name: jobDetails.job_name || undefined,
      description: jobDetails.company_one_line_pitch || undefined,
      jobCode: jobDetails.job_code || undefined,
      jobLocation: jobDetails.location || undefined,
      salaryBracket: jobDetails.salary || undefined,
      position: jobDetails.job_name || undefined,
      companyName: jobDetails.company_name || undefined,
      companyDetails: jobDetails.company_one_line_pitch || undefined,
      companyWebsiteUrl: jobDetails.company_website_url || undefined,
      pathPosition: (jobDetails.company_industry || '').replace(
        /[\s\-_]/g,
        '',
      ),
    };
  }

  /**
   * Parse job description (text or file path/URL) and return structured ParsedJobDescription.
   * Merged from candidate-search; use this endpoint for JD parsing.
   */
  @Post('parse-job-description')
  @UseGuards(JwtAuthGuard)
  async parseJobDescription(
    @Body() request: JobDescriptionParseRequest,
    @Req() req: any,
  ): Promise<ParsedJobDescription> {
    try {
      const hasJobDescription =
        (request.jobDescription?.trim().length ?? 0) > 0;
      const hasFilePath = (request.filePath?.trim().length ?? 0) > 0;

      if (!hasJobDescription && !hasFilePath) {
        throw new HttpException(
          'Either job description or file path is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      const apiToken = req.headers.authorization
        ?.replace('Bearer ', '')
        .replace(/[\r\n]+/g, '');
      if (!apiToken) {
        throw new HttpException(
          'API token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      return await this.jdParserService.parseToParsedJobDescription(
        request,
        apiToken,
      );
    } catch (error: any) {
      throw new HttpException(
        error?.message || 'Failed to parse job description',
        error?.status ?? HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('create-prompts')
  @UseGuards(JwtAuthGuard)
  async createPrompts(@Req() request: any): Promise<object> {
    try {
      const apiToken = request.headers.authorization
        .split(' ')[1]
        .replace(/[\r\n]+/g, '');
      const projectId = request.body.projectId ?? request.body.jobId;
      const projectIdValidation = validateAndExtractProjectId(projectId);
      if (!projectIdValidation.isValid) {
        return createProjectIdErrorResponse(projectIdValidation.error!);
      }
      const actualProjectId = projectIdValidation.projectId!;
      // A project stores only the prompts it changed. Writing the whole default
      // blob here froze a copy into every project, so a prompt improvement
      // never reached an existing one.
      await this.staticGraphQLService.executeGraphQL(
        UpdateOneProject,
        {
          idToUpdate: actualProjectId,
          input: {
            prompts: {},
            ...buildProjectConfigUpdate({
              existingConfig: undefined,
              patch: { promptsVersion: PROJECT_PROMPTS_VERSION },
            }),
          },
        },
        apiToken,
      );
      return { status: 'Success' };
    } catch (error: any) {
      throw new HttpException(
        error.message || 'Failed to create prompts',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('get-candidate-status-by-phone-number')
  @UseGuards(JwtAuthGuard)
  async getCandidateStatusByPhoneNumber(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const personObj: PersonNode | undefined = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getPersonDetailsByPhoneNumber(request.body.phoneNumber, apiToken);
    const candidateStatus =
      personObj?.candidates?.edges[0]?.node?.status || 'Unknown';
    return { status: candidateStatus };
  }

  @Post('get-candidate-by-phone-number')
  @UseGuards(JwtAuthGuard)
  async getCandidateIdsByPhoneNumbers(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization
      .split(' ')[1]
      .replace(/[\r\n]+/g, '');
    const personObj: PersonNode | undefined = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getPersonDetailsByPhoneNumber(request.body.phoneNumber, apiToken);
    const candidateId: string | undefined =
      personObj?.candidates?.edges[0]?.node?.id;
    return { candidateId: candidateId as string };
  }

  @Post(['get-candidates-by-project-id', 'get-candidates-by-job-id'])
  @UseGuards(JwtAuthGuard)
  async getCandidatesByJobId(@Req() request: any): Promise<object> {
    const projectId = request.body.projectId ?? request.body.jobId;
    const projectIdValidation = validateAndExtractProjectId(projectId);
    if (!projectIdValidation.isValid) {
      return createProjectIdErrorResponse(projectIdValidation.error!);
    }
    const actualProjectId = projectIdValidation.projectId!;
    const authHeader = request?.headers?.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      return createProjectIdErrorResponse('Missing authorization token');
    }

    const apiToken = authHeader.split(' ')[1].replace(/[\r\n]+/g, '');

    const allCandidates: any[] = [];
    let lastCursor: string | null = null;
    let hasNextPage = true;
    const timestampedFilter = { projectId: { eq: actualProjectId } };

    while (hasNextPage) {
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateDataWithFieldValues,
        {
          lastCursor,
          limit: 400,
          filter: timestampedFilter,
          orderBy: [{ createdAt: 'DESC' }],
        },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidateEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      if (!candidates?.edges?.length) {
        break;
      }
      hasNextPage = candidates.pageInfo?.hasNextPage || false;
      const pageCandidates = candidates.edges.map((edge) => edge.node);
      allCandidates.push(...pageCandidates);
      if (!hasNextPage) break;
      lastCursor = candidates.pageInfo?.endCursor;
    }

    await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).hydrateChatMessagesForCandidates(allCandidates, apiToken);

    return allCandidates;
  }
}
