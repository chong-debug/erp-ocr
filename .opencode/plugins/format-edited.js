// Formats the files opencode edits, with the shared script the other agents use (.claude/settings.json,
// .codex/hooks.json): scripts/agents/format-edited.mjs. Successful edit tools record paths with their session id;
// session.idle flushes that session, and Bash flushes before staging or committing.
//
// opencode's hooks are in-process plugins (not shell commands with a JSON stdin like Claude's and Codex's), so this
// bridge runs the script as a child process and passes the event data on stdin in the shape the script expects.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const script = join(import.meta.dirname, '../../scripts/agents/format-edited.mjs');

export const FormatEdited = async ({ directory }) => {
  const run = (args, input) => {
    // In a standalone OpenCode install process.execPath is OpenCode itself, not a script runtime.
    const result = spawnSync('node', [script, ...args], {
      input: JSON.stringify({ cwd: directory, ...input }),
      encoding: 'utf8',
    });
    if (result.stderr?.trim()) console.error(result.stderr.trim());
    if (result.error) console.error(`format hook: ${result.error.message}`);
    else if (result.status !== 0) console.error(`format hook: node exited with ${result.status ?? result.signal}`);
  };
  return {
    'tool.execute.before': async ({ tool, sessionID }, { args }) => {
      if (tool === 'bash') {
        run(['--on', 'command'], { sessionId: sessionID, command: args.command });
      }
    },
    'tool.execute.after': async ({ tool, sessionID, args }) => {
      if (tool === 'edit' || tool === 'write') {
        run(['--on', 'edit'], { sessionId: sessionID, file: args.filePath });
      } else if (tool === 'apply_patch' || tool === 'bash') {
        run(['--on', 'patch'], {
          sessionId: sessionID,
          patch: tool === 'apply_patch' ? args.patchText : args.command,
          workdir: args.workdir,
        });
      }
    },
    event: async ({ event }) => {
      if (event.type === 'session.idle') run(['--on', 'end'], { sessionId: event.properties.sessionID });
    },
  };
};
