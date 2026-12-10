# Documentation standards

## Ownership

| Kind of knowledge                                      | Destination                       |
| ------------------------------------------------------ | --------------------------------- |
| Stable rules for agents                                | Root or app `AGENTS.md`           |
| Cross-project architecture and decisions               | Root `docs/`                      |
| Component-specific usage and design                    | Component README or documentation |
| Project-specific permission, event and job inventories | `docs/inventory/`                 |
| User-owned inputs                                      | `.user-references/`               |
| Agent-generated plans, handoffs and machine facts      | `.agent-work/`                    |

The two local folders are ignored, including their README indexes, and excluded from Docker contexts. They live in the
main checkout and are shared by worktrees. Find them using the parent of
`git rev-parse --path-format=absolute --git-common-dir`, separately for every repository involved.

- Consult user material without modifying, moving or deleting it unless asked.
- Consult `.user-references/README.md` to locate supplied material. Preserve that material and its organization unless
  the user authorizes changes. Missing supplied material is not permission to invent its contents.

- Create `.agent-work/` and its README index when needed; do not commit placeholder indexes.
- Maintain `.agent-work/README.md` as the index of task-based notes. Keep one concise handoff per active reviewable unit,
  named for that unit and about 20–40 lines. Include its objective and review boundary, settled decisions, completed work,
  verification, remaining blockers and exact next action. Link to durable project docs instead of repeating them; omit
  completed history from earlier units. Do not copy historical notes from another project.

Keep each handoff until its unit is committed; do not delete it merely because work is complete, abandoned or
superseded. After commit, tell the user the handoff is stale and ask for explicit consent before deleting it and removing
its index entry. If consent is not given, retain the handoff and update its status or next action. Keep separate machine
facts only while they are current and useful; recheck them before relying on them.

## Writing and structure

Write for busy readers who want to find an answer or action quickly.

- Lead with the answer, decision or action. Give each paragraph one job and state each idea once; remove paraphrases,
  repeated conclusions and background the reader does not need.
- Use precise technical terms when they are the clearest terms. Explain unfamiliar terms when the intended reader needs
  them; otherwise prefer common, direct words and short sentences.
- Make instructions easy to find and follow. Put actions in steps or imperative bullets. Keep rationale and background
  in separate sentences or a clearly named section, and include them only when they explain a decision or consequence.
- Use headings that describe the question or task a section answers. Prefer lists for steps and related points, and
  tables for compact comparisons or lookups.
- Give each fact one canonical home. Before adding a document, section or cross-reference, check whether an existing
  document already owns the subject. Keep related guidance together; avoid splitting a small topic across documents or
  making readers follow a chain of links. Link directly to the source of implementation details that change with code.
- Include enough context for a committed document to make sense on its own. Do not repeat implementation details that
  belong in code, contracts or another canonical document.

Before finishing a documentation change, check that it answers its intended question, uses direct language, avoids
repetition, separates actions from explanation, and belongs in the chosen document. Use the `document-quality-review`
skill when asked to review document quality.

## Recording lasting knowledge

Record settled decisions in documentation in the same reviewed unit as the implementation. Explain principles,
responsibilities, technology choices, supported capabilities and how to use the component. Keep temporary plans and
task chronology in handoffs.

- Include internal detail only when a reader needs it to understand a durable decision, constraint or operational
  action. Explain the reason and consequence; omit method walkthroughs, call sequences and branch-by-branch behavior.
- Let source code and typed contracts own implementation and payload details. Link to them instead of reproducing
  validation rules or response fields. Keep permission, endpoint and page inventories separate from conceptual documents.
- Before adding a paragraph, identify the question it answers or the decision/action it supports. If it only repeats
  what the code does, omit it.
- Keep committed documentation, comments and fixture descriptions self-contained. When supplied material informs a
  change, write a self-contained explanation in root `docs/` or the component's documentation, preserve the input, and
  reference the committed explanation.

## Reference checker

`pnpm check:docs` checks Git-tracked working-tree text, including source comments and fixtures.
`pnpm check:docs --staged` checks the complete Git index independently of unstaged edits. Untracked files enter the
check once staged. Neither command edits files. The checker rejects references to local task notes and supplied
material so committed files remain self-contained.

Only root `AGENTS.md` and this document may name the local folders and their README indexes for folder management.
Ignore entries and the checker's definitions/tests have narrow exceptions. Management instructions cannot point to
individual files inside the folders. Review still needs to judge explanation completeness, documentation freshness,
and whether the change records all settled decisions.
