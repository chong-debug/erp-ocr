import { randomUUID } from 'node:crypto';

import { AuditEventRepository, UserRepository } from '@erp-ocr/db/core';
import { AuditOutcome, type AuditOperationContext, type User } from '@erp-ocr/schema';
import { MongoOrmDuplicationError } from '@jig-software/mongo-orm';
import { ObjectId } from 'bson';
import { MongoServerError, type ClientSession, type MongoClient } from 'mongodb';

import { profileAlreadyLinked } from '../errors';

export async function provisionUser(
  client: MongoClient,
  userRepository: UserRepository,
  auditEventRepository: AuditEventRepository,
  input: { authIssuer: string; authSubject: string; authAccountId?: ObjectId | null; name: string },
  {
    recoverExistingAdmin = false,
    administrator = true,
    context = { operationId: randomUUID(), actor: { kind: 'system', name: 'provision-user' } },
  }: {
    recoverExistingAdmin?: boolean;
    administrator?: boolean;
    context?: AuditOperationContext;
  } = {},
) {
  const name = administrator ? input.name.trim() : input.name;
  if (!input.authIssuer || !input.authSubject || !name) throw new Error('Issuer, subject and name are required.');
  const identity = { authIssuer: input.authIssuer, authSubject: input.authSubject };
  const recover = (existing: User) => {
    if (
      recoverExistingAdmin &&
      existing.name === name &&
      (!administrator ||
        (existing.status === 'active' &&
          existing.roleAssignments.some(({ role, scope }) => role === 'admin' && scope.kind === 'global')))
    )
      return existing._id;
    throw profileAlreadyLinked();
  };
  const create = async (transaction: ClientSession) => {
    const existing = await userRepository.findOne(identity, { session: transaction });
    if (existing) return recover(existing);
    const id = new ObjectId();
    const user = await userRepository.create(
      {
        _id: id,
        ...identity,
        authAccountId: input.authAccountId ?? null,
        name,
        status: 'active',
        roleAssignments: administrator ? [{ role: 'admin', scope: { kind: 'global' } }] : [],
      },
      { session: transaction },
    );
    const occurredAt = new Date();
    await auditEventRepository.create(
      {
        schemaVersion: 1,
        service: 'core-server',
        action: 'user.created',
        outcome: AuditOutcome.enum.succeeded,
        actor: context.actor,
        operationId: context.operationId,
        correlationId: context.correlationId,
        occurredAt,
        recordedAt: new Date(),
        target: { type: 'user', id: id.toHexString() },
        visibility: { kind: 'global' },
        data: { after: { name: user.name, status: user.status, roleAssignments: user.roleAssignments } },
      },
      { session: transaction },
    );
    return id;
  };
  try {
    return await client.withSession((transaction) => transaction.withTransaction(() => create(transaction)));
  } catch (error) {
    if (
      recoverExistingAdmin &&
      (error instanceof MongoOrmDuplicationError || (error instanceof MongoServerError && error.code === 11000))
    ) {
      const existing = await userRepository.findOne(identity);
      if (existing) return recover(existing);
    }
    throw error;
  }
}
