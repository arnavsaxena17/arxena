import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import {
  type ProjectTransferData,
  ProjectTransferService,
} from 'src/engine/core-modules/recruiter-agent/services/project-transfer.service';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthUserWorkspaceId } from 'src/engine/decorators/auth/auth-user-workspace-id.decorator';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

// Production nginx only forwards known prefixes, outreach-command among them
@Controller('outreach-command/project-transfer')
// The Ask AI thread belongs to a user, so an API key is refused
@UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
export class ProjectTransferController {
  constructor(
    private readonly projectTransferService: ProjectTransferService,
  ) {}

  @Get(':projectId')
  async read(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @AuthUserWorkspaceId() userWorkspaceId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<ProjectTransferData> {
    return this.projectTransferService.read({
      workspaceId,
      userWorkspaceId,
      projectId,
    });
  }

  @Post(':projectId')
  async write(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @AuthUserWorkspaceId() userWorkspaceId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() data: ProjectTransferData,
  ): Promise<{ ok: true }> {
    await this.projectTransferService.write(
      {
        workspaceId,
        userWorkspaceId,
        projectId,
      },
      data,
    );

    return { ok: true };
  }
}
