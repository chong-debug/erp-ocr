#!/usr/bin/env node
// Format files recorded by agent adapters, with oxfmt or scripts/format-dockerfiles.sh for Dockerfiles.
// Usage: node scripts/agents/format-edited.mjs --on edit|patch|command|end
// Needs Node, Git and the repo's installed devDependencies. Reads JSON on stdin:
// { cwd, sessionId, workdir?, file?, patch?, command? }. Relative paths use cwd/workdir.
//
// edit/patch only record paths. end flushes once at reply end; command flushes before git add/commit.
// Delaying formatting avoids changing files under an agent between edits. Shell writes are not tracked unless
// they contain an apply_patch envelope. Errors are reported without blocking the agent's next action.
// Agent-specific adapters can import runHook to normalize their event before the shared logic runs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export function runHook(normalizeInput = (input) => input) {
  try {
    const { values } = parseArgs({ options: { on: { type: 'string' } } });
    const mode = values.on;
    if (!['edit', 'patch', 'command', 'end'].includes(mode)) {
      throw new Error('pass --on edit|patch|command|end');
    }
    const input = normalizeInput(JSON.parse(readFileSync(0, 'utf8')));
    if (!input.sessionId) throw new Error('sessionId is required');
    const sessionCwd = input.cwd ?? process.cwd();
    const cwd = resolve(sessionCwd, input.workdir ?? '.');
    // Resolve the checkout from the session cwd, even when a tool's workdir points outside it.
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: sessionCwd, encoding: 'utf8' }).trim();
    const key = createHash('sha256').update(root).update('\0').update(input.sessionId).digest('hex');
    const list = join(tmpdir(), `agent-format-${key}.txt`);

    function record(path) {
      if (!path) return;
      const file = resolve(cwd, path);
      const fromRoot = relative(root, file);
      if (fromRoot && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)) {
        appendFileSync(list, `${file}\n`);
      }
    }

    function formatRecorded() {
      if (!existsSync(list)) return;
      const files = [...new Set(readFileSync(list, 'utf8').split('\n'))].filter((file) => file && existsSync(file));
      rmSync(list);
      const dockerfiles = files.filter((file) => basename(file).startsWith('Dockerfile'));
      const others = files.filter((file) => !dockerfiles.includes(file));
      const run = (command, args) => {
        try {
          execFileSync(command, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
        } catch {
          console.error(`format hook: ${command} ${args.join(' ')} failed`);
        }
      };
      if (dockerfiles.length > 0) run(join(root, 'scripts/format-dockerfiles.sh'), dockerfiles);
      if (others.length > 0) run(join(root, 'node_modules/.bin/oxfmt'), ['--no-error-on-unmatched-pattern', ...others]);
    }

    if (mode === 'edit') record(input.file);
    else if (mode === 'patch') {
      const re = /\*\*\* (?:Add File|Update File|Delete File|Move to): ([^\r\n]+)/g;
      for (const match of (input.patch ?? '').matchAll(re)) record(match[1]);
    } else if (mode === 'command') {
      if (/\bgit\b.*\b(add|commit)\b/s.test(input.command ?? '')) formatRecorded();
    } else formatRecorded();
  } catch (error) {
    console.error(`format hook: ${error.message}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) runHook();
