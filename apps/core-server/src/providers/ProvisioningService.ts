import { randomUUID } from 'node:crypto';

import { internalAccountContract } from '@erp-ocr/contract/auth';
import type { LocalUserInit } from '@erp-ocr/contract/core';
import { ApiError } from '@erp-ocr/contract/shared';
import { AuditEventRepository, UserRepository } from '@erp-ocr/db/core';
import { badGateway, badRequest, conflict } from '@erp-ocr/http';
import type { AuditActor, AuditOperationContext } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { TRestClient } from '@jig-software/trest-client';
import type { MongoClient } from 'mongodb';

import { provisionUser } from '../auth/provisionUser';
import { AppConfig } from '../config';
import { provisioningRequestConflict, usernameAlreadyExists } from '../errors';

export class ProvisioningService {
  @Inject() declare private config: AppConfig;
  @Inject() declare private userRepository: UserRepository;
  @Inject() declare private auditEventRepository: AuditEventRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;

  async create(input: LocalUserInit, actor: AuditActor, correlationId?: string, administrator = false) {
    // Auth must confirm the account before core starts its local profile/audit transaction.
    const account = await this.createAccount(input, { operationId: randomUUID(), actor, correlationId });
    const id = await provisionUser(
      this.client,
      this.userRepository,
      this.auditEventRepository,
      {
        authIssuer: this.config.authIssuer,
        authSubject: account.accountId.toHexString(),
        authAccountId: account.accountId,
        name: input.name,
      },
      {
        recoverExistingAdmin: true,
        administrator,
        context: { operationId: account.operationId, actor, correlationId },
      },
    );
    return { user: (await this.userRepository.findOne({ _id: id }))!, operationId: account.operationId };
  }

  private async createAccount(input: LocalUserInit, auditContext: AuditOperationContext) {
    const serviceKey = this.config.serviceKey;
    if (!serviceKey) throw badGateway('User account operations are not configured.');
    const client = new TRestClient(internalAccountContract, this.config.authServiceURL).use(async (ctx, next) => {
      ctx.request.headers = { ...ctx.request.headers, 'x-service-key': serviceKey };
      await next();
    });
    const { name: _name, ...accountInput } = input;
    const dispatcher = client.actions.createLocalAccount.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, account] = await dispatcher
      .dispatch({ ...accountInput, auditContext })
      .finally(() => clearTimeout(timeout));
    if (error) {
      if (error.kind === 'response') {
        const body = ApiError.safeParse(error.error);
        if (error.status === 409 && body.success) {
          if (body.data.code === 'auth.local_account_exists') throw usernameAlreadyExists();
          if (body.data.code === 'auth.provisioning_request_conflict') throw provisioningRequestConflict();
        }
        if (error.status === 409) throw conflict(body.success ? body.data.message : 'Account already exists.');
        if (error.status === 400)
          throw badRequest(
            body.success ? body.data.message : 'Invalid account details.',
            body.success ? body.data.details : undefined,
          );
      }
      // Client exceptions can retain credentials. Do not log or expose the exception.
      throw badGateway('Account creation could not be confirmed. Retry with the same request ID and details.');
    }
    return account;
  }
}
