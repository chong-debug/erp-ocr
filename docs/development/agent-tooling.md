# Agent tooling

## Shared instructions

Root `AGENTS.md` is the canonical project-wide instruction set. App instructions add code-specific rules without
duplicating root policy or assigning an app to a permanent session. Read all instructions relevant to a cross-package
task. Claude Code imports its adjacent `AGENTS.md`; other tools use their own instruction discovery mechanism because
import syntax is tool-specific.

Keep personal settings, credentials, model choices and permissions in the developer's home configuration. Project
tooling must not grant permissions on the developer's behalf.

## Project skills

Project skills have one maintained copy under `.agents/skills/`. Codex and OpenCode discover that location; Claude Code
discovers per-skill relative symlinks under `.claude/skills/`. Keep symlinks relative and commit them with their
targets. Checkouts must preserve Git symlinks for Claude Code discovery.

See [Windows and WSL skill setup](agent-skills-windows.md) for platform requirements and verification.

| Skill                     | Purpose                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `discover-project`        | Investigate evidence and interview the user to clarify a product, migration or feature.           |
| `draft-project-spec`      | Synthesize the discussion into a concise specification and first implementation plan for review.  |
| `template-alignment`      | Compare a derived project with its recorded template baseline and plan or apply accepted updates. |
| `document-quality-review` | Review documents against the central writing guide and suggest specific improvements.             |

The discovery and specification skills follow [project discovery](project-discovery.md), which owns their shared
workflow and review boundary. Keep skill instructions portable: standard name/description frontmatter, repository-root
document paths and no assumed agent-specific tools. Changes to the discovery workflow belong in that document;
interview and synthesis techniques belong in their corresponding skills. No separate OpenCode copy is needed.

## Formatter adapters

The shared formatter records changed files by checkout and agent session, then runs oxfmt or the Dockerfile formatter
before staging/committing and when the agent session ends. It never edits files outside the checkout. Project adapters
are thin event and path translators:

| Agent       | Adapter                                             | Events                                  |
| ----------- | --------------------------------------------------- | --------------------------------------- |
| Claude Code | `.claude/settings.json`, `.claude/hooks/format.mjs` | edit, before Git add/commit, end        |
| Codex       | `.codex/hooks.json`, `.codex/hooks/format.mjs`      | patch, before Git add/commit, end       |
| OpenCode    | `.opencode/plugins/format-edited.js`                | edit/patch, before Git add/commit, idle |

`pnpm install` configures `.githooks/pre-commit` as this checkout's Git hooks path. The hook checks staged shell lint,
formatting, documentation references and changed migrations; it warns about changes to template derivation metadata.
It does not format files or grant tool permissions. Run `pnpm format` or `pnpm format:docker` to format manually.
