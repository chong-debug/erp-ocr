import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const mongoURL = process.env.TEST_MONGO_URL;
if (!mongoURL) throw new Error('Set TEST_MONGO_URL to an isolated MongoDB replica set.');

const temp = await mkdtemp(join(tmpdir(), 'template-auth-broker-integration-'));
const children = [];
const proxies = [];
const ownedDatabases = [];
let inspectionClient;

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolveClose, reject) => server.close((error) => (error ? reject(error) : resolveClose())));
  return port;
}

async function startService(name, executable, config) {
  const cwd = join(temp, name);
  const volume = join(cwd, 'volumes');
  await mkdir(volume, { recursive: true });
  await writeFile(join(volume, 'config.json'), JSON.stringify(config));
  const child = spawn(process.execPath, [executable], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      output = `${output}${chunk}`.slice(-12000);
    });
  }
  children.push(child);
  const baseURL = `http://127.0.0.1:${config.port}`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} exited (${child.exitCode}):\n${output}`);
    try {
      const response = await fetch(`${baseURL}/api/v1/readyz`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return { baseURL, cwd, child, output: () => output };
    } catch {
      // The service is still starting or connecting to Mongo.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
  }
  throw new Error(`${name} did not become ready:\n${output}`);
}

async function runCli(cwd, file, args, stdin, expectedCode = 0) {
  const child = spawn(process.execPath, [file, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  if (stdin !== undefined) child.stdin.end(stdin);
  else child.stdin.end();
  const [code] = await once(child, 'close');
  assert.equal(code, expectedCode, `${file} exited unexpectedly:\n${stderr}`);
  return expectedCode === 0 ? stdout.trim() : `${stdout}${stderr}`;
}

function cookie(response, name = 'refresh') {
  const value = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  assert.ok(value, `Expected a ${name} cookie`);
  return value.split(';')[0];
}

function assertClearedCookies(response) {
  for (const name of ['refresh', 'access']) {
    const value = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
    assert.ok(value, `Expected ${name} to be cleared`);
    assert.equal(value.split(';')[0], `${name}=`);
    assert.ok(new Date(/; expires=([^;]+)/i.exec(value)[1]).getTime() < Date.now());
  }
}

async function main() {
  const authPort = await freePort();
  const corePort = await freePort();
  const serviceKey = 'integration-service-key-with-at-least-32-characters';
  const issuer = 'auth-broker-integration';
  const audience = 'auth-broker-integration-api';
  const coreDir = join(temp, 'core');
  const coreConfigPath = './volumes/config.json';
  const authDist = join(root, 'apps/auth-server/dist/index.mjs');
  const coreDist = join(root, 'apps/core-server/dist/index.mjs');
  const userCli = join(root, 'apps/core-server/dist/provision-user.mjs');
  const migratorDist = join(root, 'apps/migrator/dist/index.mjs');
  const authDatabaseName = `auth-broker-auth-${process.pid}`;
  const coreDatabaseName = `auth-broker-core-${process.pid}`;
  // Inspect only this suite's databases using the application's declared MongoDB driver.
  const { MongoClient, ObjectId } = createRequire(join(root, 'apps/core-server/package.json'))('mongodb');
  inspectionClient = new MongoClient(mongoURL);
  await inspectionClient.connect();
  ownedDatabases.push(authDatabaseName, coreDatabaseName);
  const authDb = inspectionClient.db(authDatabaseName);
  const coreDb = inspectionClient.db(coreDatabaseName);
  const localMigratorTemplate = JSON.parse(
    await readFile(join(root, 'deploy/preview/templates/migrator/config.json'), 'utf8'),
  );
  localMigratorTemplate.targets = localMigratorTemplate.targets.map((target) => ({
    ...target,
    databaseURL: mongoURL,
    databaseName: target.name === 'auth' ? authDatabaseName : coreDatabaseName,
  }));
  const migratorDir = join(temp, 'migrator');
  const migratorVolume = join(migratorDir, 'volumes');
  await mkdir(migratorVolume, { recursive: true });
  await writeFile(join(migratorVolume, 'config.json'), JSON.stringify(localMigratorTemplate));
  const migrationOutput = await runCli(migratorDir, migratorDist, ['run']);
  assert.match(migrationOutput, new RegExp(`auth \\(${authDatabaseName}\\):`));
  assert.match(migrationOutput, new RegExp(`main \\(${coreDatabaseName}\\):`));

  const auth = await startService('auth', authDist, {
    host: '127.0.0.1',
    port: authPort,
    databaseURL: mongoURL,
    databaseName: authDatabaseName,
    keyDirname: join(temp, 'keys'),
    serviceKey,
    authIssuer: issuer,
    authAudience: audience,
    refreshCookieSecure: false,
    mongoTimeoutMS: 5000,
    printLogLevel: 'error',
  });
  const coreConfig = {
    host: '127.0.0.1',
    port: corePort,
    databaseURL: mongoURL,
    databaseName: coreDatabaseName,
    serviceKey,
    authIssuer: issuer,
    authAudience: audience,
    authServiceURL: `${auth.baseURL}/api/v1`,
    authJwksURL: `${auth.baseURL}/.well-known/jwks.json`,
    mongoTimeoutMS: 5000,
    printLogLevel: 'error',
  };

  await mkdir(join(coreDir, 'volumes'), { recursive: true });
  await writeFile(join(coreDir, coreConfigPath), JSON.stringify(coreConfig));
  const requestId = randomUUID();
  const localArgs = [
    '--config',
    coreConfigPath,
    '--username',
    'broker-test-user',
    '--name',
    'Broker Integration User',
    '--password-stdin',
    '--request-id',
    requestId,
  ];
  // Core HTTP is not running during bootstrap. Auth-server owns the local account write.
  const provisioned = await runCli(coreDir, userCli, localArgs, 'integration-password-123\n');
  assert.match(provisioned, new RegExp(`Provisioning request ID: ${requestId}`));
  const userId = provisioned.match(/Application administrator created: ([a-f0-9]{24})/)?.[1];
  assert.ok(userId);
  assert.match(await runCli(coreDir, userCli, localArgs, 'integration-password-123\n'), new RegExp(userId));
  assert.match(await runCli(coreDir, userCli, localArgs, 'wrong-password-123\n', 1), /different details/);
  assert.match(await runCli(coreDir, userCli, [...localArgs, '--auth-subject', 'external'], '', 1), /either/);
  assert.match(await runCli(coreDir, userCli, ['--name', 'Missing options'], '', 1), /--username/);
  assert.match(await runCli(coreDir, userCli, localArgs, `${'p'.repeat(65)}\n`, 1), /password length/);
  assert.match(await runCli(coreDir, userCli, localArgs, `${'p'.repeat(67)}\n`, 1), /too long/);
  // External identities require neither an auth service key nor a reachable auth API.
  const externalConfigPath = join(coreDir, 'external.json');
  await writeFile(
    externalConfigPath,
    JSON.stringify({ ...coreConfig, serviceKey: undefined, authServiceURL: 'http://127.0.0.1:1/api/v1' }),
  );
  const externalArgs = [
    '--config',
    externalConfigPath,
    '--auth-subject',
    'external-subject',
    '--name',
    'External Administrator',
  ];
  const externalOutput = await runCli(coreDir, userCli, externalArgs);
  assert.match(externalOutput, /Application administrator created:/);
  const externalUserId = externalOutput.match(/Application administrator created: ([a-f0-9]{24})/)?.[1];
  assert.ok(externalUserId);
  assert.match(await runCli(coreDir, userCli, externalArgs, undefined, 1), /already exists/);
  assert.match(
    await runCli(coreDir, userCli, [...localArgs, '--config', externalConfigPath], 'integration-password-123\n', 1),
    /not configured/,
  );
  const core = await startService('core', coreDist, coreConfig);

  const login = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'broker-test-user', password: 'integration-password-123' }),
  });
  assert.equal(login.status, 200);
  const loginResult = await login.json();
  assert.equal(loginResult.kind, 'authenticated');
  const accountId = JSON.parse(Buffer.from(loginResult.accessToken.split('.')[1], 'base64url').toString()).sub;
  assert.match(accountId, /^[a-f0-9]{24}$/);
  const firstCookie = cookie(login);
  const accessCookie = cookie(login, 'access');
  assert.equal(accessCookie, `access=${loginResult.accessToken}`);
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(`${core.baseURL}/api/v1/auth/me`, { method, headers: { cookie: accessCookie } });
    assert.equal(response.status, 200, await response.clone().text());
  }
  for (const authorization of ['', 'Basic invalid', 'Bearer invalid']) {
    assert.equal(
      (
        await fetch(`${core.baseURL}/api/v1/auth/me`, {
          headers: { cookie: accessCookie, authorization },
        })
      ).status,
      401,
    );
  }
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/runtime-settings`, {
        method: 'PATCH',
        headers: { cookie: accessCookie, 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    401,
  );

  const me = await fetch(`${core.baseURL}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${loginResult.accessToken}` },
  });
  assert.equal(me.status, 200, await me.clone().text());
  const profile = await me.json();
  assert.equal(profile.authIssuer, issuer);
  assert.equal(profile.authSubject, accountId);
  assert.equal(profile.name, 'Broker Integration User');

  const adminHeaders = {
    authorization: `Bearer ${loginResult.accessToken}`,
    'content-type': 'application/json',
  };
  const creation = {
    requestId: randomUUID(),
    username: 'created-user',
    password: 'p'.repeat(64),
    name: 'Created User',
  };
  const create = (body = creation, headers = adminHeaders) =>
    fetch(`${core.baseURL}/api/v1/users/local`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  const { name: _name, ...accountCreation } = creation;
  const internalCreate = (body, key = serviceKey) =>
    fetch(`${auth.baseURL}/api/v1/internal/accounts/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-service-key': key },
      body: JSON.stringify(body),
    });
  assert.equal((await create(creation, { 'content-type': 'application/json' })).status, 401);
  for (const key of ['', 'wrong-key', 'x'.repeat(serviceKey.length)]) {
    assert.equal((await internalCreate(accountCreation, key)).status, 401);
  }
  assert.equal((await create({ ...creation, password: 'p'.repeat(7) })).status, 400);
  // Recover a committed auth account whose application profile has not yet been created.
  const authCreated = await internalCreate(accountCreation);
  assert.equal(authCreated.status, 200, await authCreated.clone().text());
  assert.equal(authCreated.headers.get('set-cookie'), null);
  const recoveredAccount = await authCreated.json();
  const createdResponses = await Promise.all(Array.from({ length: 8 }, () => create()));
  for (const response of createdResponses)
    assert.equal(response.status, 200, `${await response.clone().text()}\n${core.output()}`);
  const created = await createdResponses[0].json();
  assert.equal(created.authAccount.accountId, recoveredAccount.accountId);
  assert.equal(created.name, creation.name);
  assert.deepEqual(created.roleAssignments, []);
  assert.equal((await createdResponses[1].json())._id, created._id);
  assert.equal((await (await create()).json())._id, created._id);
  const creationOperation = createdResponses[0].headers.get('x-operation-id');
  assert.ok(creationOperation);
  assert.equal(creationOperation, recoveredAccount.operationId);
  assert.ok(createdResponses.every((response) => response.headers.get('x-operation-id') === creationOperation));
  const creationEvent = await coreDb
    .collection('auditEvents')
    .findOne({ action: 'user.created', 'target.id': created._id });
  assert.equal(creationEvent.operationId, creationOperation);
  assert.equal(creationEvent.actor.subject, accountId);
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_created', operationId: creationOperation }),
    1,
  );
  assert.equal(
    await coreDb.collection('auditEvents').countDocuments({ action: 'user.created', operationId: creationOperation }),
    1,
  );
  assert.equal(
    (
      await create({
        ...creation,
        auditContext: { operationId: randomUUID(), actor: { kind: 'system', name: 'forged' } },
      })
    ).status,
    400,
  );

  // Auth succeeds first. If core fails, retain the account and recover with the original request ID.
  const orphanInput = {
    requestId: randomUUID(),
    username: 'orphan-provisioning',
    password: 'orphan-password-123',
    name: 'Recovered Profile',
  };
  await coreDb.command({ collMod: 'users', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  let orphanAccount;
  try {
    for (let attempt = 0; attempt < 2; attempt++) assert.equal((await create(orphanInput)).status, 500);
    orphanAccount = await authDb.collection('authAccounts').findOne({ creationRequestId: orphanInput.requestId });
    assert.ok(orphanAccount);
    assert.equal(
      await authDb
        .collection('auditEvents')
        .countDocuments({ action: 'auth.account_created', operationId: orphanAccount.creationOperationId }),
      1,
    );
    assert.equal(await coreDb.collection('users').countDocuments({ authSubject: orphanAccount._id.toHexString() }), 0);
    assert.equal(
      await coreDb.collection('auditEvents').countDocuments({ operationId: orphanAccount.creationOperationId }),
      0,
    );
    assert.equal((await create({ ...orphanInput, requestId: randomUUID() })).status, 409);
    const orphanLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: orphanInput.username, password: orphanInput.password }),
    });
    assert.equal(orphanLogin.status, 200);
    const orphanToken = (await orphanLogin.json()).accessToken;
    assert.equal(
      (await fetch(`${core.baseURL}/api/v1/auth/me`, { headers: { authorization: `Bearer ${orphanToken}` } })).status,
      401,
    );
  } finally {
    await coreDb.command({ collMod: 'users', validator: {} });
  }
  const recoveredOrphan = await create(orphanInput);
  assert.equal(recoveredOrphan.status, 200, await recoveredOrphan.clone().text());
  assert.equal(recoveredOrphan.headers.get('x-operation-id'), orphanAccount.creationOperationId);
  const recoveredProfile = await recoveredOrphan.json();
  assert.equal(recoveredProfile.authAccount.accountId, orphanAccount._id.toHexString());
  assert.equal((await create(orphanInput)).status, 200);
  assert.equal(
    await coreDb
      .collection('auditEvents')
      .countDocuments({ action: 'user.created', operationId: orphanAccount.creationOperationId }),
    1,
  );
  const operationHistory = await fetch(
    `${core.baseURL}/api/v1/audit/business?operationId=${orphanAccount.creationOperationId}`,
    { headers: adminHeaders },
  );
  const operationEvents = (await operationHistory.json()).items;
  assert.equal(operationEvents.length, 1);
  assert.equal(operationEvents[0].operationId, orphanAccount.creationOperationId);
  const operationAuthHistory = await fetch(
    `${core.baseURL}/api/v1/audit/authentication?operationId=${orphanAccount.creationOperationId}`,
    { headers: adminHeaders },
  );
  assert.equal((await operationAuthHistory.json()).items.length, 1);
  const operationCount = await fetch(
    `${core.baseURL}/api/v1/audit/business/-/count?operationId=${orphanAccount.creationOperationId}`,
    { headers: adminHeaders },
  );
  assert.equal(await operationCount.json(), 1);
  const auditState =
    JSON.stringify(await coreDb.collection('auditEvents').find({}).toArray()) +
    JSON.stringify(await authDb.collection('auditEvents').find({}).toArray());
  assert.equal(auditState.includes(orphanInput.password), false);
  assert.equal(auditState.includes('passwordHash'), false);
  for (const db of [coreDb, authDb]) {
    const collections = await db.listCollections({}, { nameOnly: true }).toArray();
    assert.ok(collections.every(({ name }) => !['provisioningOperations', 'provisioningReceipts'].includes(name)));
  }

  // An auth audit failure rolls back the account, so core never creates its profile.
  const authFailureInput = {
    requestId: randomUUID(),
    username: 'auth-audit-failure',
    password: 'auth-audit-password-123',
    name: 'Auth Audit Failure',
  };
  await authDb.command({ collMod: 'auditEvents', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    assert.equal((await create(authFailureInput)).status, 502);
    assert.equal(
      await authDb.collection('authAccounts').countDocuments({ creationRequestId: authFailureInput.requestId }),
      0,
    );
    assert.equal(await coreDb.collection('users').countDocuments({ name: authFailureInput.name }), 0);
  } finally {
    await authDb.command({ collMod: 'auditEvents', validator: {} });
  }
  assert.equal((await create(authFailureInput)).status, 200);

  // Lose the response after auth commits, restart core, and recover from the auth account using the original request ID.
  let dropResponse = true;
  let dropDeleteResponse = false;
  const proxy = createHttpServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const upstream = await fetch(`${auth.baseURL}${request.url}`, {
        method: request.method,
        headers: {
          'content-type': 'application/json',
          'x-service-key': serviceKey,
          ...(request.headers['x-account-audit-context']
            ? { 'x-account-audit-context': request.headers['x-account-audit-context'] }
            : {}),
          ...(request.headers['x-orphan-account-cleanup']
            ? { 'x-orphan-account-cleanup': request.headers['x-orphan-account-cleanup'] }
            : {}),
        },
        ...(request.method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
      });
      const body = await upstream.text();
      if (dropResponse && request.url === '/api/v1/internal/accounts/local') {
        dropResponse = false;
        response.destroy();
        return;
      }
      if (dropDeleteResponse && request.method === 'DELETE') {
        dropDeleteResponse = false;
        response.destroy();
        return;
      }
      response.writeHead(upstream.status, { 'content-type': 'application/json' });
      response.end(body);
    } catch {
      response.destroy();
    }
  });
  proxies.push(proxy);
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const proxyURL = `http://127.0.0.1:${proxy.address().port}/api/v1`;
  const uncertainConfig = { ...coreConfig, port: await freePort(), authServiceURL: proxyURL };
  const uncertainCore = await startService('core-uncertain', coreDist, uncertainConfig);
  const uncertainChild = children.at(-1);
  const uncertainInput = {
    requestId: randomUUID(),
    username: 'uncertain-provisioning',
    password: 'uncertain-password-123',
    name: 'Uncertain Profile',
  };
  const uncertainRequest = (baseURL) =>
    fetch(`${baseURL}/api/v1/users/local`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(uncertainInput),
    });
  const uncertainResponse = await uncertainRequest(uncertainCore.baseURL);
  assert.equal(uncertainResponse.status, 502, await uncertainResponse.clone().text());
  const uncertainAccount = await authDb
    .collection('authAccounts')
    .findOne({ creationRequestId: uncertainInput.requestId });
  assert.ok(uncertainAccount);
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_created', operationId: uncertainAccount.creationOperationId }),
    1,
  );
  assert.equal(
    await coreDb.collection('auditEvents').countDocuments({ operationId: uncertainAccount.creationOperationId }),
    0,
  );
  uncertainChild.kill('SIGTERM');
  await once(uncertainChild, 'exit');
  const resumedCore = await startService('core-resumed', coreDist, { ...uncertainConfig, port: await freePort() });
  const uncertainRetry = await uncertainRequest(resumedCore.baseURL);
  assert.equal(uncertainRetry.status, 200, await uncertainRetry.clone().text());
  assert.equal(uncertainRetry.headers.get('x-operation-id'), uncertainAccount.creationOperationId);
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_created', operationId: uncertainAccount.creationOperationId }),
    1,
  );
  assert.equal(
    await coreDb
      .collection('auditEvents')
      .countDocuments({ action: 'user.created', operationId: uncertainAccount.creationOperationId }),
    1,
  );

  const adminUserRequest = (userId, method = 'GET', body) =>
    fetch(`${core.baseURL}/api/v1/users/${userId}`, {
      method,
      headers: adminHeaders,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const managedUser = await adminUserRequest(created._id);
  assert.equal(managedUser.status, 200, await managedUser.clone().text());
  const managed = await managedUser.json();
  assert.equal(managed.name, creation.name);
  assert.equal(managed.authAccount.username, creation.username);
  assert.deepEqual(managed.authAccount.providers, ['local']);
  assert.equal('authSubject' in managed, false);
  assert.equal('subject' in managed.authAccount, false);
  assert.equal((await create({ ...creation, requestId: randomUUID() })).status, 409);
  assert.equal((await create({ ...creation, name: 'Changed Name' })).status, 409);
  assert.equal((await create({ ...creation, password: 'different-password-123' })).status, 409);
  // The administrator CLI must refuse to promote a profile created through the ordinary user endpoint.
  const promoteArgs = [
    '--username',
    creation.username,
    '--name',
    creation.name,
    '--password-stdin',
    '--request-id',
    creation.requestId,
  ];
  assert.match(await runCli(coreDir, userCli, promoteArgs, `${creation.password}\n`, 1), /will not be changed/);
  const profilePatch = await adminUserRequest(created._id, 'PATCH', {
    name: 'Managed User',
  });
  assert.equal(profilePatch.status, 200, await profilePatch.clone().text());
  assert.equal((await profilePatch.json()).name, 'Managed User');
  const rolesPut = await adminUserRequest(`${created._id}/role-assignments`, 'PUT', {
    roleAssignments: [{ role: 'admin', scope: { kind: 'global' } }],
  });
  assert.equal(rolesPut.status, 200, await rolesPut.clone().text());
  assert.notEqual(profilePatch.headers.get('x-operation-id'), rolesPut.headers.get('x-operation-id'));
  const patchEvents = await coreDb
    .collection('auditEvents')
    .find({
      operationId: { $in: [profilePatch.headers.get('x-operation-id'), rolesPut.headers.get('x-operation-id')] },
    })
    .toArray();
  assert.deepEqual(patchEvents.map(({ action }) => action).sort(), ['user.name_changed', 'user.roles_changed']);
  for (const event of patchEvents) {
    assert.equal(event.actor.kind, 'principal');
    assert.equal(event.actor.userId.toHexString(), userId);
  }

  assert.equal((await adminUserRequest(userId, 'DELETE')).status, 409);
  assert.equal((await adminUserRequest(`${userId}/deactivate`, 'POST')).status, 409);
  const managedLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: creation.username, password: creation.password }),
  });
  assert.equal(managedLogin.status, 200);
  const managedRefreshCookie = cookie(managedLogin);
  const managedAccessToken = (await managedLogin.json()).accessToken;
  const deactivate = await adminUserRequest(`${created._id}/deactivate`, 'POST');
  assert.equal(deactivate.status, 204, await deactivate.clone().text());
  assert.equal((await adminUserRequest(`${created._id}/deactivate`, 'POST')).status, 204);
  const userList = await fetch(`${core.baseURL}/api/v1/users/?status=deactivated`, { headers: adminHeaders });
  assert.equal(userList.status, 200, await userList.clone().text());
  const listedManaged = (await userList.json()).items.find(({ _id }) => _id === created._id);
  assert.ok(listedManaged);
  assert.equal(listedManaged.authAccount.username, creation.username);
  assert.deepEqual(listedManaged.authAccount.providers, ['local']);
  assert.equal('createdAt' in listedManaged.authAccount, false);
  assert.equal('authSubject' in listedManaged, false);
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { authorization: `Bearer ${managedAccessToken}` },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { cookie: managedRefreshCookie },
      })
    ).status,
    401,
  );
  const activateManaged = await adminUserRequest(`${created._id}/activate`, 'POST');
  assert.equal(activateManaged.status, 204);
  assert.equal((await (await adminUserRequest(created._id)).json()).status, 'active');
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { authorization: `Bearer ${managedAccessToken}` },
      })
    ).status,
    401,
  );
  const deleteManaged = await fetch(`${core.baseURL}/api/v1/users/${created._id}`, {
    method: 'DELETE',
    headers: { ...adminHeaders, 'x-account-audit-context': 'forged-context' },
  });
  assert.equal(deleteManaged.status, 204, await deleteManaged.clone().text());
  assert.equal((await adminUserRequest(created._id, 'DELETE')).status, 204);
  assert.equal(
    (
      await fetch(`${auth.baseURL}/api/v1/internal/accounts/${managed.authAccount.accountId}`, {
        headers: { 'x-service-key': serviceKey },
      })
    ).status,
    404,
  );
  const deletedLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: creation.username, password: creation.password }),
  });
  assert.equal(deletedLogin.status, 401);
  const trustedActor = { kind: 'principal', issuer, subject: accountId, userId: new ObjectId(userId) };
  const assertLinkedEvents = async (response, coreAction, authAction) => {
    const operationId = response.headers.get('x-operation-id');
    assert.ok(operationId);
    for (const [db, action] of [
      [coreDb, coreAction],
      [authDb, authAction],
    ]) {
      const event = await db.collection('auditEvents').findOne({ operationId, action });
      assert.ok(event, `Missing ${action} for ${operationId}`);
      assert.deepEqual(event.actor, trustedActor);
    }
  };
  await assertLinkedEvents(deactivate, 'user.status_changed', 'auth.account_status_changed');
  await assertLinkedEvents(activateManaged, 'user.status_changed', 'auth.account_status_changed');
  await assertLinkedEvents(deleteManaged, 'user.deleted', 'auth.account_deleted');
  assert.equal(
    await coreDb.collection('auditEvents').countDocuments({ action: 'user.deleted', 'target.id': created._id }),
    1,
  );
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_status_changed', 'target.id': managed.authAccount.accountId }),
    2,
  );

  // Each database rolls back its own change on audit failure; retries converge using actual state.
  const lifecycleResponse = await create({
    requestId: randomUUID(),
    username: 'lifecycle-failures',
    password: 'lifecycle-password-123',
    name: 'Lifecycle Failures',
  });
  assert.equal(lifecycleResponse.status, 200);
  const lifecycle = await lifecycleResponse.json();
  const profileId = new ObjectId(lifecycle._id);
  const lifecycleAccountId = lifecycle.authAccount.accountId;
  const accountObjectId = new ObjectId(lifecycleAccountId);
  const lifecycleProfile = () => coreDb.collection('users').findOne({ _id: profileId });
  const account = () => authDb.collection('authAccounts').findOne({ _id: accountObjectId });
  const statusEvents = (db, id) =>
    db.collection('auditEvents').countDocuments({
      action: db === coreDb ? 'user.status_changed' : 'auth.account_status_changed',
      'target.id': id,
    });
  const withRejectedAudit = async (db, action, run) => {
    await db.command({ collMod: 'auditEvents', validator: { action: { $ne: action } } });
    try {
      await run();
    } finally {
      await db.command({ collMod: 'auditEvents', validator: {} });
    }
  };
  await withRejectedAudit(authDb, 'auth.account_status_changed', async () => {
    assert.equal((await adminUserRequest(`${lifecycle._id}/deactivate`, 'POST')).status, 502);
    assert.equal((await lifecycleProfile()).status, 'deactivated');
    assert.equal((await account()).status, 'active');
    assert.equal(await statusEvents(coreDb, lifecycle._id), 1);
    assert.equal(await statusEvents(authDb, lifecycleAccountId), 0);
  });
  const recoveredDeactivation = await adminUserRequest(`${lifecycle._id}/deactivate`, 'POST');
  assert.equal(recoveredDeactivation.status, 204);
  assert.equal((await account()).status, 'deactivated');
  assert.equal(await statusEvents(coreDb, lifecycle._id), 1);
  assert.equal(await statusEvents(authDb, lifecycleAccountId), 1);
  // A retry has a new per-attempt operation ID; it does not relabel an earlier committed transition.
  const coreDeactivation = await coreDb
    .collection('auditEvents')
    .findOne({ action: 'user.status_changed', 'target.id': lifecycle._id });
  assert.notEqual(coreDeactivation.operationId, recoveredDeactivation.headers.get('x-operation-id'));
  await withRejectedAudit(authDb, 'auth.account_status_changed', async () => {
    assert.equal((await adminUserRequest(`${lifecycle._id}/activate`, 'POST')).status, 502);
    assert.equal((await account()).status, 'deactivated');
    assert.equal((await lifecycleProfile()).status, 'deactivated');
  });
  await withRejectedAudit(coreDb, 'user.status_changed', async () => {
    assert.equal((await adminUserRequest(`${lifecycle._id}/activate`, 'POST')).status, 500);
    assert.equal((await account()).status, 'active');
    assert.equal((await lifecycleProfile()).status, 'deactivated');
  });
  assert.equal((await adminUserRequest(`${lifecycle._id}/activate`, 'POST')).status, 204);
  assert.equal((await lifecycleProfile()).status, 'active');
  assert.equal(await statusEvents(coreDb, lifecycle._id), 2);
  assert.equal(await statusEvents(authDb, lifecycleAccountId), 2);
  await withRejectedAudit(authDb, 'auth.account_deleted', async () => {
    assert.equal((await adminUserRequest(lifecycle._id, 'DELETE')).status, 502);
    assert.equal((await lifecycleProfile()).status, 'deactivated');
    assert.ok(await account());
  });
  await withRejectedAudit(coreDb, 'user.deleted', async () => {
    assert.equal((await adminUserRequest(lifecycle._id, 'DELETE')).status, 500);
    assert.equal((await lifecycleProfile()).status, 'deactivated');
    assert.equal(await account(), null);
    assert.equal(
      await coreDb.collection('auditEvents').countDocuments({ action: 'user.deleted', 'target.id': lifecycle._id }),
      0,
    );
  });
  // Public callers cannot inject trusted internal actor/operation headers.
  const finalDeletion = await fetch(`${core.baseURL}/api/v1/users/${lifecycle._id}`, {
    method: 'DELETE',
    headers: { ...adminHeaders, 'x-account-audit-context': 'forged-context' },
  });
  assert.equal(finalDeletion.status, 204);
  assert.equal(await lifecycleProfile(), null);
  assert.equal((await adminUserRequest(lifecycle._id, 'DELETE')).status, 204);
  assert.equal(await statusEvents(coreDb, lifecycle._id), 3);
  for (const [db, action, id] of [
    [coreDb, 'user.deleted', lifecycle._id],
    [authDb, 'auth.account_deleted', lifecycleAccountId],
  ]) {
    const records = await db.collection('auditEvents').find({ action, 'target.id': id }).toArray();
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].actor, trustedActor);
  }

  const reusedUsername = await create({ ...creation, requestId: randomUUID() });
  assert.equal(reusedUsername.status, 200, await reusedUsername.clone().text());
  assert.notEqual((await reusedUsername.json())._id, created._id);
  const direct = await create({
    requestId: randomUUID(),
    username: 'direct-created',
    password: 'p'.repeat(8),
    name: 'Direct',
  });
  assert.equal(direct.status, 200, await direct.clone().text());
  const minimumPasswordLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'direct-created', password: 'p'.repeat(8) }),
  });
  assert.equal(minimumPasswordLogin.status, 200, await minimumPasswordLogin.clone().text());
  // Resume a local bootstrap after only the auth account has committed.
  const interrupted = { requestId: randomUUID(), username: 'interrupted-admin', password: 'interrupted-password-123' };
  assert.equal((await internalCreate(interrupted)).status, 200);
  const resumeArgs = [
    '--username',
    interrupted.username,
    '--name',
    'Recovered Administrator',
    '--password-stdin',
    '--request-id',
    interrupted.requestId,
  ];
  const interruptedOutput = await runCli(coreDir, userCli, resumeArgs, `${interrupted.password}\n`);
  assert.match(interruptedOutput, /Application administrator created:/);
  const interruptedUserId = interruptedOutput.match(/Application administrator created: ([a-f0-9]{24})/)?.[1];
  assert.ok(interruptedUserId);
  assert.match(
    await runCli(coreDir, userCli, [...resumeArgs, '--name', 'Changed Name'], `${interrupted.password}\n`, 1),
    /will not be changed/,
  );
  const createdLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: creation.username, password: creation.password }),
  });
  assert.equal(createdLogin.status, 200);
  const createdToken = (await createdLogin.json()).accessToken;
  assert.equal(cookie(createdLogin, 'access'), `access=${createdToken}`);
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/runtime-settings`, {
        headers: { cookie: `access=${createdToken}` },
      })
    ).status,
    403,
  );
  // An explicit Bearer header selects its own principal even when the cookie is an administrator's.
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/runtime-settings`, {
        headers: { cookie: accessCookie, authorization: `Bearer ${createdToken}` },
      })
    ).status,
    403,
  );

  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { authorization: `Bearer ${createdToken}` },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await create(
        { ...creation, requestId: randomUUID(), username: 'denied-user' },
        {
          authorization: `Bearer ${createdToken}`,
          'content-type': 'application/json',
        },
      )
    ).status,
    403,
  );
  assert.equal(
    (await adminUserRequest(`${externalUserId}/role-assignments`, 'PUT', { roleAssignments: [] })).status,
    200,
  );
  assert.equal(
    (await adminUserRequest(`${interruptedUserId}/role-assignments`, 'PUT', { roleAssignments: [] })).status,
    200,
  );
  const lastAdminDemotion = await adminUserRequest(`${userId}/role-assignments`, 'PUT', { roleAssignments: [] });
  assert.equal(lastAdminDemotion.status, 409, await lastAdminDemotion.clone().text());

  const [header, payload, signature] = loginResult.accessToken.split('.');
  const modifiedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  const tampered = `${header}.${payload}.${modifiedSignature}`;
  const rejected = await fetch(`${core.baseURL}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${tampered}` },
  });
  assert.equal(rejected.status, 401);
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { cookie: `access=${tampered}` },
      })
    ).status,
    401,
  );
  // Sign an expired access token with this suite's private key to exercise cookie expiry validation.
  const expiredPayload = Buffer.from(
    JSON.stringify({
      ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
      exp: 1,
    }),
  ).toString('base64url');
  const { privateKey } = JSON.parse(await readFile(join(temp, 'keys', 'access-token.json'), 'utf8'));
  const expiredInput = `${header}.${expiredPayload}`;
  const expiredToken = `${expiredInput}.${sign('RSA-SHA256', Buffer.from(expiredInput), privateKey).toString('base64url')}`;
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { cookie: `access=${expiredToken}` },
      })
    ).status,
    401,
  );

  const refresh = await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: firstCookie },
  });
  assert.equal(refresh.status, 200, await refresh.clone().text());
  const refreshed = await refresh.json();
  assert.equal(cookie(refresh, 'access'), `access=${refreshed.accessToken}`);
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { cookie: cookie(refresh, 'access') },
      })
    ).status,
    200,
  );

  const rotatedCookie = cookie(refresh);
  const logout = await fetch(`${auth.baseURL}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { cookie: rotatedCookie },
  });
  assert.equal(logout.status, 204);
  assertClearedCookies(logout);
  // Clearing browser cookies does not invalidate an access JWT that was already issued.
  assert.equal(
    (
      await fetch(`${core.baseURL}/api/v1/auth/me`, {
        headers: { cookie: accessCookie },
      })
    ).status,
    200,
  );

  const afterLogout = await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: rotatedCookie },
  });
  assert.equal(afterLogout.status, 401);
  assertClearedCookies(afterLogout);

  const secondLogin = await fetch(`${auth.baseURL}/api/v1/auth/local/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'broker-test-user', password: 'integration-password-123' }),
  });
  assert.equal(secondLogin.status, 200);
  const secondCookie = cookie(secondLogin);
  const secondRefresh = await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: secondCookie },
  });
  assert.equal(secondRefresh.status, 200);
  const secondRotatedCookie = cookie(secondRefresh);
  const replay = await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: secondCookie },
  });
  assert.equal(replay.status, 401);
  assertClearedCookies(replay);
  const afterReplay = await fetch(`${auth.baseURL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: secondRotatedCookie },
  });
  assert.equal(afterReplay.status, 401);

  // Public security history is proxied through core; auth exposes it only to trusted services.
  const securityPath = '/api/v1/audit/authentication';
  for (const suffix of ['', '/-/count']) {
    assert.equal((await fetch(`${auth.baseURL}/api/v1/internal/audit/authentication${suffix}`)).status, 401);
    assert.equal((await fetch(`${core.baseURL}${securityPath}${suffix}`)).status, 401);
    assert.equal(
      (
        await fetch(`${core.baseURL}${securityPath}${suffix}`, {
          headers: { authorization: `Bearer ${createdToken}` },
        })
      ).status,
      403,
    );
  }
  const query = new URLSearchParams({
    actorIssuer: issuer,
    actorSubject: accountId,
    action: 'auth.login_succeeded',
    outcome: 'succeeded',
    targetType: 'session',
    from: '2026-01-01T00:00:00.000Z',
    to: '2099-01-01T00:00:00.000Z',
  });
  const security = await fetch(`${core.baseURL}${securityPath}?${query}&limit=1`, { headers: adminHeaders });
  assert.equal(security.status, 200, await security.clone().text());
  const securityPage = await security.json();
  assert.equal(securityPage.items.length, 1);
  assert.equal(securityPage.items[0].actor.subject, accountId);
  assert.equal(securityPage.items[0].service, 'auth-server');
  assert.ok(securityPage.nextCursor);
  const nextQuery = new URLSearchParams(query);
  nextQuery.set('limit', '1');
  nextQuery.set(
    'cursor',
    JSON.stringify({
      _id: { $oid: securityPage.nextCursor._id },
      recordedAt: { $date: securityPage.nextCursor.recordedAt },
    }),
  );
  const nextSecurity = await fetch(`${core.baseURL}${securityPath}?${nextQuery}`, { headers: adminHeaders });
  assert.equal(nextSecurity.status, 200, await nextSecurity.clone().text());
  const nextSecurityPage = await nextSecurity.json();
  assert.equal(nextSecurityPage.items.length, 1);
  assert.notEqual(nextSecurityPage.items[0]._id, securityPage.items[0]._id);
  assert.equal(nextSecurityPage.nextCursor, null);
  const securityCount = await fetch(`${core.baseURL}${securityPath}/-/count?${query}`, { headers: adminHeaders });
  assert.equal(securityCount.status, 200, await securityCount.clone().text());
  assert.equal(await securityCount.json(), 2);
  const internalSecurityCount = await fetch(`${auth.baseURL}/api/v1/internal/audit/authentication/-/count?${query}`, {
    headers: { 'x-service-key': serviceKey },
  });
  assert.equal(await internalSecurityCount.json(), 2);

  const deniedChange = await fetch(`${core.baseURL}/api/v1/runtime-settings`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${createdToken}`,
      'content-type': 'application/json',
      'x-correlation-id': 'denied-integration-change',
    },
    body: '{}',
  });
  assert.equal(deniedChange.status, 403);
  const deniedSubject = JSON.parse(Buffer.from(createdToken.split('.')[1], 'base64url').toString()).sub;
  const denialFilters = new URLSearchParams({
    actorIssuer: issuer,
    actorSubject: deniedSubject,
    action: 'authorization.denied',
    outcome: 'denied',
  });
  const authorizationHistory = await fetch(`${core.baseURL}/api/v1/audit/authorization?${denialFilters}`, {
    headers: adminHeaders,
  });
  assert.equal(authorizationHistory.status, 200, await authorizationHistory.clone().text());
  const authorizationPage = await authorizationHistory.json();
  const denial = authorizationPage.items.find((item) => item.correlationId === 'denied-integration-change');
  assert.ok(denial);
  assert.deepEqual(denial.data, { permission: 'settings:update', requestedScopes: [{ kind: 'global' }] });
  assert.equal(denial.actor.subject, deniedSubject);
  assert.equal(denial.service, 'core-server');
  const authorizationCount = await fetch(`${core.baseURL}/api/v1/audit/authorization/-/count?${denialFilters}`, {
    headers: adminHeaders,
  });
  assert.equal(authorizationCount.status, 200, await authorizationCount.clone().text());
  assert.equal(await authorizationCount.json(), authorizationPage.items.length);
  for (const suffix of ['', '/-/count']) {
    assert.equal((await fetch(`${core.baseURL}/api/v1/audit/authorization${suffix}`)).status, 401);
    assert.equal(
      (
        await fetch(`${core.baseURL}/api/v1/audit/authorization${suffix}`, {
          headers: { authorization: `Bearer ${createdToken}` },
        })
      ).status,
      403,
    );
  }
  assert.equal((await fetch(`${core.baseURL}/api/v1/audit/security`, { headers: adminHeaders })).status, 404);

  // Orphan cleanup is maintenance-only: stop every core HTTP instance; auth remains available.
  for (const service of [core, resumedCore]) {
    const exited = once(service.child, 'exit');
    service.child.kill('SIGTERM');
    await exited;
  }
  const cleanupCli = join(root, 'apps/core-server/dist/cleanup-orphan-accounts.mjs');
  const oldCreatedAt = new Date(Date.now() - 72 * 3600000);
  const cleanupCreate = async (username, old = true) => {
    const response = await internalCreate({ requestId: randomUUID(), username, password: 'cleanup-password-123' });
    assert.equal(response.status, 200, await response.clone().text());
    const account = await response.json();
    if (old)
      await authDb
        .collection('authAccounts')
        .updateOne({ _id: new ObjectId(account.accountId) }, { $set: { createdAt: oldCreatedAt } });
    return account.accountId;
  };
  const cleanupTarget = await cleanupCreate('cleanup-orphan');
  const explicitLink = await cleanupCreate('cleanup-explicit-link');
  const legacyLink = await cleanupCreate('cleanup-legacy-link');
  const recentTarget = await cleanupCreate('cleanup-recent', false);
  const missingTarget = new ObjectId().toHexString();
  await coreDb.collection('users').insertMany([
    {
      _id: new ObjectId(),
      createdAt: oldCreatedAt,
      updatedAt: oldCreatedAt,
      authIssuer: issuer,
      authSubject: 'explicit-link',
      authAccountId: new ObjectId(explicitLink),
      name: 'Linked inactive profile',
      status: 'deactivated',
      roleAssignments: [],
    },
    {
      _id: new ObjectId(),
      createdAt: oldCreatedAt,
      updatedAt: oldCreatedAt,
      authIssuer: issuer,
      authSubject: legacyLink.toUpperCase(),
      name: 'Legacy profile',
      status: 'active',
      roleAssignments: [],
    },
  ]);
  const paginationAccounts = Array.from({ length: 101 }, () => ({
    _id: new ObjectId(),
    status: 'active',
    createdAt: oldCreatedAt,
    updatedAt: oldCreatedAt,
  }));
  await authDb.collection('authAccounts').insertMany(paginationAccounts);
  assert.match(await runCli(coreDir, cleanupCli, ['--help', '--config', 'missing.json']), /Preview is the default/);
  assert.match(
    await runCli(
      coreDir,
      cleanupCli,
      ['--delete-account', cleanupTarget, '--operator', 'maintenance-test'],
      undefined,
      1,
    ),
    /provisioning-stopped/,
  );
  assert.match(
    await runCli(
      coreDir,
      cleanupCli,
      ['--delete-account', 'invalid', '--operator', 'maintenance-test', '--provisioning-stopped'],
      undefined,
      1,
    ),
    /hexadecimal/,
  );
  assert.match(await runCli(coreDir, cleanupCli, ['--min-age-hours', '0'], undefined, 1), /Minimum account age/);
  const beforePreview = await authDb.collection('authAccounts').countDocuments();
  const preview = JSON.parse(await runCli(coreDir, cleanupCli, []));
  assert.equal(preview.mode, 'preview');
  const row = (report, id) => report.accounts.find((item) => item.accountId === id);
  assert.equal(row(preview, cleanupTarget).status, 'candidate');
  assert.equal(row(preview, explicitLink).status, 'linked');
  assert.equal(row(preview, legacyLink).status, 'linked');
  assert.equal(row(preview, recentTarget).status, 'recent');
  assert.equal(row(preview, paginationAccounts.at(-1)._id.toHexString()).status, 'candidate');
  assert.equal(await authDb.collection('authAccounts').countDocuments(), beforePreview);
  const cleanup = JSON.parse(
    await runCli(coreDir, cleanupCli, [
      '--delete-account',
      cleanupTarget,
      '--delete-account',
      cleanupTarget,
      '--delete-account',
      explicitLink,
      '--delete-account',
      legacyLink,
      '--delete-account',
      recentTarget,
      '--delete-account',
      missingTarget,
      '--operator',
      'maintenance-test',
      '--provisioning-stopped',
    ]),
  );
  assert.equal(cleanup.accounts.length, 5);
  assert.equal(row(cleanup, cleanupTarget).status, 'deleted');
  assert.equal(row(cleanup, explicitLink).status, 'linked');
  assert.equal(row(cleanup, legacyLink).status, 'linked');
  assert.equal(row(cleanup, recentTarget).status, 'recent');
  assert.equal(row(cleanup, missingTarget).status, 'missing');
  assert.equal(await authDb.collection('authAccounts').countDocuments(), beforePreview - 1);
  const cleanupEvent = await authDb
    .collection('auditEvents')
    .findOne({ action: 'auth.account_deleted', 'target.id': cleanupTarget });
  assert.deepEqual(cleanupEvent.data, { reason: 'orphan_cleanup', operator: 'maintenance-test' });
  assert.equal(cleanupEvent.operationId, row(cleanup, cleanupTarget).operationId);
  const repeatedCleanup = JSON.parse(
    await runCli(coreDir, cleanupCli, [
      '--delete-account',
      cleanupTarget,
      '--operator',
      'maintenance-test',
      '--provisioning-stopped',
    ]),
  );
  assert.equal(row(repeatedCleanup, cleanupTarget).status, 'missing');
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_deleted', 'target.id': cleanupTarget }),
    1,
  );
  const failedTarget = paginationAccounts[0]._id.toHexString();
  await authDb.command({ collMod: 'auditEvents', validator: { action: { $ne: 'auth.account_deleted' } } });
  try {
    const failedCleanup = JSON.parse(
      await runCli(
        coreDir,
        cleanupCli,
        ['--delete-account', failedTarget, '--operator', 'maintenance-test', '--provisioning-stopped'],
        undefined,
        1,
      ),
    );
    assert.equal(row(failedCleanup, failedTarget).status, 'unconfirmed');
    assert.ok(await authDb.collection('authAccounts').findOne({ _id: new ObjectId(failedTarget) }));
  } finally {
    await authDb.command({ collMod: 'auditEvents', validator: {} });
  }

  await writeFile(join(coreDir, 'cleanup-proxy.json'), JSON.stringify({ ...coreConfig, authServiceURL: proxyURL }));
  dropDeleteResponse = true;
  const lostDelete = JSON.parse(
    await runCli(
      coreDir,
      cleanupCli,
      [
        '--config',
        'cleanup-proxy.json',
        '--delete-account',
        failedTarget,
        '--operator',
        'maintenance-test',
        '--provisioning-stopped',
      ],
      undefined,
      1,
    ),
  );
  assert.equal(row(lostDelete, failedTarget).status, 'unconfirmed');
  assert.equal(await authDb.collection('authAccounts').findOne({ _id: new ObjectId(failedTarget) }), null);
  const lostDeleteEvent = await authDb
    .collection('auditEvents')
    .findOne({ action: 'auth.account_deleted', 'target.id': failedTarget });
  assert.equal(lostDeleteEvent.operationId, row(lostDelete, failedTarget).operationId);
  assert.deepEqual(lostDeleteEvent.data, { reason: 'orphan_cleanup', operator: 'maintenance-test' });
  const inspectAfterLoss = JSON.parse(
    await runCli(coreDir, cleanupCli, [
      '--delete-account',
      failedTarget,
      '--operator',
      'maintenance-test',
      '--provisioning-stopped',
    ]),
  );
  assert.equal(row(inspectAfterLoss, failedTarget).status, 'missing');
  assert.equal(
    await authDb
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_deleted', 'target.id': failedTarget }),
    1,
  );

  assert.equal(refreshed.tokenType, 'Bearer');
  assert.ok(refreshed.expiresIn > 0);
}

test('auth/core provisioning audit recovery, authentication, permissions and session lifecycle', async () => {
  try {
    await main();
  } finally {
    for (const child of children.reverse()) {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await Promise.race([once(child, 'exit'), new Promise((resolveDelay) => setTimeout(resolveDelay, 5000))]);
        if (child.exitCode === null) child.kill('SIGKILL');
      }
    }
    for (const proxy of proxies)
      await new Promise((resolveClose, reject) => proxy.close((error) => (error ? reject(error) : resolveClose())));
    if (inspectionClient) {
      try {
        for (const name of ownedDatabases) await inspectionClient.db(name).dropDatabase();
      } finally {
        await inspectionClient.close();
      }
    }
    await rm(temp, { recursive: true, force: true });
  }
});
