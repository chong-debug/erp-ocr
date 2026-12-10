#!/bin/sh
# Take back the last data migration of a migration set's folder: its file, its test and its entry in the set's list.
# Only the last, and only one no release has: a migration in a release (a git tag holds the commit that added it) may
# have run somewhere, so it stays; write a new one instead. Run from anywhere in the repo:
#
#   remove-migration.sh [--set FOLDER] NAME|NUMBER
#
# NAME|NUMBER: the last migration (`0002-2026-10-30`, or `0002`), named to be sure it is the one meant. --set: needed
# only when the repo has more than one set (each `migrations/` folder with its index.ts).
set -eu

if [ "${1:-}" = --help ]; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

bin=$(cd "$(dirname "$0")" && pwd)
cd "$(git rev-parse --show-toplevel)"
. "$bin/migration-folders.sh"

folder=
if [ "${1:-}" = --set ]; then
  folder=${2:?--set needs a folder}
  shift 2
fi
if [ "$#" -ne 1 ]; then
  sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
if [ -z "$folder" ]; then
  folders=$(migration_folders)
  case "$folders" in
    '') echo 'Name the set with --set: none found' >&2; exit 2 ;;
    *'
'*) echo "Name the set with --set: $folders" >&2; exit 2 ;;
    *) folder=$folders ;;
  esac
fi

# Released: a tag holds the commit that added the last migration's file. A file not committed yet has no such commit.
last=$(
  for candidate in "$folder"/[0-9][0-9][0-9][0-9]-*.ts; do
    [ -f "$candidate" ] || continue
    case "$candidate" in *.test.ts) continue ;; esac
    printf '%s\n' "${candidate##*/}"
  done | LC_ALL=C sort | tail -n1
)
if [ -n "$last" ]; then
  added=
  if git rev-parse --verify HEAD >/dev/null 2>&1; then
    added=$(git log --format=%H --diff-filter=A -- "$folder/$last" | tail -n1)
  fi
  if [ -n "$added" ] && tags=$(git tag --contains "$added") && [ -n "$tags" ]; then
    first_tag=$(printf '%s\n' "$tags" | head -n1)
    echo "${last%.ts} is in a release ($first_tag…): it may have run somewhere, so it stays." >&2
    echo "Write a new migration instead." >&2
    exit 1
  fi
fi

node "$bin/../src/remove-cli.ts" "$folder" "$1"
