# Template alignment

The `template-alignment` skill compares a derived project with the newest commit on the template's default branch, unless
the user selects another ref. It preserves project-specific behavior and never commits or pushes.

## Metadata files

The initializer records the source revision before editing files or resetting Git history. It requires a committed
`HEAD` and writes these files under `.template/`:

### `derivation.json`

Treat this record as immutable. The pre-commit hook warns about staged edits or deletion after its first commit, but does
not block them.

| Field                            | Meaning                                                                     |
| -------------------------------- | --------------------------------------------------------------------------- |
| `schemaVersion`                  | Record format version (`1`).                                                |
| `templateUrl`                    | Canonical template repository URL, without credentials.                     |
| `derivedFromCommit`              | Template commit used to create the project.                                 |
| `initializedAt`                  | Actual UTC initialization time; `null` when recovered for a legacy project. |
| `recovery`                       | Optional legacy recovery evidence object.                                   |
| `recovery.method`                | `shared-history`, `repository-created-at`, or `earliest-project-commit`.    |
| `recovery.estimatedDerivationAt` | Estimated UTC date; `null` when shared history identifies the commit.       |
| `recovery.confirmedAt`           | UTC time the user confirmed the recovered commit.                           |

### `alignment.json`

The skill updates this record only after the user accepts an alignment.

| Field            | Meaning                                                     |
| ---------------- | ----------------------------------------------------------- |
| `schemaVersion`  | Record format version (`1`).                                |
| `baselineCommit` | Template commit used for the next comparison.               |
| `lastAlignedAt`  | UTC time of the last accepted alignment; `null` before one. |

## Source access

The recorded URL identifies the template repository; it does not prescribe the only access transport. For a derived
project whose `origin` is on the same Gitea host, alignment uses its SSH or HTTPS transport with the canonical template
repository path. Otherwise it starts with the recorded URL, or HTTPS when recovering missing metadata. On ordinary
connectivity or authentication failure, it tries the other canonical transport once. SSH host-key verification failure
stops immediately. Users may provide an explicit HTTPS/SSH URL or local template checkout; local sources must contain
the exact baseline and target commits. Git credential helpers handle HTTPS credentials. Never store credentials in
provenance metadata or ask users to paste them into chat. Alignment stops with an actionable error when no source can
provide the required commits.

## Review workflow

For a legacy project, the skill looks for shared template history, then hosting-service creation time, then the earliest
project commit date. It shows the candidate commit and evidence and asks the user to confirm before writing metadata.
Recovered records leave `initializedAt` null.

Before editing, the skill reports safe changes with reasons, conflicts with choices, and a proposed adoption plan. It
asks whether to proceed and how to resolve conflicts. After applying approved changes and running relevant checks, it
presents the diff. Only after the user accepts does it advance `baselineCommit` and `lastAlignedAt`; it leaves
`derivation.json` unchanged.

See the [README setup instructions](../../README.md#template-alignment) for older projects and [agent tooling](agent-tooling.md#project-skills)
for skill discovery conventions.
