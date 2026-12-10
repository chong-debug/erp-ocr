// Reject references to local material in tracked text, including comments and fixture descriptions.
// Usage: scripts/check-docs.sh [--staged]
// Requires Node and Git. Default: tracked working-tree content; --staged: the complete Git index.
// Folder-management instructions may name the folders and their README indexes, but not material inside them.
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { staged: { type: 'boolean' }, help: { type: 'boolean' } } });
if (values.help) {
  console.log('Usage: scripts/check-docs.sh [--staged]\nCheck tracked text, or the Git index with --staged.');
  process.exit(0);
}

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
}

const root = git(['rev-parse', '--show-toplevel']);
if (root.status !== 0) throw new Error(root.stderr);
process.chdir(root.stdout.trimEnd());

const definitions = new Set(['scripts/check-docs.mjs', 'scripts/test/check-docs.test.mjs']);
const management = new Set(['AGENTS.md', 'docs/documentation.md']);
const folder = /\.(?:agent-work|user-references)(?![\w-])/;
const managementReference = /\.(?:agent-work|user-references)(?:[/\\]README\.md|[/\\])?(?![\w/\\-]|\.[\w.])/g;
const ignoreEntry = /^\/?\.(?:agent-work|user-references)(?:\/(?:\*\*)?)?$/;

const result = git([
  'grep',
  '--full-name',
  '--no-color',
  '-n',
  '-I',
  '-z',
  '-E',
  ...(values.staged ? ['--cached'] : []),
  '-e',
  '\\.(agent-work|user-references)([^a-zA-Z0-9_-]|$)',
  '--',
  '.',
]);
if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr);

let failures = 0;
let offset = 0;
while (offset < result.stdout.length) {
  // Git's -z separates filename and line number with NULs; the matching line ends with a newline.
  const nameEnd = result.stdout.indexOf('\0', offset);
  const numberEnd = result.stdout.indexOf('\0', nameEnd + 1);
  const lineEnd = result.stdout.indexOf('\n', numberEnd + 1);
  if (nameEnd < 0 || numberEnd < 0 || lineEnd < 0) throw new Error('Unexpected git grep output');
  const file = result.stdout.slice(offset, nameEnd);
  const number = result.stdout.slice(nameEnd + 1, numberEnd);
  const line = result.stdout.slice(numberEnd + 1, lineEnd);
  offset = lineEnd + 1;

  if (definitions.has(file)) continue;
  if ((file === '.gitignore' || file === '.dockerignore') && ignoreEntry.test(line.trim())) continue;
  if (management.has(file) && !folder.test(line.replace(managementReference, ''))) continue;
  console.error(`${file}:${number}: ${line.trim()}`);
  failures++;
}

if (failures) {
  console.error(
    `Documentation check failed (${failures} lines). Draft the needed material in root docs/ or the relevant component's documentation, then reference that committed document.`,
  );
  process.exitCode = 1;
} else {
  console.log(`Documentation references passed (${values.staged ? 'Git index' : 'tracked working tree'}).`);
}
