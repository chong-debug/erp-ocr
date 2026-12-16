import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { LocalUserInit } from '@erp-ocr/contract/core';
import { ApiError } from '@erp-ocr/contract/shared';
import { AuditEventRepository, UserRepository } from '@erp-ocr/db/core';
import { container, Provider } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { isServerHttpException } from '@jig-software/trest-koa-server';
import { ObjectId } from 'bson';
import type { MongoClient } from 'mongodb';

import { provisionUser } from './auth/provisionUser';
import { AppConfig, AppConfigFileSchema } from './config';
import { MigrationService } from './providers/MigrationService';
import { ProvisioningService } from './providers/ProvisioningService';
import { createApp } from './setup';
import { stopApp } from './shutdown';

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: './volumes/config.json' },
      'auth-subject': { type: 'string' },
      username: { type: 'string' },
      'password-stdin': { type: 'boolean' },
      'request-id': { type: 'string' },
      name: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.info(
      'Usage: node dist/provision-user.mjs [--config FILE] --name NAME\n' +
        '  Local: --username USER --password-stdin [--request-id UUID]\n' +
        '  External identity: --auth-subject SUBJECT\n' +
        'Local mode requires running auth-server and matching serviceKey configuration.\n' +
        'Read passwords from redirected stdin, never command arguments.\n' +
        'Retry local provisioning with the printed request ID and identical details.',
    );
    return;
  }
  if (!values.name?.trim() || values.name.trim().length > 200) throw new Error('Provide --name with 1–200 characters.');
  const name = values.name.trim();
  const external = values['auth-subject'] !== undefined;
  if (
    external &&
    (!values['auth-subject']?.trim() ||
      values.username !== undefined ||
      values['password-stdin'] ||
      values['request-id'] !== undefined)
  )
    throw new Error('Use either --auth-subject or local --username/--password-stdin/--request-id options.');
  let localInput: LocalUserInit | undefined;
  if (!external) {
    if (!values.username || !values['password-stdin'] || process.stdin.isTTY)
      throw new Error('Provide --username and --password-stdin, with the password on redirected standard input.');
    process.stdin.setEncoding('utf8');
    let password = '';
    for await (const chunk of process.stdin) {
      password += String(chunk);
      if (password.length > 66) throw new Error('Password input is too long.');
    }
    password = password.replace(/\r?\n$/, '');
    const parsed = LocalUserInit.safeParse({
      name,
      username: values.username,
      password,
      requestId: values['request-id'] ?? randomUUID(),
    });
    if (!parsed.success) throw new Error('Invalid username, password length or request UUID. See --help.');
    localInput = parsed.data;
    console.info(`Provisioning request ID: ${localInput.requestId}`);
  }
  const config = AppConfigFileSchema.parse(JSON.parse(await readFile(values.config, 'utf8')));
  const app = await createApp({ config: Provider.value(AppConfig, config) });
  try {
    await (await container.resolve(MigrationService)).ensureMigrated();
    let id: ObjectId;
    if (localInput) {
      const result = await (
        await container.resolve(ProvisioningService)
      ).create(localInput, { kind: 'system', name: 'provision-user' }, undefined, true);
      id = result.user._id;
      console.info(`Audit operation ID: ${result.operationId}`);
    } else {
      id = await provisionUser(
        await container.resolve<MongoClient>(MONGO_CLIENT()),
        await container.resolve(UserRepository),
        await container.resolve(AuditEventRepository),
        { authIssuer: config.authIssuer, authSubject: values['auth-subject']!, authAccountId: null, name },
      );
    }
    console.info(`Application administrator created: ${id.toHexString()}`);
  } finally {
    await stopApp(app);
  }
}
main().catch((error) => {
  const apiError = isServerHttpException(error) ? ApiError.safeParse(error.content) : undefined;
  console.error(
    apiError?.success
      ? apiError.data.message
      : error instanceof Error
        ? error.message
        : 'Application user provisioning failed.',
  );
  process.exit(1);
});
