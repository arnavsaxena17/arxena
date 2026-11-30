import { UseFilters, UseGuards, UsePipes } from '@nestjs/common';
import { Args, Mutation } from '@nestjs/graphql';

import { MetadataResolver } from 'src/engine/api/graphql/graphql-config/decorators/metadata-resolver.decorator';
import { PreventNestToAutoLogGraphqlErrorsFilter } from 'src/engine/core-modules/graphql/filters/prevent-nest-to-auto-log-graphql-errors.filter';
import { ResolverValidationPipe } from 'src/engine/core-modules/graphql/pipes/resolver-validation.pipe';
import { AuthUserWorkspaceId } from 'src/engine/decorators/auth/auth-user-workspace-id.decorator';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { UserAuthGuard } from 'src/engine/guards/user-auth.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

import { WhatsappPhoneBindingService } from './whatsapp-phone-binding.service';

@UseGuards(WorkspaceAuthGuard, UserAuthGuard)
@UsePipes(ResolverValidationPipe)
@UseFilters(PreventNestToAutoLogGraphqlErrorsFilter)
@MetadataResolver()
export class WhatsappPhoneBindingResolver {
  constructor(
    private readonly whatsappPhoneBindingService: WhatsappPhoneBindingService,
  ) {}

  // Returns true when the phone is bound (or was already bound to this
  // workspace), false when the number belongs to another workspace.
  @Mutation(() => Boolean)
  @UseGuards(NoPermissionGuard)
  async bindWhatsappPhone(
    @Args('ref') ref: string,
    @Args('sig') sig: string,
    @AuthUserWorkspaceId() userWorkspaceId: string,
  ): Promise<boolean> {
    const result =
      await this.whatsappPhoneBindingService.bindPhoneToUserWorkspace({
        ref,
        sig,
        userWorkspaceId,
      });

    return result.status === 'bound' || result.status === 'already-bound';
  }
}
