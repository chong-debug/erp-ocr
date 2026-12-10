#!/bin/sh
# Check every migration set of the git repo (each `migrations/` folder with its index.ts) against the rules for
# writing them (check.ts). Exits 1 with what each breaks. Run from anywhere in the repo:
#
#   check-migrations.sh [--forbid PREFIX]...
#
# --forbid: package prefixes a migration must not import. Default: this runner's own scope (e.g. `@acme/` for
# `@acme/migrate`), the monorepo's packages, which keep only the latest shapes.
set -eu

if [ "${1:-}" = --help ]; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

bin=$(cd "$(dirname "$0")" && pwd)
cd "$(git rev-parse --show-toplevel)"
. "$bin/migration-folders.sh"

folders=$(migration_folders)
if [ -z "$folders" ]; then
  echo "No migration sets found (no migrations/index.ts)." >&2
  exit 1
fi
old_ifs=$IFS
IFS=$(printf '\nx')
IFS=${IFS%x}
set -f
# Split the newline-delimited folder list while preserving spaces in each path.
# shellcheck disable=SC2086
set -- "$@" $folders
IFS=$old_ifs
node "$bin/../src/check-cli.ts" "$@"
