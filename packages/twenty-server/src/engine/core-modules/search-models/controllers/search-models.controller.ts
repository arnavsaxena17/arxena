import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';

import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';

import { EvaluateShortlistDto } from '../dto/evaluate-shortlist.dto';
import { SearchModelsService } from '../services/search-models.service';
import {
  CandidateShortlistWorkflowResult,
  StrategyRubricWorkflowResult,
} from '../types/search-models.types';

// The caller's workspace pays for these model calls, so a login is required
@Controller('search-models')
@UseGuards(JwtAuthGuard)
export class SearchModelsController {
  private readonly logger = new Logger(SearchModelsController.name);

  constructor(private readonly searchModelsService: SearchModelsService) {}

  @Post('shortlist')
  async evaluateShortlist(
    @Body() body: EvaluateShortlistDto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<CandidateShortlistWorkflowResult> {
    try {
      return await this.searchModelsService.evaluateCandidateShortlist(
        body,
        workspace.id,
      );
    } catch (error) {
      this.logger.error(
        'Failed to evaluate shortlist request',
        error.stack || error,
      );
      throw new HttpException(
        error.message || 'Failed to evaluate shortlist request',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('strategy-rubrics')
  async evaluateStrategyRubrics(
    @Body() body: EvaluateShortlistDto,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<StrategyRubricWorkflowResult> {
    try {
      console.log('Evaluating strategy rubrics', JSON.stringify(body, null, 2));
      return await this.searchModelsService.evaluateStrategyRubrics(
        body,
        workspace.id,
      );
    } catch (error) {
      this.logger.error(
        'Failed to evaluate strategy rubric request',
        error.stack || error,
      );
      throw new HttpException(
        error.message || 'Failed to evaluate strategy rubric request',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
