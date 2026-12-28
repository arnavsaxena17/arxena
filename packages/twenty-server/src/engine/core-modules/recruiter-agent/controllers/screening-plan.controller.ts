import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { type Request } from 'express';
import { parseScreeningPlan, type ScreeningPlan } from 'twenty-shared/arx';

import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

// The question list as the recruiter edits it in the JD window
@Controller('candidate-sourcing/screening-plan')
export class ScreeningPlanController {
  constructor(
    private readonly screeningPlanService: ScreeningPlanService,
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {}

  @Post('save')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async save(
    @Req() request: Request,
    @Body() body: { projectId?: string; plan?: unknown },
  ): Promise<{ plan: ScreeningPlan }> {
    const plan = parseScreeningPlan(body.plan);

    if (!body.projectId || !plan) {
      throw new BadRequestException(
        'projectId and a plan with at least one question are required',
      );
    }

    const apiToken = (request.headers.authorization ?? '').split(' ')[1] ?? '';
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    return {
      plan: await this.screeningPlanService.saveRecruiterPlan({
        workspaceId,
        projectId: body.projectId,
        plan,
      }),
    };
  }
}
