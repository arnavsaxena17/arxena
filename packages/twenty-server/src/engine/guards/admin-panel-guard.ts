import { type CanActivate, type ExecutionContext } from '@nestjs/common';

import { type Observable } from 'rxjs';
import { isDefined } from 'twenty-shared/utils';

import { userIsFullAdmin } from 'src/engine/core-modules/impersonation/utils/user-is-full-admin.util';
import { getRequest } from 'src/utils/extract-request';

export class AdminPanelGuard implements CanActivate {
  canActivate(
    context: ExecutionContext,
  ): boolean | Promise<boolean> | Observable<boolean> {
    const { user } = getRequest(context);

    // API keys authenticate without a user
    return isDefined(user) && userIsFullAdmin(user);
  }
}
