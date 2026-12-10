import { AuditEventRepository, AuthorizationAuditEventRepository, UserRepository } from '@erp-ocr/db/core';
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
  MongoDI.repository('users', UserRepository),
  MongoDI.repository('auditEvents', AuditEventRepository),
  MongoDI.repository('authorizationAuditEvents', AuthorizationAuditEventRepository),
];
