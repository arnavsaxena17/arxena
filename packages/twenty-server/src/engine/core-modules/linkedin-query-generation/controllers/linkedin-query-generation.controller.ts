import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import {
  GenerateQuerySetBatchDto,
  GenerateQuerySetDto,
  RunAgent1Dto,
  RunAgent2Dto,
  RunAgent3Dto,
  RunAgent5Dto,
  ValidateQuerySetDto,
} from 'src/engine/core-modules/linkedin-query-generation/dto/linkedin-query-generation.dto';
import { LinkedinQueryGenerationService } from 'src/engine/core-modules/linkedin-query-generation/services/linkedin-query-generation.service';
import {
  FactoredQuery,
  MasterLists,
  OrchestratorResult,
  ParsedRequirement,
} from 'src/engine/core-modules/linkedin-query-generation/types/linkedin-query-generation.types';

// The caller's workspace pays for these model calls, so a login is required
@Controller('linkedin-query-generation')
@UseGuards(JwtAuthGuard)
export class LinkedinQueryGenerationController {
  private readonly logger = new Logger(LinkedinQueryGenerationController.name);

  constructor(
    private readonly linkedinQueryGenerationService: LinkedinQueryGenerationService,
  ) {}

  @Post('agent1/parse')
  async runAgent1(
    @Body() body: RunAgent1Dto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<ParsedRequirement> {
    try {
      return await this.linkedinQueryGenerationService.runAgent1(
        body.rawRequirement,
        {
          workspaceId: workspace.id,
          queryIpLocation: body.queryIpLocation,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error('Agent 1 parsing failed', error.stack || error);
      throw new HttpException(
        error.message || 'Agent 1 parsing failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('agent2/master-lists')
  async runAgent2(
    @Body() body: RunAgent2Dto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<MasterLists> {
    try {
      return await this.linkedinQueryGenerationService.runAgent2(
        body.parsedRequirement,
        {
          workspaceId: workspace.id,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error('Agent 2 generation failed', error.stack || error);
      throw new HttpException(
        error.message || 'Agent 2 generation failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('agent3/primary-query')
  async runAgent3(
    @Body() body: RunAgent3Dto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ) {
    try {
      return await this.linkedinQueryGenerationService.runAgent3(
        body.parsedRequirement,
        body.masterLists,
        {
          workspaceId: workspace.id,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error('Agent 3 primary query failed', error.stack || error);
      throw new HttpException(
        error.message || 'Agent 3 primary query failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('agent4/factoring')
  async runAgent4(
    @Body() body: RunAgent5Dto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<FactoredQuery> {
    try {
      return await this.linkedinQueryGenerationService.runAgent4(
        body.parsedRequirement,
        body.primaryQuery,
        {
          workspaceId: workspace.id,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error('Agent 4 factoring failed', error.stack || error);
      throw new HttpException(
        error.message || 'Agent 4 factoring failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('generate')
  async generate(
    @Body() body: GenerateQuerySetDto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<OrchestratorResult> {
    try {
      return await this.linkedinQueryGenerationService.generateSearchQuerySet(
        body.rawRequirement,
        {
          workspaceId: workspace.id,
          verbose: body.verbose,
          queryIpLocation: body.queryIpLocation,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error('Query set generation failed', error.stack || error);
      throw new HttpException(
        error.message || 'Query set generation failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('generate/batch')
  async generateBatch(
    @Body() body: GenerateQuerySetBatchDto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<OrchestratorResult[]> {
    try {
      return await this.linkedinQueryGenerationService.generateSearchQuerySetBatch(
        body.requirements,
        {
          workspaceId: workspace.id,
          verbose: body.verbose,
          parallel: body.parallel,
          queryIpLocation: body.queryIpLocation,
          model: body.model,
          temperature: body.temperature,
        },
      );
    } catch (error) {
      this.logger.error(
        'Batch query set generation failed',
        error.stack || error,
      );
      throw new HttpException(
        error.message || 'Batch query set generation failed',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Programmatic check for hand-built/edited query sets. Agent path uses
  // generate, which already enforces limits and returns validation.
  @Post('validate')
  validate(@Body() body: ValidateQuerySetDto) {
    return this.linkedinQueryGenerationService.validateQuerySet(body.querySet);
  }
}
