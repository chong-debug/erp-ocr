import { randomUUID } from 'node:crypto';

import type { InternalLocalAccountInit } from '@erp-ocr/contract/auth';
import {
  AuthAccountRepository,
  AuthAuditEventRepository,
  AuthIdentityRepository,
  LocalCredentialRepository,
} from '@erp-ocr/db/auth';
import { validationFailed } from '@erp-ocr/http';
import { AuditOutcome } from '@erp-ocr/schema';
import { MongoOrmDuplicationError } from '@jig-software/mongo-orm';
import { ObjectId } from 'bson';
import type { MongoClient } from 'mongodb';
import { MongoServerError } from 'mongodb';

import { localAccountExists, provisioningRequestConflict } from '../errors';
import { hashPassword, verifyPassword } from './password';

export async function provisionLocalAccount(
  client: MongoClient,
  authAccountRepository: AuthAccountRepository,
  authIdentityRepository: AuthIdentityRepository,
  localCredentialRepository: LocalCredentialRepository,
  authAuditEventRepository: AuthAuditEventRepository,
  input: InternalLocalAccountInit & { passwordMinLength: number },
) {
  if (!/^[A-Za-z0-9._-]{3,100}$/.test(input.username))
    throw validationFailed('username', 'Use 3–100 letters, digits, dots, underscores or hyphens.');
  if (input.password.length < input.passwordMinLength || input.password.length > 64)
    throw validationFailed('password', `Use ${input.passwordMinLength}–64 characters.`);
  const context = input.auditContext ?? {
    operationId: randomUUID(),
    actor: { kind: 'system' as const, name: 'internal-account-api' },
  };
  const recover = async () => {
    const account = await authAccountRepository.findOne({ creationRequestId: input.requestId });
    if (!account) return null;
    const credential = await localCredentialRepository.findOne({ accountId: account._id, username: input.username });
    if (!credential || !(await verifyPassword(input.password, credential.passwordHash)))
      throw provisioningRequestConflict();
    return { accountId: account._id, operationId: account.creationOperationId ?? context.operationId };
  };
  const previous = await recover();
  if (previous) return previous;
  const passwordHash = await hashPassword(input.password);
  const accountId = new ObjectId();
  try {
    await client.withSession((session) =>
      session.withTransaction(async () => {
        const existing = await authIdentityRepository.findOne(
          { provider: 'local', subject: input.username },
          { projection: { _id: 0, provider: 1, subject: 1 }, session },
        );
        if (existing) throw localAccountExists();
        await authAccountRepository.create(
          {
            _id: accountId,
            status: 'active',
            creationRequestId: input.requestId,
            creationOperationId: context.operationId,
          },
          { session },
        );
        await authIdentityRepository.create({ provider: 'local', subject: input.username, accountId }, { session });
        await localCredentialRepository.create({ accountId, username: input.username, passwordHash }, { session });
        const occurredAt = new Date();
        await authAuditEventRepository.create(
          {
            schemaVersion: 1,
            service: 'auth-server',
            action: 'auth.account_created',
            outcome: AuditOutcome.enum.succeeded,
            actor: context.actor,
            operationId: context.operationId,
            correlationId: context.correlationId,
            occurredAt,
            recordedAt: new Date(),
            visibility: { kind: 'global' },
            target: { type: 'account', id: accountId.toHexString() },
            data: { requestId: input.requestId },
          },
          { session },
        );
      }),
    );
  } catch (error) {
    const previous = await recover();
    if (previous) return previous;
    if (error instanceof MongoOrmDuplicationError || (error instanceof MongoServerError && error.code === 11000))
      throw localAccountExists();
    throw error;
  }
  return { accountId, operationId: context.operationId };
}
