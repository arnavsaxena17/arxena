import { Injectable } from '@nestjs/common';

import { type WorkspacePreQueryHookInstance } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/interfaces/workspace-query-hook.interface';
import { type UpdateOneResolverArgs } from 'src/engine/api/graphql/workspace-resolver-builder/interfaces/workspace-resolvers-builder.interface';

import { WorkspaceQueryHook } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/decorators/workspace-query-hook.decorator';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { PersonLinkService } from 'src/modules/person-link/services/person-link.service';

@Injectable()
@WorkspaceQueryHook('clientContact.updateOne')
export class ClientContactUpdateOnePersonLinkPreQueryHook implements WorkspacePreQueryHookInstance {
  constructor(private readonly personLinkService: PersonLinkService) {}

  async execute(
    authContext: WorkspaceAuthContext,
    _objectName: string,
    payload: UpdateOneResolverArgs,
  ): Promise<UpdateOneResolverArgs> {
    await this.personLinkService.linkOnUpdate({
      objectName: 'clientContact',
      recordId: payload.id,
      data: payload.data,
      authContext,
    });

    return payload;
  }
}
