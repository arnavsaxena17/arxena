import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isOutreachConversationStage } from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import { OutreachInboundReplyWindowService } from 'src/engine/core-modules/outreach-command/jobs/outreach-inbound-reply-window.job';
import { FetchLinkedinMessagesService } from 'src/engine/core-modules/outreach-command/services/fetch-linkedin-messages.service';
import { FetchLinkedinProfileService } from 'src/engine/core-modules/linkedin-profile-runtime/services/fetch-linkedin-profile.service';
import { VisitLinkedinProfileService } from 'src/engine/core-modules/outreach-command/services/visit-linkedin-profile.service';
import { OutreachFakeProfileDetectorService } from 'src/engine/core-modules/outreach-command/services/outreach-fake-profile-detector.service';
import { OutreachFilterProfilesService } from 'src/engine/core-modules/outreach-command/services/outreach-filter-profiles.service';
import { OutreachCommandMaterializeService } from 'src/engine/core-modules/outreach-command/services/outreach-command-materialize.service';
import {
  type OutreachEphemeralCompany,
  OutreachCompaniesCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-companies-cache.service';
import {
  type OutreachEphemeralPerson,
  OutreachPeopleCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import {
  type SaveOutreachCompaniesToCrmInput,
  SaveOutreachCompaniesToCrmService,
} from 'src/engine/core-modules/outreach-command/services/save-outreach-companies-to-crm.service';
import {
  type SaveOutreachPeopleToCrmInput,
  SaveOutreachPeopleToCrmService,
} from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { OutreachTableViewService } from 'src/engine/core-modules/outreach-command/services/outreach-table-view.service';
import { type OutreachTableTab } from 'src/engine/core-modules/outreach-command/utils/outreach-cache-realtime.constants';
import { SearchPeopleForCompanyService } from 'src/engine/core-modules/outreach-command/services/search-people-for-company.service';
import { OutreachWorkspaceProfileProvisioningService } from 'src/engine/core-modules/outreach-command/services/outreach-workspace-profile-provisioning.service';
import {
  OutreachDraftTemplateService,
  type OutreachDraftAttachments,
} from 'src/engine/core-modules/outreach-command/services/outreach-draft-template.service';
import { OutreachSenderProfileService } from 'src/engine/core-modules/outreach-command/services/outreach-sender-profile.service';
import { type OutreachSenderProfile } from 'src/engine/core-modules/outreach-command/types/outreach-sender-profile.type';
import { extractOutreachSenderCollateralText } from 'src/engine/core-modules/outreach-command/utils/extract-outreach-sender-collateral-text.util';
import { OutreachProjectOutreachControlService } from 'src/engine/core-modules/outreach-command/services/outreach-project-outreach-control.service';
import { OutreachCandidateJourneyService } from 'src/engine/core-modules/outreach-command/services/outreach-candidate-journey.service';
import { OutreachDecisionService } from 'src/engine/core-modules/outreach-command/services/outreach-decision.service';
import { QualifyProspectService } from 'src/engine/core-modules/outreach-command/services/qualify-prospect.service';
import { LinkedinSelectionFetchService } from 'src/engine/core-modules/outreach-command/services/linkedin-selection-fetch.service';
import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import { OutreachMemberAssignmentService } from 'src/engine/core-modules/outreach-command/services/outreach-member-assignment.service';
import { type OutreachSampleMessageInclude } from 'src/engine/core-modules/outreach-command/types/outreach-sample-message.types';
import {
  type OutreachMemberAssignmentConfig,
  type OutreachSplitMode,
} from 'src/engine/core-modules/outreach-command/utils/outreach-member-assignment.util';
import { OutreachCopyCandidatesService } from 'src/engine/core-modules/outreach-command/services/outreach-copy-candidates.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

@Controller('outreach-command')
export class OutreachCommandController {
  private readonly logger = new Logger(OutreachCommandController.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly gtmCompaniesCacheService: OutreachCompaniesCacheService,
    private readonly gtmPeopleCacheService: OutreachPeopleCacheService,
    private readonly searchPeopleForCompanyService: SearchPeopleForCompanyService,
    private readonly fetchLinkedinProfileService: FetchLinkedinProfileService,
    private readonly visitLinkedinProfileService: VisitLinkedinProfileService,
    private readonly fetchLinkedinMessagesService: FetchLinkedinMessagesService,
    private readonly gtmInboundReplyWindowService: OutreachInboundReplyWindowService,
    private readonly gtmCommandMaterializeService: OutreachCommandMaterializeService,
    private readonly gtmWorkspaceProfileProvisioningService: OutreachWorkspaceProfileProvisioningService,
    private readonly outreachSenderProfileService: OutreachSenderProfileService,
    private readonly outreachDraftTemplateService: OutreachDraftTemplateService,
    private readonly outreachFakeProfileDetectorService: OutreachFakeProfileDetectorService,
    private readonly outreachFilterProfilesService: OutreachFilterProfilesService,
    private readonly outreachProjectOutreachControlService: OutreachProjectOutreachControlService,
    private readonly outreachCandidateJourneyService: OutreachCandidateJourneyService,
    private readonly outreachDecisionService: OutreachDecisionService,
    private readonly qualifyProspectService: QualifyProspectService,
    private readonly linkedinSelectionFetchService: LinkedinSelectionFetchService,
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
    private readonly outreachMemberAssignmentService: OutreachMemberAssignmentService,
    private readonly outreachTableViewService: OutreachTableViewService,
    private readonly outreachCopyCandidatesService: OutreachCopyCandidatesService,
    private readonly outreachTabService: OutreachTabService,
    private readonly saveOutreachCompaniesToCrmService: SaveOutreachCompaniesToCrmService,
    private readonly saveOutreachPeopleToCrmService: SaveOutreachPeopleToCrmService,
  ) {}

  // CRM companies tagged to the project (company.projectIds), shaped like the
  // Companies tab rows. The tab shows them next to the ephemeral Find list.
  @Get('project-companies')
  async getProjectCompanies(
    @Query('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!projectId || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const rows = await this.outreachTabService.getCrmCompanies(
      workspaceId,
      projectId,
    );

    return {
      companies: rows.map((row) => ({
        id: row.id,
        name: row.name,
        domain: row.domain ?? '',
        industry: row.industry ?? '',
        employees: row.employees ?? '',
        segment: row.segment ?? '',
        icpFit: row.icpFit ?? '',
        status: 'new',
        otherFields: row.otherFields,
      })),
    };
  }

  // Fills the "People found" columns from the people already on the tab.
  @Post('sync-people-found')
  async syncPeopleFound(
    @Body() body: { projectId?: string },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!body?.projectId || body.projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.outreachTabService.syncPeopleFound({
      workspaceId,
      projectId: body.projectId,
    });
  }

  // The filters and sort the agent last applied to this project's table, so a
  // page opened later shows them too.
  @Get('table-view')
  async getTableView(
    @Query('projectId') projectId: string,
    @Query('tab') tab: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!projectId || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return {
      view: await this.outreachTableViewService.get({
        workspaceId,
        projectId,
        tab: tab === 'companies' ? 'companies' : 'people',
      }),
    };
  }

  @Get('cache/companies')
  async getEphemeralCompanies(
    @Query('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    try {
      const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

      if (!apiToken) {
        throw new HttpException(
          'API token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (!projectId || projectId === 'project-id') {
        throw new HttpException(
          'projectId is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const payload = await this.gtmCompaniesCacheService.get(
        workspaceId,
        projectId,
      );

      if (!payload) {
        return {
          companies: [],
          projectId,
          cachedAt: null,
        };
      }

      return {
        companies: payload.companies,
        projectId: payload.projectId,
        cachedAt: payload.cachedAt,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to get GTM companies cache', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to get GTM companies cache',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Put('cache/companies')
  async setEphemeralCompanies(
    @Body()
    body: {
      projectId: string;
      companies: OutreachEphemeralCompany[];
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    try {
      const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

      if (!apiToken) {
        throw new HttpException(
          'API token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      const projectId = body?.projectId;

      if (!projectId || projectId === 'project-id') {
        throw new HttpException(
          'projectId is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!Array.isArray(body?.companies)) {
        throw new HttpException(
          'companies must be an array',
          HttpStatus.BAD_REQUEST,
        );
      }

      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      await this.gtmCompaniesCacheService.set(
        workspaceId,
        projectId,
        body.companies,
      );

      return {
        ok: true,
        projectId,
        count: body.companies.length,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to set GTM companies cache', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to set GTM companies cache',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('cache/people')
  async getEphemeralPeople(
    @Query('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    try {
      const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

      if (!apiToken) {
        throw new HttpException(
          'API token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (!projectId || projectId === 'project-id') {
        throw new HttpException(
          'projectId is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const payload = await this.gtmPeopleCacheService.get(
        workspaceId,
        projectId,
      );

      if (!payload) {
        return {
          people: [],
          projectId,
          cachedAt: null,
        };
      }

      return {
        people: payload.people,
        projectId: payload.projectId,
        cachedAt: payload.cachedAt,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to get GTM people cache', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to get GTM people cache',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Save-to-CRM for the ephemeral Companies tab: plain Company records, never a
  // Candidate and never a Person (enrollment is a separate action).
  @Post('save-companies-to-crm')
  async saveCompaniesToCrm(
    @Body() body: Partial<SaveOutreachCompaniesToCrmInput>,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;

    if (!projectId || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.saveOutreachCompaniesToCrmService.execute({
      workspaceId,
      input: {
        projectId,
        companyIds: body.companyIds,
      },
    });
  }

  // People-tab rows to Person + Candidate, each keeping its own data source
  // (Naukri, LinkedIn, spreadsheet...). The Enroll button and the
  // save_people_to_crm tool both land here.
  @Post('save-people-to-crm')
  async savePeopleToCrm(
    @Body() body: Partial<SaveOutreachPeopleToCrmInput>,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;

    if (!projectId || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.saveOutreachPeopleToCrmService.execute({
      workspaceId,
      input: {
        projectId,
        rowIds: body.rowIds,
        outcomes: body.outcomes,
        enrollInOutreach: body.enrollInOutreach === true,
      },
    });
  }

  @Put('cache/people')
  async setEphemeralPeople(
    @Body()
    body: {
      projectId: string;
      people: OutreachEphemeralPerson[];
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    try {
      const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

      if (!apiToken) {
        throw new HttpException(
          'API token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      const projectId = body?.projectId;

      if (!projectId || projectId === 'project-id') {
        throw new HttpException(
          'projectId is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!Array.isArray(body?.people)) {
        throw new HttpException(
          'people must be an array',
          HttpStatus.BAD_REQUEST,
        );
      }

      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      await this.gtmPeopleCacheService.set(workspaceId, projectId, body.people);

      return {
        ok: true,
        projectId,
        count: body.people.length,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to set GTM people cache', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to set GTM people cache',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('search-people-for-company')
  async searchPeopleForCompany(
    @Body()
    body: {
      companyId?: string;
      projectId?: string;
      jobTitle?: string;
      limit?: number;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.searchPeopleForCompanyService.execute({
      workspaceId,
      input: {
        companyId: body.companyId ?? '',
        projectId: body.projectId,
        jobTitle: body.jobTitle,
        limit: body.limit,
      },
    });
  }

  @Post('fetch-linkedin-profile')
  async fetchLinkedinProfile(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinUrl?: string;
      linkedinProfileId?: string;
      candidateId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.fetchLinkedinProfileService.execute({
      workspaceId,
      input: body,
    });
  }

  @Post('qualify-prospect')
  async qualifyProspect(
    @Body()
    body: {
      workspaceMemberId?: string;
      candidateIds?: string[];
      personIds?: string[];
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    try {
      const { workspaceId, workspaceMemberId } =
        await this.resolveSenderProfileAuthContext(body, request);

      return await this.qualifyProspectService.execute({
        workspaceId,
        input: {
          workspaceMemberId,
          candidateIds: body.candidateIds,
          personIds: body.personIds,
        },
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Qualify prospect request failed', error);
      throw new HttpException(
        error instanceof Error ? error.message : 'Qualify prospect failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('ai-column/cancel')
  async cancelAiColumnRun(
    @Body()
    body: {
      projectId?: string;
      runId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;

    if (!isDefined(projectId) || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const run =
        await this.outreachAiColumnRunService.cancelActiveRunForProject({
          workspaceId,
          projectId,
          runId:
            typeof body.runId === 'string' && body.runId.length > 0
              ? body.runId
              : undefined,
        });

      if (!isDefined(run)) {
        return {
          success: true,
          status: 'idle',
          message: 'No active AI column',
        };
      }

      return {
        success: true,
        runId: run.runId,
        status: run.status,
        done: run.done,
        total: run.total,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Cancel AI column run failed', error);
      throw new HttpException(
        error instanceof Error ? error.message : 'Cancel AI column run failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('ai-column/remove')
  async removeAiColumns(
    @Body()
    body: {
      projectId?: string;
      tab?: OutreachTableTab;
      columnKeys?: string[];
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;
    const columnKeys = Array.isArray(body?.columnKeys) ? body.columnKeys : [];
    const tab: OutreachTableTab =
      body?.tab === 'companies' ? 'companies' : 'people';

    if (!isDefined(projectId) || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    if (columnKeys.length === 0) {
      throw new HttpException('columnKeys is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const removed = await this.outreachTabService.removeAiColumns({
        workspaceId,
        projectId,
        tab,
        columnKeys,
      });

      return { success: true, ...removed };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Remove AI column failed', error);
      throw new HttpException(
        error instanceof Error ? error.message : 'Remove AI column failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('tab/patch-other-fields')
  async patchTabOtherFields(
    @Body()
    body: {
      projectId?: string;
      tab?: OutreachTableTab;
      rowId?: string;
      values?: Record<string, unknown>;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;
    const rowId = body?.rowId;
    const tab: OutreachTableTab =
      body?.tab === 'companies' ? 'companies' : 'people';
    const values =
      typeof body?.values === 'object' && body.values !== null
        ? body.values
        : null;

    if (!isDefined(projectId) || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    if (!isDefined(rowId) || rowId.length === 0) {
      throw new HttpException('rowId is required', HttpStatus.BAD_REQUEST);
    }

    if (!isDefined(values)) {
      throw new HttpException('values is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const written = await this.outreachTabService.writeOtherFields({
        workspaceId,
        projectId,
        tab,
        valuesByRowId: new Map([[rowId, values]]),
      });

      return { success: true, ...written };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Patch tab otherFields failed', error);
      throw new HttpException(
        error instanceof Error ? error.message : 'Patch tab otherFields failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('generate-sample-linkedin-message')
  async generateSampleLinkedinMessage(
    @Body()
    body: {
      projectId?: string;
      candidateIds?: string[];
      personIds?: string[];
      include?: OutreachSampleMessageInclude;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const projectId = body?.projectId;

    if (!isDefined(projectId) || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const candidateIds = Array.isArray(body?.candidateIds)
      ? body.candidateIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      : [];
    const personIds = Array.isArray(body?.personIds)
      ? body.personIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      : [];

    if (candidateIds.length === 0 && personIds.length === 0) {
      throw new HttpException(
        'candidateIds or personIds is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const tab = await this.outreachTabService.getAll({
        workspaceId,
        projectId,
        tab: 'people',
      });
      const selectedIds = new Set([...candidateIds, ...personIds]);
      const rowIds = tab
        .filter((row) => selectedIds.has(row.id))
        .map((row) => row.id);

      if (rowIds.length === 0) {
        throw new HttpException(
          'None of the selected people are in this project list',
          HttpStatus.BAD_REQUEST,
        );
      }

      const run =
        await this.outreachAiColumnRunService.startSampleLinkedinMessageForSelection(
          {
            workspaceId,
            projectId,
            rowIds,
            include: body.include,
          },
        );

      return {
        success: true,
        runId: run.runId,
        total: run.total,
        status: run.status,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Generate sample LinkedIn message failed', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Generate sample LinkedIn message failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('visit-linkedin-profile')
  async visitLinkedinProfile(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinUrl?: string;
      linkedinProfileId?: string;
      candidateId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.visitLinkedinProfileService.execute({
      workspaceId,
      input: body,
    });
  }

  @Post('fetch-linkedin-messages')
  async fetchLinkedinMessages(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinUrl?: string;
      linkedinProfileId?: string;
      candidateId?: string;
      limit?: number;
      linkedinApi?: 'classic' | 'sales_navigator' | 'recruiter';
      forceRefresh?: boolean;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const workspaceMemberIdFromToken =
      await this.workspaceQueryService.getWorkspaceMemberIdFromToken(apiToken);

    return this.fetchLinkedinMessagesService.execute({
      workspaceId,
      input: {
        ...body,
        workspaceMemberId:
          body.workspaceMemberId ?? workspaceMemberIdFromToken ?? undefined,
      },
    });
  }

  @Post('inbound-window')
  async scheduleInboundWindow(
    @Body()
    body: { candidateId?: string; delayMinutes?: number },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!body.candidateId) {
      throw new HttpException(
        'candidateId is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    await this.gtmInboundReplyWindowService.schedule({
      workspaceId,
      candidateId: body.candidateId,
      delayMinutes: body.delayMinutes,
      apiToken,
    });

    return { ok: true, candidateId: body.candidateId };
  }

  @Post('detect-fake-profiles')
  async detectFakeProfiles(
    @Body()
    body: {
      profile?: unknown;
      snapshot?: unknown;
      profiles?: unknown;
      modelId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.outreachFakeProfileDetectorService.execute({
      workspaceId,
      input: body,
    });
  }

  @Post('filter-profiles')
  async filterProfiles(
    @Body()
    body: {
      profiles?: unknown;
      profile?: unknown;
      snapshot?: unknown;
      prompt?: string;
      modelId?: string;
      onlyOnePersonPerCompany?: boolean | string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return this.outreachFilterProfilesService.execute({
      workspaceId,
      input: body,
    });
  }

  @Post('workspace-profile/regenerate')
  async regenerateWorkspaceProfile(
    @Body()
    body: {
      userEmail?: string;
      workspaceDisplayName?: string;
      userFirstName?: string;
      userLastName?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      await this.gtmWorkspaceProfileProvisioningService.regenerateWorkspaceProfile(
        {
          workspaceId,
          userEmail: body?.userEmail,
          workspaceDisplayName: body?.workspaceDisplayName,
          userFirstName: body?.userFirstName,
          userLastName: body?.userLastName,
          force: true,
        },
      );

      return { ok: true };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to regenerate GTM workspace profile', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to regenerate GTM workspace profile',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('sender-profile/prompt')
  async getSenderProfileBuildPrompt(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinProfileText?: string;
      collateralText?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    const existing =
      await this.outreachSenderProfileService.getExistingSenderProfile({
        workspaceId,
        workspaceMemberId,
      });

    const linkedinProfileText =
      body.linkedinProfileText?.trim() || existing.linkedinProfileText;

    return {
      ...this.outreachSenderProfileService.getBuildPrompt({
        linkedinProfileText,
        collateralText: body.collateralText,
        existingObject: existing.outreachSenderProfile,
      }),
      existingSenderProfile: existing.outreachSenderProfile,
      linkedinUrl: existing.linkedinUrl,
      linkedinUnipileAccountId: existing.linkedinUnipileAccountId,
      linkedinProfileText,
    };
  }

  @Post('sender-profile/fetch-linkedin')
  async fetchSenderLinkedinProfile(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinUrl?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    try {
      return await this.outreachSenderProfileService.fetchAndSaveSenderLinkedinProfile(
        {
          workspaceId,
          workspaceMemberId,
          linkedinUrl: body.linkedinUrl,
        },
      );
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to fetch sender LinkedIn profile', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to fetch sender LinkedIn profile',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('sender-profile/linkedin-url')
  async updateSenderLinkedinUrl(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinUrl?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    try {
      return await this.outreachSenderProfileService.updateSenderLinkedinUrl({
        workspaceId,
        workspaceMemberId,
        linkedinUrl: body.linkedinUrl ?? '',
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to update sender LinkedIn URL', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to update sender LinkedIn URL',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('sender-profile/generate')
  async generateSenderProfile(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinProfileText?: string;
      collateralText?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    try {
      return await this.outreachSenderProfileService.enqueueGenerateSenderProfile(
        {
          workspaceId,
          workspaceMemberId,
          linkedinProfileText: body.linkedinProfileText,
          collateralText: body.collateralText,
        },
      );
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error(
        'Failed to enqueue outreach sender profile generate',
        error,
      );
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to enqueue outreach sender profile generate',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('sender-profile/generate/:draftJobId')
  async getGenerateSenderProfileJob(
    @Param('draftJobId') draftJobId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext({}, request);

    try {
      const job =
        await this.outreachSenderProfileService.getGenerateSenderProfileJob({
          draftJobId,
          workspaceId,
          workspaceMemberId,
        });

      return {
        status: job.status,
        draft: job.draft,
        linkedinProfileText: job.linkedinProfileText,
        existingSenderProfile: job.existingSenderProfile ?? null,
        error: job.error,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      const message =
        error instanceof Error
          ? error.message
          : 'Failed to load outreach sender profile generate job';

      if (message === 'Draft job not found or expired') {
        throw new HttpException(message, HttpStatus.NOT_FOUND);
      }

      this.logger.error('Failed to load outreach sender profile draft', error);
      throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('sender-profile/extract-collateral')
  async extractSenderProfileCollateral(
    @Body()
    body: {
      fileName?: string;
      fileBase64?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    // Auth check — token must resolve to a workspace.
    await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!body?.fileName?.trim() || !body?.fileBase64?.trim()) {
      throw new HttpException(
        'fileName and fileBase64 are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const fileBuffer = Buffer.from(body.fileBase64, 'base64');
      const collateralText = await extractOutreachSenderCollateralText({
        fileName: body.fileName,
        fileBuffer,
      });

      return { collateralText, fileName: body.fileName };
    } catch (error) {
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to extract collateral text',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post('sender-profile/collateral-files')
  async appendSenderProfileCollateralFile(
    @Body()
    body: {
      workspaceMemberId?: string;
      fileId?: string;
      fileName?: string;
      mimeType?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.fileId?.trim() || !body?.fileName?.trim()) {
      throw new HttpException(
        'fileId and fileName are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    return this.outreachSenderProfileService.appendCollateralFile({
      workspaceId,
      workspaceMemberId,
      fileId: body.fileId.trim(),
      fileName: body.fileName.trim(),
      mimeType: body.mimeType?.trim(),
    });
  }

  @Post('sender-profile/collateral-files/remove')
  async removeSenderProfileCollateralFile(
    @Body()
    body: {
      workspaceMemberId?: string;
      fileId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.fileId?.trim()) {
      throw new HttpException('fileId is required', HttpStatus.BAD_REQUEST);
    }

    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    return this.outreachSenderProfileService.removeCollateralFile({
      workspaceId,
      workspaceMemberId,
      fileId: body.fileId.trim(),
    });
  }

  @Post('sender-profile')
  async saveSenderProfile(
    @Body()
    body: {
      workspaceMemberId?: string;
      linkedinProfileText?: string;
      collateralText?: string;
      senderProfile?: OutreachSenderProfile;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.senderProfile) {
      throw new HttpException(
        'senderProfile is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext(body, request);

    return this.outreachSenderProfileService.buildAndSaveSenderProfile({
      workspaceId,
      workspaceMemberId,
      linkedinProfileText: body.linkedinProfileText ?? '',
      collateralText: body.collateralText,
      senderProfile: body.senderProfile,
    });
  }

  // Standard (manual) draft messages for the signed-in member. Empty fields come
  // back as the seeded defaults so Setup always has text to edit.
  @Get('draft-templates')
  async getDraftTemplates(
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext({}, request);

    return this.outreachDraftTemplateService.getDraftSettings({
      workspaceId,
      workspaceMemberId,
    });
  }

  @Put('draft-templates')
  async saveDraftTemplates(
    @Body()
    body: {
      templates?: Record<string, string>;
      attachments?: OutreachDraftAttachments;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const { workspaceId, workspaceMemberId } =
      await this.resolveSenderProfileAuthContext({}, request);

    await this.outreachDraftTemplateService.saveDraftSettings({
      workspaceId,
      workspaceMemberId,
      templates: body?.templates,
      attachments: body?.attachments,
    });

    return this.outreachDraftTemplateService.getDraftSettings({
      workspaceId,
      workspaceMemberId,
    });
  }

  @Post('projects/:projectId/pause')
  async pauseProjectOutreach(
    @Param('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.setProjectOutreachStatus({
      projectId,
      request,
      action: 'pause',
    });
  }

  @Post('projects/:projectId/resume')
  async resumeProjectOutreach(
    @Param('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.setProjectOutreachStatus({
      projectId,
      request,
      action: 'resume',
    });
  }

  @Post('candidates/start-outreach')
  async startCandidateOutreach(
    @Body()
    body: {
      candidateIds?: string[];
      personIds?: string[];
      projectId?: string;
    },
    @Req()
    request: { headers?: { authorization?: string; origin?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const candidateIds = Array.isArray(body?.candidateIds)
      ? body.candidateIds.filter((id): id is string => typeof id === 'string')
      : [];
    const personIds = Array.isArray(body?.personIds)
      ? body.personIds.filter((id): id is string => typeof id === 'string')
      : [];

    if (candidateIds.length === 0 && personIds.length === 0) {
      throw new HttpException(
        'candidateIds or personIds is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      // Selections that are still People-tab search hits rather than enrolled
      // Candidates are enrolled here first, so one Start click is enough.
      const result =
        await this.outreachProjectOutreachControlService.startCandidates({
          workspaceId,
          candidateIds,
          personIds,
          projectId: body?.projectId,
          apiToken,
          origin: request.headers?.origin,
        });

      const skippedDoNotContactMessage =
        result.skippedDoNotContact > 0
          ? ` ${result.skippedDoNotContact} were skipped because they are marked do not contact.`
          : '';
      const skippedRepliedMessage =
        result.skippedReplied > 0
          ? ` ${result.skippedReplied} were skipped because they already replied.`
          : '';

      // Enrollment is queued and slower than this request: the Candidates are
      // created shortly after, but nothing starts them automatically.
      if (
        result.startedCandidates === 0 &&
        result.enrollingPersonIds.length > 0
      ) {
        return {
          success: true,
          ok: true,
          ...result,
          message: `Enrolling ${result.enrollingPersonIds.length} selected prospect(s). Run Start Outreach again in a moment to start them.${skippedDoNotContactMessage}${skippedRepliedMessage}`,
        };
      }

      if (result.startedCandidates === 0) {
        const hasUnenrolledPeople = result.unenrolledPersonIds.length > 0;

        // Everyone selected answered earlier: that is a correct outcome, not a
        // missing-candidate error, so say so instead of "no matching candidates".
        if (!hasUnenrolledPeople && result.skippedReplied > 0) {
          throw new HttpException(
            `These prospects already replied, so outreach was not restarted.${skippedRepliedMessage}`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        throw new HttpException(
          hasUnenrolledPeople
            ? `None of the ${personIds.length} selected people could be matched to a prospect in ${
                body?.projectId ? 'this project' : 'a project'
              }, so outreach cannot start.${skippedDoNotContactMessage}`
            : 'No matching candidates found to start outreach',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      return {
        success: true,
        ok: true,
        ...result,
        ...(result.enrollingPersonIds.length > 0 ||
        result.skippedDoNotContact > 0 ||
        result.skippedReplied > 0
          ? {
              message: `Started outreach for ${result.startedCandidates} prospect(s).${
                result.enrollingPersonIds.length > 0
                  ? ` Enrolling ${result.enrollingPersonIds.length} more; run Start Outreach again to start those.`
                  : ''
              }${skippedDoNotContactMessage}${skippedRepliedMessage}`,
            }
          : {}),
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to start candidate outreach', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to start candidate outreach',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('candidates/stop-outreach')
  async stopCandidateOutreachBySelection(
    @Body()
    body: {
      candidateIds?: string[];
      personIds?: string[];
      projectId?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const candidateIds = Array.isArray(body?.candidateIds)
      ? body.candidateIds.filter((id): id is string => typeof id === 'string')
      : [];
    const personIds = Array.isArray(body?.personIds)
      ? body.personIds.filter((id): id is string => typeof id === 'string')
      : [];

    if (candidateIds.length === 0 && personIds.length === 0) {
      throw new HttpException(
        'candidateIds or personIds is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const result =
        await this.outreachProjectOutreachControlService.stopCandidates({
          workspaceId,
          projectId: body?.projectId,
          candidateIds,
          personIds,
        });

      // Selected People-tab rows that were never enrolled have no outreach to
      // stop; say so instead of reporting a silent success of 0.
      if (result.stoppedCandidates === 0) {
        throw new HttpException(
          'None of the selected people are enrolled in outreach, so there is nothing to stop.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      return { success: true, ok: true, ...result };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to stop candidate outreach', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to stop candidate outreach',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Copies people from another project (another "round") into this one as fresh
  // Candidates at QUEUED. Nothing is sent: the operator starts the round later.
  @Post('projects/:projectId/candidates/copy')
  async copyCandidates(
    @Param('projectId') projectId: string,
    @Body()
    body: {
      sourceProjectId?: string;
      candidateIds?: string[];
      personIds?: string[];
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!isNonEmptyString(projectId) || projectId === 'project-id') {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const sourceProjectId = body?.sourceProjectId?.trim() ?? '';

    if (!isNonEmptyString(sourceProjectId)) {
      throw new HttpException(
        'sourceProjectId is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (sourceProjectId === projectId) {
      throw new HttpException(
        'Select a different project to copy people from',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      return await this.outreachCopyCandidatesService.execute({
        workspaceId,
        sourceProjectId,
        targetProjectId: projectId,
        candidateIds: body?.candidateIds,
        personIds: body?.personIds,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to copy candidates', error);
      throw new HttpException(
        error instanceof Error ? error.message : 'Failed to copy candidates',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('projects/:projectId/candidates/stop')
  async stopCandidateOutreach(
    @Param('projectId') projectId: string,
    @Body() body: { candidateIds?: string[] },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!projectId) {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    const candidateIds = Array.isArray(body?.candidateIds)
      ? body.candidateIds.filter((id): id is string => typeof id === 'string')
      : [];

    if (candidateIds.length === 0) {
      throw new HttpException(
        'candidateIds is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const result =
        await this.outreachProjectOutreachControlService.stopCandidates({
          workspaceId,
          projectId,
          candidateIds,
        });

      return { ok: true, ...result };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to stop GTM candidate outreach', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Failed to stop candidate outreach',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private async setProjectOutreachStatus({
    projectId,
    request,
    action,
  }: {
    projectId: string;
    request: { headers?: { authorization?: string } };
    action: 'pause' | 'resume';
  }) {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!projectId) {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      if (action === 'pause') {
        const result =
          await this.outreachProjectOutreachControlService.pauseProject({
            workspaceId,
            projectId,
          });

        return { ok: true, outreachStatus: 'PAUSED', ...result };
      }

      const result =
        await this.outreachProjectOutreachControlService.resumeProject({
          workspaceId,
          projectId,
        });

      return { ok: true, outreachStatus: 'LIVE', ...result };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error(`Failed to ${action} GTM project outreach`, error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : `Failed to ${action} GTM project outreach`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('projects/:projectId/journey-summary')
  async getProjectJourneySummary(
    @Param('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.getProjectSummary({
        workspaceId,
        projectId,
      }),
    );
  }

  @Get('projects/:projectId/candidates/:candidateId/journey')
  async getCandidateJourney(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth(
      { projectId, request },
      async (workspaceId) => {
        const journey = await this.outreachCandidateJourneyService.getJourney({
          workspaceId,
          projectId,
          candidateId,
        });

        if (!journey) {
          throw new HttpException('Candidate not found', HttpStatus.NOT_FOUND);
        }

        return journey;
      },
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/pause')
  async pauseCandidateJourney(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.pauseCandidate({
        workspaceId,
        projectId,
        candidateId,
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/resume')
  async resumeCandidateJourney(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.resumeCandidate({
        workspaceId,
        projectId,
        candidateId,
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/snooze')
  async snoozeCandidateJourney(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Body() body: { resumeAt?: string },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.resumeAt) {
      throw new HttpException('resumeAt is required', HttpStatus.BAD_REQUEST);
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.snoozeCandidate({
        workspaceId,
        projectId,
        candidateId,
        resumeAt: body.resumeAt,
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/skip-step')
  async skipCandidateDelayStep(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Body() body: { workflowRunId?: string; stepId?: string },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.workflowRunId || !body?.stepId) {
      throw new HttpException(
        'workflowRunId and stepId are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.skipDelayStep({
        workspaceId,
        projectId,
        candidateId,
        workflowRunId: body.workflowRunId,
        stepId: body.stepId,
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/operator-controls')
  async updateCandidateOperatorControls(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Body()
    body: {
      outreachConversationStage?: string;
      resumeAt?: string | null;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (
      isDefined(body?.outreachConversationStage) &&
      !isOutreachConversationStage(body.outreachConversationStage)
    ) {
      throw new HttpException(
        'Invalid outreach conversation stage',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !isDefined(body?.outreachConversationStage) &&
      body?.resumeAt === undefined
    ) {
      throw new HttpException(
        'outreachConversationStage or resumeAt is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.updateOperatorControls({
        workspaceId,
        projectId,
        candidateId,
        outreachConversationStage: body.outreachConversationStage,
        resumeAt: body.resumeAt,
      }),
    );
  }

  @Get('decisions')
  async listDecisions(
    @Query('status') status: string | undefined,
    @Query('candidateId') candidateId: string | undefined,
    @Query('mine') mine: string | undefined,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (isDefined(status) && status !== 'OPEN') {
      throw new HttpException(
        'Only status=OPEN is supported',
        HttpStatus.BAD_REQUEST,
      );
    }

    const ownerMemberId =
      mine === 'true' ? await this.readActingMemberId(request) : null;

    return this.withWorkspaceAuth(request, (workspaceId) =>
      this.outreachDecisionService.listOpen({
        workspaceId,
        candidateId,
        ownerMemberId,
      }),
    );
  }

  @Post('decisions/:decisionId/resolve')
  async resolveDecision(
    @Param('decisionId') decisionId: string,
    @Body()
    body: {
      resolution?: 'APPROVED' | 'EDITED' | 'REJECTED';
      editedBody?: string;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const resolution = body?.resolution;

    if (
      resolution !== 'APPROVED' &&
      resolution !== 'EDITED' &&
      resolution !== 'REJECTED'
    ) {
      throw new HttpException(
        'resolution must be APPROVED, EDITED, or REJECTED',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withWorkspaceAuth(request, (workspaceId) =>
      this.outreachCandidateJourneyService.resolveDecision({
        workspaceId,
        decisionId,
        resolution,
        editedBody: body.editedBody,
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/approve-form')
  async approveCandidateFormStep(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Body()
    body: {
      workflowRunId?: string;
      stepId?: string;
      response?: object;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.workflowRunId || !body?.stepId || !body?.response) {
      throw new HttpException(
        'workflowRunId, stepId, and response are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachCandidateJourneyService.approveFormStep({
        workspaceId,
        projectId,
        candidateId,
        workflowRunId: body.workflowRunId,
        stepId: body.stepId,
        response: body.response,
      }),
    );
  }

  private async withWorkspaceAuth<T>(
    request: { headers?: { authorization?: string } },
    handler: (workspaceId: string) => Promise<T>,
  ): Promise<T> {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      return await handler(workspaceId);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Outreach decision request failed', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Outreach decision request failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private async withOutreachAuth<T>(
    {
      projectId,
      request,
    }: {
      projectId: string;
      request: { headers?: { authorization?: string } };
    },
    handler: (workspaceId: string) => Promise<T>,
  ): Promise<T> {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    if (!projectId) {
      throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      return await handler(workspaceId);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Outreach journey request failed', error);
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Outreach journey request failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('projects/:projectId/assignment/members')
  async getAssignmentMembers(
    @Param('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.getMemberLoad({
        workspaceId,
        projectId,
      }),
    );
  }

  @Get('projects/:projectId/assignment/owners')
  async getAssignmentOwners(
    @Param('projectId') projectId: string,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth(
      { projectId, request },
      async (workspaceId) => ({
        owners: await this.outreachMemberAssignmentService.listOwners({
          workspaceId,
          projectId,
        }),
      }),
    );
  }

  @Post('projects/:projectId/assignment/config')
  async saveAssignmentConfig(
    @Param('projectId') projectId: string,
    @Body() body: Partial<OutreachMemberAssignmentConfig>,
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.saveProjectAssignmentConfig({
        workspaceId,
        projectId,
        patch: {
          policy: body?.policy,
          participantMemberIds: body?.participantMemberIds,
          weights: body?.weights,
          warmMode: body?.warmMode,
          referralInheritsOwner: body?.referralInheritsOwner,
        },
      }),
    );
  }

  @Post('projects/:projectId/assignment/assign')
  async assignCandidatesToMember(
    @Param('projectId') projectId: string,
    @Body()
    body: { candidateIds?: string[]; memberId?: string; force?: boolean },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const candidateIds = this.readStringArray(body?.candidateIds);

    if (candidateIds.length === 0 || !body?.memberId) {
      throw new HttpException(
        'candidateIds and memberId are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.assign({
        workspaceId,
        candidateIds,
        memberId: body.memberId as string,
        assignedById: await this.readActingMemberId(request),
        force: body.force === true,
      }),
    );
  }

  @Post('projects/:projectId/assignment/split')
  async splitCandidatesAcrossMembers(
    @Param('projectId') projectId: string,
    @Body()
    body: {
      candidateIds?: string[];
      memberIds?: string[];
      mode?: OutreachSplitMode;
      force?: boolean;
    },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    const candidateIds = this.readStringArray(body?.candidateIds);

    if (candidateIds.length === 0) {
      throw new HttpException(
        'candidateIds is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.split({
        workspaceId,
        projectId,
        candidateIds,
        memberIds: this.readStringArray(body?.memberIds),
        mode: body?.mode === 'round_robin' ? 'round_robin' : 'balanced',
        assignedById: await this.readActingMemberId(request),
        force: body?.force === true,
      }),
    );
  }

  @Post('projects/:projectId/assignment/confirm-suggestions')
  async confirmAssignmentSuggestions(
    @Param('projectId') projectId: string,
    @Body() body: { candidateIds?: string[] },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.confirmSuggestions({
        workspaceId,
        candidateIds: this.readStringArray(body?.candidateIds),
        assignedById: await this.readActingMemberId(request),
      }),
    );
  }

  @Post('projects/:projectId/candidates/:candidateId/reassign')
  async reassignCandidate(
    @Param('projectId') projectId: string,
    @Param('candidateId') candidateId: string,
    @Body() body: { memberId?: string; force?: boolean },
    @Req() request: { headers?: { authorization?: string } },
  ) {
    if (!body?.memberId) {
      throw new HttpException('memberId is required', HttpStatus.BAD_REQUEST);
    }

    return this.withOutreachAuth({ projectId, request }, async (workspaceId) =>
      this.outreachMemberAssignmentService.reassign({
        workspaceId,
        candidateId,
        memberId: body.memberId as string,
        assignedById: await this.readActingMemberId(request),
        force: body.force === true,
      }),
    );
  }

  private readStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter(
          (entry): entry is string =>
            typeof entry === 'string' && entry.length > 0,
        )
      : [];
  }

  private async readActingMemberId(request: {
    headers?: { authorization?: string };
  }): Promise<string | null> {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      return null;
    }

    try {
      return (
        (await this.workspaceQueryService.getWorkspaceMemberIdFromToken(
          apiToken,
        )) ?? null
      );
    } catch {
      return null;
    }
  }

  private async resolveSenderProfileAuthContext(
    body: { workspaceMemberId?: string },
    request: { headers?: { authorization?: string } },
  ): Promise<{ workspaceId: string; workspaceMemberId: string }> {
    const apiToken = request.headers?.authorization?.replace?.('Bearer ', '');

    if (!apiToken) {
      throw new HttpException('API token is required', HttpStatus.UNAUTHORIZED);
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const workspaceMemberId =
      body.workspaceMemberId ??
      (await this.workspaceQueryService.getWorkspaceMemberIdFromToken(
        apiToken,
      ));

    if (!workspaceMemberId) {
      throw new HttpException(
        'workspaceMemberId is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return { workspaceId, workspaceMemberId };
  }
}
