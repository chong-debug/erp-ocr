import type { CoreApiError } from '@erp-ocr/contract/core';
import { ServerHttpException } from '@jig-software/trest-koa-server';

const codedError = (content: CoreApiError) =>
  new ServerHttpException<Record<number, CoreApiError>>(409, content, { silent: true });

export const usernameAlreadyExists = () =>
  codedError({
    message: 'A local account with this username already exists.',
    code: 'core.username_already_exists',
  });

export const provisioningRequestConflict = () =>
  codedError({
    message: 'The provisioning request ID was already used with different details.',
    code: 'core.provisioning_request_conflict',
  });

export const profileAlreadyLinked = () =>
  codedError({
    message: 'An application profile already exists for this identity and will not be changed.',
    code: 'core.profile_already_linked',
  });

export const lastActiveGlobalAdministrator = () =>
  codedError({
    message: 'This operation would remove the last active global administrator.',
    code: 'core.last_active_global_administrator',
  });

export const selfUserRemoval = () =>
  codedError({ message: 'You cannot deactivate or delete your own user.', code: 'core.self_user_removal' });
