import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import { StartSourcingRunDto } from 'src/engine/core-modules/sourcing/dto/start-sourcing-run.dto';
import { SourcingEvalService } from 'src/engine/core-modules/sourcing/sourcing-eval.service';
import { SourcingRunStore } from 'src/engine/core-modules/sourcing/sourcing-run.store';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

const DEFAULT_SOURCE = 'linkedin';

// Starts an eval run of the sourcing agent on a real project and reads its
// trace. Runs spend on paid sources, so the endpoints need a signed-in caller.
@Controller('sourcing')
export class SourcingController {
  private readonly logger = new Logger(SourcingController.name);

  constructor(
    private readonly sourcingEvalService: SourcingEvalService,
    private readonly store: SourcingRunStore,
  ) {}

  @Post('runs')
  @UseGuards(WorkspaceAuthGuard, NoPermissionGuard)
  async start(@Body() body: StartSourcingRunDto) {
    if (!body?.peopleQuery) {
      throw new BadRequestException(
        'peopleQuery is required: the requirement to search for.',
      );
    }

    if (!body.workspaceId || !body.projectId) {
      throw new BadRequestException(
        'workspaceId and projectId are required: the run writes to that project.',
      );
    }

    const targetResults = Number(body.targetResults ?? 100);

    if (!Number.isFinite(targetResults) || targetResults < 1) {
      throw new BadRequestException('targetResults must be a positive number.');
    }

    const runId = randomUUID();
    const targetSource = body.source ?? DEFAULT_SOURCE;

    this.logger.log(
      `Sourcing eval run ${runId}: ${targetResults} results, starting with ${targetSource}`,
    );

    const { state, collected } = await this.sourcingEvalService.startRun({
      runId,
      peopleQuery: body.peopleQuery,
      targetSource,
      targetResults,
      workspaceId: body.workspaceId,
      projectId: body.projectId,
    });

    return {
      runId,
      source: targetSource,
      targetResults,
      collected,
      toolCallCount: state.toolCallCount,
    };
  }

  @Get('runs/:runId/trace')
  @UseGuards(WorkspaceAuthGuard, NoPermissionGuard)
  async trace(@Param('runId') runId: string) {
    return this.store.readTrace(runId);
  }
}
