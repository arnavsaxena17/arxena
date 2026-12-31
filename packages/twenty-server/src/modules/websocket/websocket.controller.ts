// websocket/websocket.controller.ts
import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';

import { AdminPanelGuard } from 'src/engine/guards/admin-panel-guard';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

import { WebSocketService } from './websocket.service';

// Messages reach users in every workspace, so a plain login is not enough.
@Controller('api/websocket')
@UseGuards(
  JwtAuthGuard,
  WorkspaceAuthGuard,
  AdminPanelGuard,
  NoPermissionGuard,
)
export class WebSocketController {
  constructor(private readonly webSocketService: WebSocketService) {}

  @Post('broadcast')
  broadcastMessage(@Body() payload: any) {
    // Send a message to all connected clients
    this.webSocketService.sendToAll('message', payload);
    return {
      success: true,
      message: 'Message broadcasted to all connected clients',
      payload,
    };
  }

  @Post('user/:userId')
  sendToUser(@Param('userId') userId: string, @Body() payload: any) {
    // Send a message to a specific user
    this.webSocketService.sendToUser(userId, 'message', payload);
    return {
      success: true,
      message: `Message sent to user: ${userId}`,
      payload,
    };
  }

  @Post('user/:userId/event')
  sendCustomEventToUser(
    @Param('userId') userId: string,
    @Body() request: { event: string; data: any },
  ) {
    this.webSocketService.sendToUser(userId, request.event, request.data);
    return {
      success: true,
      message: `Sent event ${request.event} to user: ${userId}`,
      payload: request.data,
    };
  }

  @Post('room/:roomId')
  sendToRoom(@Param('roomId') roomId: string, @Body() payload: any) {
    // Send a message to a specific room
    this.webSocketService.sendToRoom(roomId, 'message', payload);
    return {
      success: true,
      message: `Message sent to room: ${roomId}`,
      payload,
    };
  }

  @Post('custom-event')
  sendCustomEvent(@Body() request: { event: string; data: any }) {
    // Send a custom event
    this.webSocketService.sendToAll(request.event, request.data);
    return {
      success: true,
      message: `Sent custom event: ${request.event}`,
      payload: request.data,
    };
  }

  @Get('health')
  getHealth() {
    return {
      status: 'ok',
      connections: 'active', // You could enhance this with actual connection stats
      timestamp: new Date().toISOString(),
    };
  }
}
