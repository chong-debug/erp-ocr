#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// Check tracked shell scripts with ShellCheck. Requires Git and ShellCheck.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const usage = `Usage: node scripts/check-shell.mjs [--staged] [--help]

Checks tracked shell scripts. With --staged, checks the shell script content in the Git index.
Requires Git and ShellCheck.
`;
let values;
try {
  ({ values } = parseArgs({
    args: process.argv.slice(2),
    options: { help: { type: 'boolean' }, staged: { type: 'boolean' } },
    allowPositionals: false,
  }));
} catch (error) {
  console.error(`${error.message}\n\n${usage}`);
  process.exit(2);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const staged = values.staged;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  return result;
}

const shellcheck = spawnSync('shellcheck', ['--version'], { cwd: root, encoding: 'utf8' });
if (shellcheck.error?.code === 'ENOENT') {
  console.error(
    'ShellCheck is required. Install it with `brew install shellcheck` on macOS or `sudo apt-get install shellcheck` on Debian.',
  );
  process.exit(1);
}
if (shellcheck.status !== 0) {
  process.stderr.write(shellcheck.stderr ?? 'ShellCheck could not be started.\n');
  process.exit(shellcheck.status ?? 1);
}

const pathspecs = ['*.sh', '*.bash', '*.bats', '.githooks/*'];
const gitArgs = staged
  ? ['diff', '--cached', '--name-only', '-z', '--no-renames', '--diff-filter=ACM', '--', ...pathspecs]
  : ['ls-files', '-z', '--', ...pathspecs];
const listing = run('git', gitArgs);
if (listing.status !== 0) {
  process.exit(listing.status ?? 1);
}
const files = listing.stdout.split('\0').filter(Boolean);
if (files.length === 0) process.exit(0);

let tempDir;
let lintFiles = files;
let status = 0;
try {
  if (staged) {
    tempDir = mkdtempSync(join(root, '.shellcheck-staged-'));
    lintFiles = [];
    for (const file of files) {
      const content = run('git', ['show', `:${file}`], { encoding: 'buffer' });
      if (content.status !== 0) {
        status = content.status ?? 1;
        break;
      }
      const snapshot = join(tempDir, file);
      mkdirSync(dirname(snapshot), { recursive: true });
      writeFileSync(snapshot, content.stdout);
      lintFiles.push(snapshot);
    }
  }

  if (status === 0) {
    const result = run('shellcheck', ['--severity=warning', '--format=gcc', ...lintFiles]);
    const tempPrefix = tempDir ? `${tempDir}${sep}` : undefined;
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    if (output) process.stdout.write(tempPrefix ? output.replaceAll(tempPrefix, '') : output);
    status = result.status ?? 1;
    if (status === 0) console.log(`ShellCheck passed (${files.length} script${files.length === 1 ? '' : 's'}).`);
  }
} finally {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}
process.exitCode = status;
