import {
  Controller,
  Get,
  Headers,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { Request } from 'express';

import { OrgChartClientIpService } from 'src/engine/core-modules/org-chart/services/org-chart-client-ip.service';
import { VisitorCompanyResolutionService } from 'src/engine/core-modules/geo/visitor-company-resolution.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

// GDPR: the caller is responsible for consent before firing this for EU traffic.
@Controller('visitor-company-resolution')
@UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
export class VisitorCompanyResolutionController {
  constructor(
    private readonly visitorCompanyResolutionService: VisitorCompanyResolutionService,
  ) {}

  @Get()
  async resolve(
    @Req() req: Request,
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Query('path') path?: string,
    @Headers('x-forwarded-for') xff?: string,
  ) {
    const ip =
      OrgChartClientIpService.extractClientIpFromRequest(req) ??
      (xff ? xff.split(',')[0].trim() : null) ??
      (req.ip as string | undefined) ??
      null;

    if (!ip) {
      return { error: 'could not determine client ip' };
    }

    const result = await this.visitorCompanyResolutionService.resolveAndRecord(
      ip,
      { path, workspaceId: workspace.id },
    );

    return result;
  }
}
