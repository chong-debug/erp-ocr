import {
  AuditEventRepository,
  AuthorizationAuditEventRepository,
  ContractualLocationRepository,
  DraftContractualLocationRepository,
  Fs251JobProgressRepository,
  Fs251RecordRepository,
  LocationRepository,
  OpenRouterBudgetLockRepository,
  OpenRouterChargeRepository,
  OpenRouterResponseRepository,
  ServiceContractRepository,
  TenderKeywordRepository,
  TenderJobProgressRepository,
  TenderTableTemplateRepository,
  UserFileRepository,
  UserRepository,
} from '@erp-ocr/db/core';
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

/** MongoDB connection, application infrastructure and document extraction repositories. */
export const DbServices = [
  MongoDI.root({ optionsFactory: MongoDIOptionsFactory }),
  MongoDI.repository('runtimeSettings', RuntimeSettingsRepository),
  MongoDI.repository('users', UserRepository),
  MongoDI.repository('auditEvents', AuditEventRepository),
  MongoDI.repository('authorizationAuditEvents', AuthorizationAuditEventRepository),
  MongoDI.repository('serviceContracts', ServiceContractRepository),
  MongoDI.repository('userFiles', UserFileRepository),
  MongoDI.repository('tenderJobProgress', TenderJobProgressRepository),
  MongoDI.repository('draftContractualLocations', DraftContractualLocationRepository),
  MongoDI.repository('contractualLocations', ContractualLocationRepository),
  MongoDI.repository('locations', LocationRepository),
  MongoDI.repository('fs251JobProgress', Fs251JobProgressRepository),
  MongoDI.repository('fs251Records', Fs251RecordRepository),
  MongoDI.repository('openRouterCharges', OpenRouterChargeRepository),
  MongoDI.repository('openRouterBudgetLocks', OpenRouterBudgetLockRepository),
  MongoDI.repository('openRouterResponses', OpenRouterResponseRepository),
  MongoDI.repository('tenderTableTemplates', TenderTableTemplateRepository),
  MongoDI.repository('tenderKeywords', TenderKeywordRepository),
];
