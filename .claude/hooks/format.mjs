// Translate Claude Code's hook event to the shared formatter's input. Settings always pass --on explicitly.
import { runHook } from '../../scripts/agents/format-edited.mjs';

runHook((event) => ({
  cwd: event.cwd,
  sessionId: event.session_id,
  file: event.tool_input?.file_path,
  command: event.tool_input?.command,
}));
