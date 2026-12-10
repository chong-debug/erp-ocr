#!/bin/sh
# Start a new data migration, dated today, in a migration set's folder: its file and its test beside it, from this
# package's templates, and its entry in the set's list (index.ts). Run from anywhere in the repo:
#
#   new-migration.sh [--set FOLDER] [--name KEY] [--test-db FILE]
#
# Named NNNN-YYYY-MM-DD; what it does goes in the comment at its top. --set: needed when the repo has more than one set
# (each `migrations/` folder with its index.ts), or to start a new one: a folder without index.ts gets one, with TODOs.
# --name: that new set's key (default: the name of the folder above, `main` for main/migrations). --test-db: what its
# test opens the database with (default: test/testDb.ts of the folder's package).
set -eu

if [ "${1:-}" = --help ]; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

bin=$(cd "$(dirname "$0")" && pwd)
cd "$(git rev-parse --show-toplevel)"
. "$bin/migration-folders.sh"

folder=
test_db=
name=
has_test_db=0
has_name=0
while :; do
  case ${1:-} in
    --set) folder=${2:?--set needs a folder} ;;
    --test-db) test_db=${2:?--test-db needs a file}; has_test_db=1 ;;
    --name) name=${2:?--name needs a key}; has_name=1 ;;
    *) break ;;
  esac
  shift 2
done
if [ "$#" -ne 0 ]; then
  sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
if [ -z "$folder" ]; then
  folders=$(migration_folders)
  case "$folders" in
    '')
      echo "No migration set yet: start one with --set path/to/migrations" >&2
      exit 2
      ;;
    *'
'*)
      echo "Name the set with --set: $folders" >&2
      exit 2
      ;;
    *) folder=$folders ;;
  esac
fi

set --
if [ "$has_test_db" -eq 1 ]; then set -- "$@" --test-db "$test_db"; fi
if [ "$has_name" -eq 1 ]; then set -- "$@" --name "$name"; fi
exec node "$bin/../src/new-cli.ts" "$@" "$folder"
