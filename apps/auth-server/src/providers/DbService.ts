import {
  AuthAccountRepository,
  AuthAuditEventRepository,
  AuthIdentityRepository,
  LocalCredentialRepository,
  AuthSessionRepository,
  RefreshTokenRepository,
  LoginThrottleRepository,
} from '@erp-ocr/db/auth';
import { RuntimeSettingsRepository } from '@erp-ocr/db/shared';
import { Inject } from '@jig-software/mini-di';
import { MongoDI, MongoDIOptions } from '@jig-software/mongo-di';

import { AppConfig } from '../config';

export class MongoDIOptionsFactory {
  @Inject()
  declare private appConfig: AppConfig;

  create(): MongoDIOptions {
    return {
      uri: this.appConfig.databaseURL,
      database: this.appConfig.databaseName,
      clientOptions: {
        ignoreUndefined: true,
        serverSelectionTimeoutMS: this.appConfig.mongoTimeoutMS,
      },
    };
  }
}

/** MongoDB connection and application infrastructure repositories. */
export const DbServices = [
  MongoDI.root({ optionsFactory: MongoDIOptionsFactory }),
  MongoDI.repository('runtimeSettings', RuntimeSettingsRepository),
  MongoDI.repository('authAccounts', AuthAccountRepository),
  MongoDI.repository('auditEvents', AuthAuditEventRepository),
  MongoDI.repository('authIdentities', AuthIdentityRepository),
  MongoDI.repository('localCredentials', LocalCredentialRepository),
  MongoDI.repository('authSessions', AuthSessionRepository),
  MongoDI.repository('refreshTokens', RefreshTokenRepository),
  MongoDI.repository('loginThrottles', LoginThrottleRepository),
];
