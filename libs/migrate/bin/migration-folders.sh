#!/bin/sh
# The migration sets of the git repo the current folder is in: every folder with a `migrations/index.ts`, one per
# line, relative to the repo root. Untracked folders count, so a new set is found before its first commit. Sourced by
# check-migrations.sh and new-migration.sh:
#
#   . migration-folders.sh; migration_folders
migration_folders() {
  git ls-files --cached --others --exclude-standard -- ':(glob)**/migrations/index.ts' |
    while IFS= read -r file; do dirname "$file"; done | sort -u
}
