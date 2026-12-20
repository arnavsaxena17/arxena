import { type ToolProgressStreamEmitter } from 'src/engine/core-modules/tool-provider/interfaces/tool-progress-stream-emitter.type';
import { type ActorMetadata } from 'twenty-shared/types';
import { type APP_LOCALES } from 'twenty-shared/translations';
import { type AgentToolConfigs } from 'twenty-shared/ai';

import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { type CodeExecutionStreamEmitter } from 'src/engine/core-modules/tool-provider/interfaces/code-execution-stream-emitter.type';
import { type RolePermissionConfig } from 'src/engine/twenty-orm/types/role-permission-config';

export type ToolProviderContext = {
  workspaceId: string;
  roleId: string;
  rolePermissionConfig: RolePermissionConfig;
  authContext?: WorkspaceAuthContext;
  actorContext?: ActorMetadata;
  userId?: string;
  userWorkspaceId?: string;
  threadId?: string;
  // The chat turn, so provider requests can be traced back to it
  turnId?: string;
  // The Outreach project the user is looking at, from the browsing context
  projectId?: string;
  // Client lane: the client contact this turn belongs to, from the thread
  clientContactId?: string | null;
  lane?: 'recruiter' | 'client';
  // Where the turn came from, for tools that message the recruiter's phone
  channel?: 'whatsapp' | 'web';
  locale?: keyof typeof APP_LOCALES;
  onCodeExecutionUpdate?: CodeExecutionStreamEmitter;
  onToolProgress?: ToolProgressStreamEmitter;
  toolConfigs?: AgentToolConfigs | null;
};
