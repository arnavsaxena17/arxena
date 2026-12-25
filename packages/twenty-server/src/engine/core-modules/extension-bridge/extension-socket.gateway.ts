import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway as NestWebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { createHash } from 'crypto';

import { type Redis } from 'ioredis';
import { Server, Socket } from 'socket.io';
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';

// The socket server lives in the HTTP server process only, while sourcing
// jobs run in the queue worker: sandbox presence is kept in Redis and the
// worker's emits are relayed through a Redis channel
const SANDBOX_SOCKETS_KEY_PREFIX = 'extension-socket:sandbox-sockets:';
const SANDBOX_TOKEN_KEY_PREFIX = 'extension-socket:sandbox-token:';
// Longer than an access token lives: an expired one cannot connect anyway
const SANDBOX_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const SANDBOX_EMIT_CHANNEL = 'extension-socket:sandbox-emit';

type SandboxEmitMessage = {
  workspaceMemberId: string;
  naukriAccountId?: string;
  eventName: string;
  payload: unknown;
};

type LinkedinCookieFetchHooks = {
  onConnected: (workspaceMemberId: string) => void;
  onCookiesFetched: (workspaceMemberId: string) => void;
};

@NestWebSocketGateway({
  cors: {
    origin: [/chrome-extension:\/\/.*/, /localhost:\d+$/, /\.arxena\.com$/],
    methods: ['GET', 'POST'],
    credentials: true,
  },
  path: '/extension-socket',
})
@Injectable()
export class ExtensionSocketGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy
{
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(ExtensionSocketGateway.name);
  private connectedClients: Map<string, Set<string>> = new Map(); // workspaceMemberId -> Set of socketIds
  private linkedinCookieFetchHooks: LinkedinCookieFetchHooks | null = null;

  private sandboxEmitSubscriber: Redis | null = null;

  constructor(
    private readonly accessTokenService: AccessTokenService,
    private readonly redisClientService: RedisClientService,
  ) {}

  afterInit(server: Server) {
    this.logger.log('Extension Socket Gateway initialized');
    void this.startSandboxBridge();
  }

  async onModuleDestroy(): Promise<void> {
    await this.sandboxEmitSubscriber?.quit().catch(() => undefined);
  }

  private sandboxSocketsKey(
    workspaceMemberId: string,
    naukriAccountId?: string,
  ): string {
    return `${SANDBOX_SOCKETS_KEY_PREFIX}${workspaceMemberId}${naukriAccountId ? `:${naukriAccountId}` : ''}`;
  }

  // Only the hash is stored, so a Redis dump holds no usable token
  private sandboxTokenKey(token: string): string {
    return `${SANDBOX_TOKEN_KEY_PREFIX}${createHash('sha256').update(token).digest('hex')}`;
  }

  // A member has one sandbox per Naukri account, and the extension in each
  // connects with the token it was seeded with: the token says which it is.
  // false when the token already stands for another account's sandbox (two
  // tokens signed in the same second are identical): sign a new one.
  async registerSandboxToken(
    token: string,
    naukriAccountId: string,
  ): Promise<boolean> {
    const redis = this.redisClientService.getClient();
    const key = this.sandboxTokenKey(token);
    const stored = await redis.set(
      key,
      naukriAccountId,
      'EX',
      SANDBOX_TOKEN_TTL_SECONDS,
      'NX',
    );

    return stored === 'OK' || (await redis.get(key)) === naukriAccountId;
  }

  // Server side: forget sockets of an earlier server process, then relay the
  // worker's sandbox emits to the local sockets
  private async startSandboxBridge(): Promise<void> {
    try {
      const redis = this.redisClientService.getClient();
      const staleKeys = await redis.keys(`${SANDBOX_SOCKETS_KEY_PREFIX}*`);

      if (staleKeys.length > 0) {
        await redis.del(...staleKeys);
      }

      this.sandboxEmitSubscriber = redis.duplicate();
      this.sandboxEmitSubscriber.on('message', (_channel, message: string) => {
        try {
          const { workspaceMemberId, naukriAccountId, eventName, payload } =
            JSON.parse(message) as SandboxEmitMessage;

          this.server
            .to(
              this.getSandboxExtensionRoom(workspaceMemberId, naukriAccountId),
            )
            .emit(eventName, payload);
        } catch (error) {
          this.logger.error('Failed to relay a sandbox emit', error);
        }
      });
      await this.sandboxEmitSubscriber.subscribe(SANDBOX_EMIT_CHANNEL);
    } catch (error) {
      this.logger.error(
        'Sandbox extension Redis bridge failed to start',
        error,
      );
    }
  }

  private getExtensionRoom(workspaceMemberId: string): string {
    return `extension-${workspaceMemberId}`;
  }

  private addClientToWorkspaceMember(
    workspaceMemberId: string,
    socketId: string,
  ) {
    if (!this.connectedClients.has(workspaceMemberId)) {
      this.connectedClients.set(workspaceMemberId, new Set());
    }
    this.connectedClients.get(workspaceMemberId)?.add(socketId);
    this.logger.log(
      `Added extension client ${socketId} for workspace member ${workspaceMemberId}`,
    );
  }

  private removeClientFromWorkspaceMember(socketId: string): string | null {
    for (const [
      workspaceMemberId,
      clients,
    ] of this.connectedClients.entries()) {
      if (clients.has(socketId)) {
        clients.delete(socketId);
        this.logger.log(
          `Removed extension client ${socketId} for workspace member ${workspaceMemberId}`,
        );
        if (clients.size === 0) {
          this.connectedClients.delete(workspaceMemberId);
        }
        return workspaceMemberId;
      }
    }
    return null;
  }

  async handleConnection(client: Socket) {
    try {
      const token = client?.handshake?.query?.token as string;
      const userId = client?.handshake?.query?.userId as string;

      if (!token || typeof token !== 'string') {
        this.logger.error('Invalid or missing token');
        client.emit('connection_error', {
          message: 'Invalid or missing token',
        });
        client.disconnect();
        return;
      }

      if (
        !userId ||
        typeof userId !== 'string' ||
        userId === 'undefined' ||
        userId === 'null'
      ) {
        this.logger.error('Invalid workspaceMemberId:', userId);
        client.emit('connection_error', {
          message: 'Invalid or missing workspaceMemberId',
        });
        client.disconnect();
        return;
      }

      // Validate JWT token
      try {
        const authContext = await this.accessTokenService.validateToken(token);

        // Verify that the userId from query matches the workspaceMemberId from token
        if (authContext.workspaceMemberId !== userId) {
          this.logger.error(
            `Token workspaceMemberId (${authContext.workspaceMemberId}) does not match query userId (${userId})`,
          );
          client.emit('connection_error', {
            message: 'Token workspaceMemberId mismatch',
          });
          client.disconnect();
          return;
        }

        (client.data as { workspaceMemberId?: string }).workspaceMemberId =
          userId;

        // Add to tracking
        this.addClientToWorkspaceMember(userId, client.id);

        // An agent's sandbox browser gets its own room, so commands meant for
        // the sandbox (open these profiles) never reach the recruiter's Chrome
        // and the recruiter's commands never reach the sandbox
        const isSandbox = client?.handshake?.query?.client === 'sandbox';
        const naukriAccountId = isSandbox
          ? ((await this.redisClientService
              .getClient()
              .get(this.sandboxTokenKey(token))) ?? undefined)
          : undefined;
        const extensionRoom = isSandbox
          ? this.getSandboxExtensionRoom(userId, naukriAccountId)
          : this.getExtensionRoom(userId);
        await client.join(extensionRoom);

        if (isSandbox) {
          const socketsKey = this.sandboxSocketsKey(userId, naukriAccountId);

          (client.data as { sandboxSocketsKey?: string }).sandboxSocketsKey =
            socketsKey;
          await this.redisClientService
            .getClient()
            .sadd(socketsKey, client.id)
            .catch(() => undefined);
        }

        // Emit connection established
        client.emit('connection_established', {
          clientId: client.id,
          userId: userId,
          message: 'Connected to Extension Socket server',
        });

        this.logger.log(
          `Extension client ${client.id} connected and joined room: ${extensionRoom}`,
        );
        this.linkedinCookieFetchHooks?.onConnected(userId);
      } catch (error) {
        this.logger.error('Token validation failed:', error);
        client.emit('connection_error', {
          message: 'Token validation failed',
        });
        client.disconnect();
        return;
      }
    } catch (error) {
      this.logger.error('Error in handleConnection:', error);
      client.emit('connection_error', { message: error.message });
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    const workspaceMemberId = this.removeClientFromWorkspaceMember(client.id);

    if (workspaceMemberId) {
      const { sandboxSocketsKey } = client.data as {
        sandboxSocketsKey?: string;
      };

      if (sandboxSocketsKey) {
        void this.redisClientService
          .getClient()
          .srem(sandboxSocketsKey, client.id)
          .catch(() => undefined);
      }

      const extensionRoom = this.getExtensionRoom(workspaceMemberId);
      this.logger.log(
        `Extension client ${client.id} disconnected from room: ${extensionRoom}`,
      );

      // Notify others in the room about the disconnection
      client.to(extensionRoom).emit('user_disconnected', {
        clientId: client.id,
        workspaceMemberId,
        timestamp: new Date().toISOString(),
      });
    }
  }

  getServer(): Server {
    return this.server;
  }

  getExtensionRoomForUser(workspaceMemberId: string): string {
    return this.getExtensionRoom(workspaceMemberId);
  }

  getSandboxExtensionRoom(
    workspaceMemberId: string,
    naukriAccountId?: string,
  ): string {
    return `${this.getExtensionRoom(workspaceMemberId)}:sandbox${naukriAccountId ? `:${naukriAccountId}` : ''}`;
  }

  async hasSandboxExtension(
    workspaceMemberId: string,
    naukriAccountId?: string,
  ): Promise<boolean> {
    if (this.server) {
      const sockets = await this.server
        .in(this.getSandboxExtensionRoom(workspaceMemberId, naukriAccountId))
        .fetchSockets();

      return sockets.length > 0;
    }

    const count = await this.redisClientService
      .getClient()
      .scard(this.sandboxSocketsKey(workspaceMemberId, naukriAccountId))
      .catch(() => 0);

    return count > 0;
  }

  // false when no sandbox extension is connected: socket.io drops an emit to
  // an empty room without telling anyone
  async emitToSandbox(
    workspaceMemberId: string,
    eventName: string,
    payload: unknown,
    naukriAccountId?: string,
  ): Promise<boolean> {
    if (!(await this.hasSandboxExtension(workspaceMemberId, naukriAccountId))) {
      return false;
    }

    if (this.server) {
      this.server
        .to(this.getSandboxExtensionRoom(workspaceMemberId, naukriAccountId))
        .emit(eventName, payload);

      return true;
    }

    const message: SandboxEmitMessage = {
      workspaceMemberId,
      ...(naukriAccountId !== undefined && { naukriAccountId }),
      eventName,
      payload,
    };

    await this.redisClientService
      .getClient()
      .publish(SANDBOX_EMIT_CHANNEL, JSON.stringify(message));

    return true;
  }

  registerLinkedinCookieFetchHooks(hooks: LinkedinCookieFetchHooks): void {
    this.linkedinCookieFetchHooks = hooks;
  }

  async emitToWorkspaceMember(
    workspaceMemberId: string,
    eventName: string,
    payload: unknown,
  ): Promise<boolean> {
    if (!this.server) {
      return false;
    }

    const room = this.getExtensionRoom(workspaceMemberId);
    const sockets = await this.server.in(room).fetchSockets();

    if (sockets.length === 0) {
      return false;
    }

    this.server.to(room).emit(eventName, payload);

    return true;
  }

  @SubscribeMessage('linkedin_cookies_fetched')
  handleLinkedinCookiesFetched(@ConnectedSocket() client: Socket): void {
    const workspaceMemberId = (client.data as { workspaceMemberId?: string })
      .workspaceMemberId;

    if (typeof workspaceMemberId !== 'string' || !workspaceMemberId) {
      return;
    }

    this.linkedinCookieFetchHooks?.onCookiesFetched(workspaceMemberId);
  }
}
