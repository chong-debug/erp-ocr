import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const devScript = join(repo, 'scripts/dev.sh');

function fixture(t, { tmuxState } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'template-dev restart-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  const infra = join(root, 'infra');
  mkdirSync(bin);
  for (const service of ['core-server', 'auth-server', 'migrator']) {
    const serviceDir = join(infra, service);
    mkdirSync(serviceDir, { recursive: true });
    writeFileSync(join(serviceDir, 'config.json'), JSON.stringify({ port: 3100 }));
  }

  const pnpmLog = join(root, 'pnpm.log');
  const pnpm = join(bin, 'pnpm');
  writeFileSync(
    pnpm,
    `#!/usr/bin/env bash
if [[ "\${1:-}" == --version ]]; then echo '12.0.0'; exit 0; fi
printf '%s\\n' "$*" >> "$FAKE_PNPM_LOG"
run_count=0
if [[ -f "$FAKE_PNPM_LOG" ]]; then run_count="$(wc -l < "$FAKE_PNPM_LOG")"; fi
printf 'fake app started\\n'
if [[ "\${FAKE_PNPM_SLEEP_FIRST:-0}" == 1 && "$run_count" == 1 ]]; then sleep 30; fi
exit "\${FAKE_PNPM_EXIT_CODE:-7}"
`,
  );
  chmodSync(pnpm, 0o755);

  const statePath = join(root, 'tmux.json');
  if (tmuxState) writeFileSync(statePath, JSON.stringify(tmuxState));
  const tmux = join(bin, 'tmux');
  writeFileSync(
    tmux,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const command = args.shift();
const statePath = process.env.FAKE_TMUX_STATE;
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { session: false, windows: [], commands: {} };
const option = (name) => args[args.indexOf(name) + 1];
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));

if (command === 'has-session') process.exit(state.session ? 0 : 1);
if (command === 'new-session' || command === 'new-window') {
  const name = option('-n');
  state.session = true;
  if (!state.windows.includes(name)) state.windows.push(name);
  state.commands[name] = args.slice(args.indexOf('env'));
  save();
  process.exit(0);
}
if (command === 'list-windows') {
  const format = option('-F');
  for (const [index, name] of state.windows.entries()) {
    console.log(format.includes('#{window_id}') ? name + '\\t@' + index : name);
  }
  process.exit(0);
}
if (command === 'display-message') { console.log('fixture-session-id'); process.exit(0); }
if (command === 'show-options') {
  console.log(args.at(-1) === 'status-left' ? '#S' : '20');
  process.exit(0);
}
if (command === 'set-option') process.exit(0);
if (command === 'kill-session') { state.session = false; state.windows = []; save(); process.exit(0); }
process.exit(2);
`,
  );
  chmodSync(tmux, 0o755);

  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    PROJECT_NAME: 'dev-test',
    INFRA_DIR: infra,
    CORE_PORT: '3100',
    AUTH_PORT: '3101',
    WEB_DEV_PORT: '5180',
    MONGO_PORT: '27017',
    FAKE_PNPM_LOG: pnpmLog,
    FAKE_TMUX_STATE: statePath,
  };

  return {
    env,
    pnpmLog,
    statePath,
    run(args, input) {
      return spawnSync('bash', [devScript, ...args], { env, input, encoding: 'utf8' });
    },
    runInteractive(args, input) {
      return new Promise((resolve) => {
        const child = spawn('bash', [devScript, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
        const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
        child.on('close', (status, signal) => {
          clearTimeout(timeout);
          resolve({ status, signal, stdout, stderr });
        });
        child.stdin.end(input);
      });
    },
    runWithCtrlC(args) {
      return new Promise((resolve) => {
        const child = spawn('bash', [devScript, ...args], {
          detached: true,
          env: { ...env, FAKE_PNPM_SLEEP_FIRST: '1' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let appInterrupted = false;
        let promptInterrupted = false;
        child.stdout.setEncoding('utf8').on('data', (chunk) => {
          stdout += chunk;
          if (!appInterrupted && stdout.includes('fake app started')) {
            appInterrupted = true;
            process.kill(-child.pid, 'SIGINT');
          }
          if (!promptInterrupted && stdout.includes('Press Enter to restart core')) {
            promptInterrupted = true;
            process.kill(-child.pid, 'SIGINT');
          }
        });
        child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
        const timeout = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 5000);
        child.on('close', (status, signal) => {
          clearTimeout(timeout);
          resolve({ status, signal, stdout, stderr });
        });
      });
    },
    readState() {
      return JSON.parse(readFileSync(statePath, 'utf8'));
    },
  };
}

void test('loop waits for Enter before restarting a stopped app; run remains foreground-only', async (t) => {
  const f = fixture(t);
  const loop = await f.runInteractive(['loop', 'core'], '\n');
  assert.equal(loop.status, 0, loop.stderr);
  assert.match(loop.stdout, /core exited with status 7/);
  assert.equal(readFileSync(f.pnpmLog, 'utf8').trim().split('\n').length, 2);

  rmSync(f.pnpmLog);
  const run = f.run(['run', 'core']);
  assert.equal(run.status, 7);
  assert.doesNotMatch(run.stdout, /Press Enter to restart/);
  assert.equal(readFileSync(f.pnpmLog, 'utf8').trim().split('\n').length, 1);
});

void test('loop returns to a restart prompt after Ctrl+C and closes on a second Ctrl+C', async (t) => {
  const f = fixture(t);
  const result = await f.runWithCtrlC(['loop', 'core']);
  assert.equal(result.status, 0, JSON.stringify(result));
  assert.match(result.stdout, /core stopped by Ctrl\+C\./);
  assert.equal(readFileSync(f.pnpmLog, 'utf8').trim().split('\n').length, 1);
});

void test('up recreates missing app windows in an existing session without duplicating live windows', (t) => {
  const f = fixture(t, { tmuxState: { session: true, windows: ['core', 'web'], commands: {} } });
  const result = f.run(['up']);
  assert.equal(result.status, 0, result.stderr);

  const state = f.readState();
  assert.deepEqual(state.windows, ['core', 'web', 'auth', 'core-worker', 'auth-worker', 'help']);
  for (const app of ['auth', 'core-worker', 'auth-worker']) {
    assert.deepEqual(state.commands[app].slice(-3), [devScript, 'loop', app]);
  }
  assert.equal(state.commands.web, undefined);
});

void test('up starts a new session with restartable app windows', (t) => {
  const f = fixture(t);
  const result = f.run(['up']);
  assert.equal(result.status, 0, result.stderr);

  const state = f.readState();
  assert.equal(state.session, true);
  assert.deepEqual(state.windows, ['core', 'auth', 'core-worker', 'auth-worker', 'web', 'help']);
  assert.deepEqual(state.commands.core.slice(-3), [devScript, 'loop', 'core']);
});

void test('down reports the session and windows it closes', (t) => {
  const f = fixture(t, {
    tmuxState: { session: true, windows: ['core', 'auth', 'core-worker', 'auth-worker', 'web', 'help'], commands: {} },
  });
  const result = f.run(['down']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Stopped development session "dev-test-dev"; closed windows: core, auth, core-worker, auth-worker, web, help\./,
  );
  assert.equal(f.readState().session, false);
  assert.deepEqual(f.readState().windows, []);
});

void test('down reports when no development session is running', (t) => {
  const f = fixture(t);
  const result = f.run(['down']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Development session "dev-test-dev" is not running; nothing to clean up\./);
});

void test('a host service can be registered through the data file alone', (t) => {
  const f = fixture(t);
  const checkout = mkdtempSync(join(tmpdir(), 'template-dev-service-'));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const init = spawnSync('git', ['init', '-q', checkout], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  for (const folder of ['scripts', 'deploy/dev', 'worker']) mkdirSync(join(checkout, folder), { recursive: true });
  for (const file of ['scripts/dev.sh', 'scripts/dev-services.mjs', 'deploy/dev/env.sh']) {
    copyFileSync(join(repo, file), join(checkout, file));
  }
  writeFileSync(
    join(checkout, 'deploy/dev/services.json'),
    JSON.stringify({
      setupFiles: ['missing-config.json'],
      services: {
        'python-worker': {
          command: ['node', 'worker.mjs'],
          cwd: 'worker',
          env: { SOCKET_PATH: '${INFRA_DIR}/worker.sock' },
          label: 'Python RPC',
          up: true,
        },
        other: { command: ['true'], label: 'Other service', up: true },
      },
    }),
  );
  writeFileSync(
    join(checkout, 'worker/worker.mjs'),
    'console.log(JSON.stringify([process.env.SOCKET_PATH, ...process.argv.slice(2)])); process.exitCode = 9;\n',
  );
  const script = join(checkout, 'scripts/dev.sh');
  const run = spawnSync('sh', [script, 'run', 'python-worker', 'two words', '$(exit 99)', '--flag'], {
    env: f.env,
    encoding: 'utf8',
  });
  assert.equal(run.status, 9, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [join(f.env.INFRA_DIR, 'worker.sock'), 'two words', '$(exit 99)', '--flag']);

  const up = spawnSync('sh', [script, 'up'], { env: f.env, encoding: 'utf8' });
  assert.equal(up.status, 0, up.stderr);
  assert.deepEqual(f.readState().windows, ['Python RPC', 'Other service', 'help']);
  assert.deepEqual(f.readState().commands['Python RPC'].slice(-3), [script, 'loop', 'python-worker']);
  assert.equal(spawnSync('sh', [script, 'up'], { env: f.env }).status, 0);
  assert.deepEqual(f.readState().windows, ['Python RPC', 'Other service', 'help']);
});

void test('migrate uses its default action only without arguments and stays outside the restart loop', (t) => {
  const f = fixture(t);
  assert.equal(f.run(['run', 'migrate']).status, 7);
  assert.equal(f.run(['run', 'migrate', 'status']).status, 7);
  assert.equal(
    readFileSync(f.pnpmLog, 'utf8'),
    '--filter ./apps/migrator migrate run\n--filter ./apps/migrator migrate status\n',
  );
  const loop = f.run(['loop', 'migrate']);
  assert.equal(loop.status, 1);
  assert.match(loop.stderr, /use scripts\/dev\.sh run migrate for this one-off task/);
});
