#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const root = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout.trim();
process.chdir(root);

function run(command, args, options = {}) {
  return spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
}

function check(command, args, message) {
  const result = run(command, args);
  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (message) console.error(message);
    process.exit(result.status ?? 1);
  }
}

run('scripts/warn-template-derivation.sh', []);
check('pnpm', ['--silent', 'check:docs', '--staged']);

const migrationChanges = run('git', ['diff', '--cached', '--name-only', '-z']);
if (migrationChanges.stdout.split('\0').some((file) => file.includes('/migrations/'))) {
  check(
    'pnpm',
    ['--silent', 'check:migrations'],
    'pre-commit: fix the migrations above (docs/migrations.md, "Writing them").',
  );
}
check('scripts/check-shell.sh', ['--staged']);

const numstat = run('git', ['diff', '--cached', '--numstat', '-z', '--no-renames', '--diff-filter=ACM']);
const files = numstat.stdout
  .split('\0')
  .filter(Boolean)
  .flatMap((entry) => {
    const first = entry.indexOf('\t');
    const second = entry.indexOf('\t', first + 1);
    return first >= 0 && second >= 0 && entry.slice(0, first) !== '-' ? [entry.slice(second + 1)] : [];
  });
if (files.length === 0) process.exit(0);

const partial = new Set(run('git', ['diff', '--name-only', '-z']).stdout.split('\0').filter(Boolean));
const oxfmt = join(root, 'node_modules/.bin/oxfmt');
const temp = mkdtempSync(join(tmpdir(), 'pre-commit-'));
const unformatted = [];
const dockerfiles = [];
const inPlace = [];
process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
try {
  for (const file of files) {
    if (basename(file).startsWith('Dockerfile')) {
      const target = partial.has(file) ? join(temp, 'Dockerfile') : file;
      if (partial.has(file)) writeFileSync(target, run('git', ['show', `:${file}`], { encoding: 'buffer' }).stdout);
      const formatted = run(join(root, 'scripts/format-dockerfiles.sh'), ['--check', target], { encoding: 'buffer' });
      if (formatted.status !== 0) dockerfiles.push(file);
    } else if (partial.has(file)) {
      const staged = run('git', ['show', `:${file}`], { encoding: 'buffer' }).stdout;
      const formatted = run(oxfmt, ['--stdin-filepath', file], { input: staged, encoding: 'buffer' });
      if (formatted.status === 0) {
        if (!staged.equals(formatted.stdout)) unformatted.push(file);
      } else if (!formatted.stderr.toString().includes('Unsupported file type')) {
        console.error(`pre-commit: oxfmt cannot format ${file}:`);
        process.stderr.write(formatted.stderr);
        unformatted.push(file);
      }
    } else {
      inPlace.push(file);
    }
  }

  if (inPlace.length > 0) {
    const result = run(oxfmt, ['--list-different', '--no-error-on-unmatched-pattern', ...inPlace]);
    const wanted = new Set(inPlace);
    for (const file of result.stdout.split('\n')) if (wanted.has(file)) unformatted.push(file);
    if ((result.status ?? 1) > 1) {
      console.error('pre-commit: oxfmt failed:');
      process.stderr.write(result.stderr);
      if (unformatted.length === 0) process.exit(1);
    }
  }

  if (unformatted.length === 0 && dockerfiles.length === 0) process.exit(0);
  console.error('pre-commit: staged files are not formatted. Format them, then git add them again:');
  for (const file of unformatted) console.error(`  pnpm exec oxfmt ${JSON.stringify(file)}`);
  for (const file of dockerfiles) console.error(`  pnpm format:docker ${JSON.stringify(file)}`);
  process.exit(1);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
