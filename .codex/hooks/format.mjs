// Translate Codex's hook event to the shared formatter's input. Hooks always pass --on explicitly.
import { runHook } from '../../scripts/agents/format-edited.mjs';

runHook((event) => ({
  cwd: event.cwd,
  sessionId: event.session_id,
  workdir: event.tool_input?.cwd ?? event.tool_input?.workdir,
  patch: event.tool_input?.command,
  command: event.tool_input?.command,
}));
