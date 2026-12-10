import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { MongoClient, ObjectId } = createRequire(join(root, 'apps/core-server/package.json'))('mongodb');

for (const app of ['core-server', 'auth-server']) {
  test(`${app} production worker owns retention without starting HTTP and exposes recovery commands`, async (t) => {
    const mongo = await MongoClient.connect(process.env.TEST_MONGO_URL);
    const db = mongo.db(`template-worker-test-${new ObjectId().toHexString()}`);
    const temp = await mkdtemp(join(tmpdir(), 'template-worker-'));
    const children = [];
    t.after(async () => {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGTERM');
          const exited = once(child, 'exit');
          const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
          try {
            await exited;
          } finally {
            clearTimeout(timeout);
          }
        }
      }
      await db.dropDatabase();
      await mongo.close();
      await rm(temp, { recursive: true, force: true });
    });
    await mkdir(join(temp, 'volumes'));
    const occupied = createServer();
    occupied.listen(0, '127.0.0.1');
    await once(occupied, 'listening');
    t.after(() => new Promise((resolve) => occupied.close(resolve)));
    const configuration = {
      port: occupied.address().port,
      databaseURL: process.env.TEST_MONGO_URL,
      databaseName: db.databaseName,
      jobs: { pollIntervalMS: 100 },
      auditRetention: { days: 1, schedule: { kind: 'interval', everyMS: 1000 }, batchSize: 1 },
      printLogLevel: 'info',
    };
    await writeFile(join(temp, 'volumes/config.json'), JSON.stringify(configuration));
    const names = app === 'core-server' ? ['auditEvents', 'authorizationAuditEvents'] : ['auditEvents'];
    for (const name of names)
      await db
        .collection(name)
        .insertMany([{ recordedAt: new Date(Date.now() - 10 * 86_400_000) }, { recordedAt: new Date() }]);
    const executable = join(root, 'apps', app, 'dist/worker.mjs');
    function start(args = []) {
      const child = spawn(process.execPath, [executable, ...args], { cwd: temp, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      let output = '';
      for (const stream of [child.stdout, child.stderr])
        stream.on('data', (chunk) => {
          output += chunk;
        });
      return { child, output: () => output };
    }
    async function waitFor(instance, ready, timeoutMS = 15_000) {
      const deadline = Date.now() + timeoutMS;
      while (true) {
        assert.equal(instance.child.exitCode, null, instance.output());
        assert.equal(instance.child.signalCode, null, instance.output());
        if (await ready()) return;
        assert.ok(Date.now() < deadline, instance.output());
        await delay(25);
      }
    }
    const worker = start();
    // Readiness and the first deletion can occur in either order; wait for every collection's cleanup to finish.
    await waitFor(worker, async () => {
      if (!/Worker ready/.test(worker.output()) || !/Audit retention completed/.test(worker.output())) return false;
      const counts = await Promise.all(names.map((name) => db.collection(name).countDocuments()));
      return counts.every((count) => count === 1);
    });
    const status = start(['--status']);
    const [code] = await once(status.child, 'close');
    assert.equal(code, 0, status.output());
    assert.match(status.output(), /audit.retention.v1/);
    worker.child.kill('SIGTERM');
    const [stopCode] = await once(worker.child, 'exit');
    assert.equal(stopCode, 0, worker.output());
    const failedId = new ObjectId();
    await db.collection('_jobs').insertOne({
      _id: failedId,
      name: 'test.failed.v1',
      data: { key: 'failed' },
      type: 'normal',
      failCount: 5,
      failedAt: new Date(),
      lockedAt: null,
      nextRunAt: null,
    });
    const retry = start(['--retry-job', failedId.toHexString()]);
    assert.equal((await once(retry.child, 'close'))[0], 0, retry.output());
    assert.equal((await db.collection('_jobs').findOne({ _id: failedId })).failCount, 5);
    assert.ok((await db.collection('_jobs').findOne({ _id: failedId })).nextRunAt instanceof Date);
    const receiptId = new ObjectId();
    await db.collection('_jobOutbox').insertOne({
      _id: receiptId,
      name: 'test.failed.v1',
      payload: {},
      runAt: new Date(),
      attempts: 10,
      failedAt: new Date(),
      nextAttemptAt: new Date(),
    });
    const outboxRetry = start(['--retry-outbox', receiptId.toHexString()]);
    assert.equal((await once(outboxRetry.child, 'close'))[0], 0, outboxRetry.output());
    const collections = await db.listCollections({}, { nameOnly: true }).toArray();
    assert.ok(
      collections.every(({ name }) => names.includes(name) || name.startsWith('_')),
      JSON.stringify(collections),
    );
    // Disabling retention must disable a previously persisted schedule on the next worker start.
    delete configuration.auditRetention.days;
    await writeFile(join(temp, 'volumes/config.json'), JSON.stringify(configuration));
    const disabled = start();
    await waitFor(
      disabled,
      async () =>
        /Worker ready/.test(disabled.output()) &&
        (await db.collection('_jobs').findOne({ name: 'audit.retention.v1' }))?.disabled === true,
    );
    const old = { recordedAt: new Date(Date.now() - 10 * 86_400_000) };
    await db.collection('auditEvents').insertOne(old);
    await delay(1200);
    assert.equal(await db.collection('auditEvents').countDocuments(), 2);
  });
}
