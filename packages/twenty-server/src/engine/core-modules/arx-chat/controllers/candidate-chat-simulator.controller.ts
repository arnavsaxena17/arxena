import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { type Request } from 'express';

import { CandidateChatSimulatorService } from 'src/engine/core-modules/arx-chat/services/candidate-chat-simulator.service';
import { describeChatSimulation } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

type SimulateCandidateReplyBody = {
  candidateId?: unknown;
  message?: unknown;
  queue?: unknown;
};

// Dev-only surface for scripted candidate conversations. Every route is
// refused in production, so a deployed workspace cannot be driven this way.
@Controller('arx-chat/simulate')
export class CandidateChatSimulatorController {
  constructor(
    private readonly candidateChatSimulatorService: CandidateChatSimulatorService,
  ) {}

  private assertNotProduction() {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }
  }

  // Readout so the flag state can be confirmed without SSH.
  @Get('status')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  getStatus() {
    this.assertNotProduction();

    return describeChatSimulation();
  }

  @Post('candidate-reply')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async simulateCandidateReply(
    @Req() request: Request,
    @Body() body: SimulateCandidateReplyBody,
  ) {
    this.assertNotProduction();

    const apiToken = request.headers.authorization
      ?.split(' ')[1]
      ?.replace(/[\r\n]+/g, '');

    if (!apiToken) {
      throw new BadRequestException('Authorization bearer token required');
    }

    const candidateId = body?.candidateId;
    const message = body?.message;

    if (typeof candidateId !== 'string' || candidateId.trim() === '') {
      throw new BadRequestException('candidateId is required');
    }

    if (typeof message !== 'string' || message.trim() === '') {
      throw new BadRequestException('message is required');
    }

    // queue=false writes the reply without triggering the candidate lane, which
    // is what a scripted transcript wants when it drives the agent itself.
    const queue = body?.queue !== false;

    try {
      return await this.candidateChatSimulatorService.simulateCandidateReply({
        candidateId,
        message,
        apiToken,
        queue,
      });
    } catch (error) {
      throw new HttpException(
        error instanceof Error ? error.message : 'Simulation failed',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
