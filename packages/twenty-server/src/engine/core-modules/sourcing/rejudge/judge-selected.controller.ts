import {
  BadRequestException,
  Body,
  Controller,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';

import { parseSourcingMandate } from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { RejudgePeopleService } from 'src/engine/core-modules/sourcing/rejudge/rejudge-people.service';
import { type FlatWorkspace } from 'src/engine/core-modules/workspace/types/flat-workspace.type';
import { AuthUser } from 'src/engine/decorators/auth/auth-user.decorator';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { AuthWorkspaceMemberId } from 'src/engine/decorators/auth/auth-workspace-member-id.decorator';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

// One judge run takes at most this many rows; it runs in the background as a
// mode of the AI column run, chunk by chunk
const MAX_ROWS_PER_SELECTION = 1000;

type SelectionBody = {
  projectId?: string;
  rowIds?: unknown;
  threadId?: string;
  // false skips the decision-model screen
  screen?: boolean;
  savePassesToCrm?: boolean;
};

const rowIdsOf = (value: unknown, max: number): string[] => {
  const ids = Array.isArray(value)
    ? value.filter(
        (id): id is string => typeof id === 'string' && id.trim() !== '',
      )
    : [];

  if (ids.length === 0) {
    throw new BadRequestException('Select at least one row');
  }

  if (ids.length > max) {
    throw new BadRequestException(`At most ${max} rows per request`);
  }

  return [...new Set(ids)];
};

const projectIdOf = (body: { projectId?: string } | undefined): string => {
  const projectId = body?.projectId?.trim();

  if (!isDefined(projectId) || projectId === '') {
    throw new BadRequestException('projectId is required');
  }

  return projectId;
};

// "Judge selected" on the People tab: shows what the judge would send for
// the chosen rows, judges them again under the project's mandate, and saves
// changes to the mandate's criteria or scoring
@Controller('sourcing/judge')
export class JudgeSelectedController {
  constructor(
    private readonly rejudgePeopleService: RejudgePeopleService,
    private readonly projectSourcingMandateService: ProjectSourcingMandateService,
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
  ) {}

  @Post('preview')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async preview(
    @AuthWorkspace() workspace: FlatWorkspace,
    @Body() body: SelectionBody,
  ) {
    const preview = await this.rejudgePeopleService.preview({
      workspaceId: workspace.id,
      projectId: projectIdOf(body),
      rowIds: rowIdsOf(body?.rowIds, MAX_ROWS_PER_SELECTION),
      ...(isDefined(body?.threadId) && { threadId: body.threadId }),
      ...(typeof body?.screen === 'boolean' && { screen: body.screen }),
    });

    if (!isDefined(preview)) {
      throw new NotFoundException(
        'This project has no requirement to judge against: record a brief first',
      );
    }

    return { success: true, preview };
  }

  // Starts judging in the background; progress shows on the People tab's
  // AI column bar, with Stop
  @Post('start')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async start(
    @AuthWorkspace() workspace: FlatWorkspace,
    @AuthWorkspaceMemberId() workspaceMemberId: string | undefined,
    @AuthUser({ allowUndefined: true }) user: { id: string } | undefined,
    @Body() body: SelectionBody,
  ) {
    const rowIds = rowIdsOf(body?.rowIds, MAX_ROWS_PER_SELECTION);

    try {
      const run = await this.outreachAiColumnRunService.startJudgeForSelection({
        workspaceId: workspace.id,
        projectId: projectIdOf(body),
        rowIds,
        ...(typeof body?.screen === 'boolean' && { screen: body.screen }),
        savePassesToCrm: body?.savePassesToCrm !== false,
        ...(isDefined(body?.threadId) && { threadId: body.threadId }),
        ...(isDefined(workspaceMemberId) && { workspaceMemberId }),
        ...(isDefined(user?.id) && { userId: user.id }),
      });

      return { success: true, runId: run.runId, total: run.total };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      throw new BadRequestException(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  // Re-ranks the judged rows from their stored grades and structured fields,
  // with no model call
  @Post('rescore')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async rescore(
    @AuthWorkspace() workspace: FlatWorkspace,
    @Body() body: { projectId?: string; threadId?: string },
  ) {
    const result = await this.rejudgePeopleService.rescore(
      workspace.id,
      projectIdOf(body),
      body?.threadId,
    );

    if (!isDefined(result)) {
      throw new NotFoundException('This project has no requirement yet');
    }

    return { success: true, ...result };
  }

  // Saves an edited mandate (criteria, ranges, scoring) to the project. A
  // change to the must-haves makes the other verdicts on the tab outdated; a
  // change to ranges or weights only needs a rescore.
  @Post('mandate')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async saveMandate(
    @AuthWorkspace() workspace: FlatWorkspace,
    @Body()
    body: { projectId?: string; mandate?: unknown; changeReason?: string },
  ) {
    const projectId = projectIdOf(body);
    const current = await this.projectSourcingMandateService.read(
      workspace.id,
      projectId,
    );
    const mandate = parseSourcingMandate({
      ...(typeof body?.mandate === 'object' && body.mandate !== null
        ? body.mandate
        : {}),
      version: (current?.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      ...(isDefined(body?.changeReason) && {
        changeReason: body.changeReason,
      }),
    });

    if (!isDefined(mandate)) {
      throw new BadRequestException(
        'A mandate needs who is wanted or at least one must-have',
      );
    }

    await this.projectSourcingMandateService.save({
      workspaceId: workspace.id,
      projectId,
      mandate,
    });

    return { success: true, mandate };
  }
}
