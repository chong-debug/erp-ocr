---
name: template-alignment
description: Compare a derived project with its template baseline, agree on an adoption plan, and apply accepted changes.
---

Use this skill to carry template improvements into a derived project. Follow that project's root `AGENTS.md` and preserve
its product-specific behavior and data. This skill is self-contained for older projects that lack the newer template
documentation.

## Rules

- The canonical template repository is `https://gitea.jig.com.hk/jig-software/monorepo-template.git`. Use
  `.template/derivation.json` to identify the template repository when present. The derived project's `origin` may select
  SSH or HTTPS transport for that canonical repository when it points to the same Gitea host; never take the template
  owner or repository path from the derived project's `origin`.
- `derivation.json` records original facts and must not be edited. `alignment.json` records the advancing baseline.
- Do not change Git remotes, stage files, commit, or push.
- Never put a username, password, access token, or credential-bearing URL in project metadata, commands, logs, or chat.
- Do not apply changes until the user approves the proposed plan. Do not advance the baseline until the user accepts the
  completed diff.

## Preflight

1. Confirm this is the derived project's Git root, its `HEAD` is committed, and its working tree is clean. If not, report
   the condition and stop before changing files.
2. Read `.template/derivation.json` and `.template/alignment.json` when present. Validate their `schemaVersion` and
   required fields; if a record is malformed or unsupported, stop and explain what needs repair.
3. Use the recorded `templateUrl` to identify the canonical template repository when available; otherwise use the
   canonical URL in this skill. Never infer the repository owner or path from the derived project's `origin`.

## Resolve template access

An explicit source URL or local repository path provided by the user takes precedence. Use it as given and do not
silently switch to a different repository. A local source must contain the baseline and target commits being compared;
inspect those commits, not uncommitted working-tree files.

Without an explicit source, inspect the derived project's `origin` only to select a transport when its host is
`gitea.jig.com.hk`. Recognize both `ssh://` URLs and SCP-style SSH remotes (`git@host:owner/repository.git`):

- For an SSH origin, use the canonical template path with the Gitea SSH transport
  (`ssh://git@gitea.jig.com.hk:2222/jig-software/monorepo-template.git`).
- For an HTTPS origin, use the canonical template path over HTTPS
  (`https://gitea.jig.com.hk/jig-software/monorepo-template.git`).
- For a missing or different-host origin, start with the recorded canonical URL, or the HTTPS canonical URL above when
  metadata is absent.

If the preferred canonical transport cannot resolve the repository, try the other canonical transport once. HTTPS means
TLS-protected HTTPS; never downgrade to plain HTTP. Never disable SSH host-key verification; if verification fails,
stop and report it instead of falling back automatically. For other connectivity or authentication failures, try the
alternate transport once. If both transports fail, report the errors and ask for an accessible HTTPS/SSH URL or local
checkout path. Do not loop on authentication errors.

Git may use the user's configured credential helper. If credentials are not available and the tool cannot expose a safe
interactive Git prompt, stop and tell the user to configure their credential helper or provide a local source path. Do
not ask the user to paste credentials into chat or place credentials in a command, URL, or project file. A Gitea access
token may be used as the HTTPS password when the account requires one.

## Recovering legacy metadata

Handle partial records without overwriting existing values:

- If both files exist, validate and use them.
- If only `derivation.json` exists, preserve it and initialize missing `alignment.json` from its `derivedFromCommit`.
- If only `alignment.json` exists, preserve its baseline and recover only the missing derivation record.
- If both are absent, recover both records.

To recover a missing derivation record, first look for a shared template commit in project history. Use the merge base
with the template history when one exists. Otherwise estimate the derivation date from hosting-service repository
creation metadata, if available, or from the project's earliest commit. For a date estimate, choose the newest commit
on the template default branch at or before that date. Treat the date as a clue, not proof of the initializer's run time.

Show the candidate's full hash, date, subject, evidence, and review link. For the canonical Gitea repository, construct
the web link as `https://gitea.jig.com.hk/jig-software/monorepo-template/commit/<hash>` regardless of the selected Git
transport. Ask the user to confirm the candidate and wait. If no plausible candidate exists, explain why and ask rather
than guessing.

After confirmation and while the working tree is clean, create only the missing records. A recovered derivation record
uses `schemaVersion: 1`, `templateUrl`, `derivedFromCommit`, `initializedAt: null`, and `recovery` with `method`,
`estimatedDerivationAt`, and `confirmedAt`. Set `estimatedDerivationAt` to null for an exact shared-history candidate.
A missing alignment record uses `schemaVersion: 1`, the confirmed candidate as `baselineCommit`, and
`lastAlignedAt: null`; if derivation already exists, use its `derivedFromCommit` as the baseline. The pre-commit hook
warns about staged changes to an existing `derivation.json`; it does not block them.

## Resolve the target and compare

Unless the user chooses another ref, resolve the newest default-branch commit from the selected source with
`git ls-remote --symref <source> HEAD`. This works with the selected remote URL or an explicit local repository path.
Show the branch/ref and full target hash. If it equals `baselineCommit`, report that no alignment is needed.

Inspect template history in a temporary checkout or fetch the required objects from the selected source without changing project remotes.
Confirm both baseline and target commits are available; stop if either cannot be resolved. Compare the template trees
at those commits, then inspect affected paths in the derived project. For each path, consider the baseline version, target
version, and current project version. Include added, changed, renamed, and deleted files; do not replace the derived tree
wholesale.

## Compare and agree on a plan

Present a concise report with:

- Safe-to-adopt changes and why they appear compatible.
- Conflicts or uncertain changes, the competing outcomes, and your recommendation for each.
- A concrete adoption plan: affected areas, intended changes, checks, and material risks.
- The target branch/ref and full commit hash.

Ask whether the user wants to proceed with that plan and how to resolve each conflict. Wait for clear choices before
editing. If the user declines or leaves a conflict undecided, make no alignment changes.

## Apply and finish

Apply only the approved plan, preserving project-specific behavior. Run checks required by the project's instructions
and relevant to the changes. Keep both metadata files unchanged while preparing the diff; present the changed files,
summary, conflicts resolved, and check results for review.

Only after the user accepts the completed diff, update `.template/alignment.json`: set `baselineCommit` to the selected
target and `lastAlignedAt` to the current UTC time. Never change `derivation.json`. If the user requests revisions, make
them and rerun relevant checks before asking for final acceptance. If the user declines, leave the baseline unchanged
and do not discard or reverse working-tree changes without explicit instruction.
