// websocket/websocket.module.ts
import { Module } from '@nestjs/common';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { RedisClientModule } from 'src/engine/core-modules/redis-client/redis-client.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { OrgChartProgressBridgeService } from './orgchart-progress-bridge.service';
import { WebSocketRoomBridgeService } from './websocket-room-bridge.service';
import { WebSocketUserBridgeService } from './websocket-user-bridge.service';
import { WebSocketController } from './websocket.controller';
import { WebSocketGateway } from './websocket.gateway';
import { WebSocketService } from './websocket.service';

@Module({
  imports: [RedisClientModule, TokenModule, WorkspaceCacheStorageModule],
  controllers: [WebSocketController],
  providers: [
    WebSocketGateway,
    WebSocketService,
    OrgChartProgressBridgeService,
    WebSocketUserBridgeService,
    WebSocketRoomBridgeService,
  ],
  exports: [WebSocketGateway, WebSocketService],
})
export class WebSocketModule {}
