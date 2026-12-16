import { AuditEventRepository, UserRepository } from '@erp-ocr/db/core';
import type { User } from '@erp-ocr/schema';
import { container } from '@jig-software/mini-di';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { provisionUser } from '../../src/auth/provisionUser';
import { AppConfig } from '../../src/config';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
let userRepository: UserRepository;
let authIssuer: string;

beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  userRepository = await container.resolve(UserRepository);
  authIssuer = (await container.resolve(AppConfig)).authIssuer;
});
afterAll(() => api?.close());

it('converges concurrent local retries on one administrator', async () => {
  const input = { authIssuer, authSubject: 'concurrent', name: 'Administrator' };
  const ids = await Promise.all(
    Array.from({ length: 4 }, async () =>
      provisionUser(api.mongoClient, userRepository, await container.resolve(AuditEventRepository), input, {
        recoverExistingAdmin: true,
      }),
    ),
  );
  expect(new Set(ids.map((id) => id.toHexString())).size).toBe(1);
  expect(await api.db.collection('users').countDocuments({ authSubject: input.authSubject })).toBe(1);
});

it.each(['ordinary', 'deactivated', 'scoped', 'renamed'] as const)(
  'refuses to change an existing %s profile on a local retry',
  async (kind) => {
    const input = { authIssuer, authSubject: kind, name: 'Administrator' };
    const user = await userRepository.create({
      ...input,
      name: kind === 'renamed' ? 'Different Name' : input.name,
      status: kind === 'deactivated' ? 'deactivated' : 'active',
      roleAssignments: kind === 'ordinary' ? [] : [{ role: 'admin', scope: { kind: 'global' } }],
    });
    if (kind === 'scoped') {
      await api.db.collection<User>('users').updateOne(
        { _id: user._id },
        {
          $set: {
            roleAssignments: [
              {
                role: 'admin',
                scope: { kind: 'resource', resourceType: 'fixture', resourceId: user._id.toHexString() },
              },
            ],
          },
        },
      );
    }
    const before = await userRepository.findOne({ _id: user._id });
    await expect(
      provisionUser(api.mongoClient, userRepository, await container.resolve(AuditEventRepository), input, {
        recoverExistingAdmin: true,
      }),
    ).rejects.toMatchObject({ status: 409, content: { message: expect.stringContaining('will not be changed') } });
    expect(await userRepository.findOne({ _id: user._id })).toEqual(before);
  },
);

it('records bootstrap identity and selected fields once, in the profile transaction', async () => {
  const event = await api.db.collection('auditEvents').findOne({ action: 'user.created' });
  expect(event).toMatchObject({
    actor: { kind: 'system', name: 'provision-user' },
    outcome: 'succeeded',
    visibility: { kind: 'global' },
    data: {
      after: {
        name: 'Administrator',
        status: 'active',
        roleAssignments: [{ role: 'admin', scope: { kind: 'global' } }],
      },
    },
  });
  expect(await api.db.collection('auditEvents').countDocuments()).toBe(1);
});

it('rolls profile creation back when the administrative audit insert fails', async () => {
  await api.db.command({ collMod: 'auditEvents', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    await expect(
      provisionUser(api.mongoClient, userRepository, await container.resolve(AuditEventRepository), {
        authIssuer,
        authSubject: 'must-roll-back',
        name: 'Must roll back',
      }),
    ).rejects.toBeTruthy();
    expect(await api.db.collection('users').countDocuments({ authSubject: 'must-roll-back' })).toBe(0);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
});
