#!/bin/sh
# Run the repository tooling's JavaScript tests with Node's built-in test runner.
# Discovers every *.test.js, *.test.mjs and *.test.cjs file recursively under scripts/test/.
#
# Usage: scripts/test-scripts.sh [NODE_TEST_OPTIONS...]
#   e.g. scripts/test-scripts.sh --test-name-pattern=pre-commit
# Requires Node, Git and installed pnpm dependencies. Runs from any directory.
set -eu

if [ "${1:-}" = --help ]; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

root=$(CDPATH='' cd "$(dirname "$0")/.." && pwd)
cd "$root"
test_files=$(find scripts/test -type f \( -name '*.test.js' -o -name '*.test.mjs' -o -name '*.test.cjs' \) -print | LC_ALL=C sort)
if [ -z "$test_files" ]; then
  echo "No JavaScript tooling tests found in scripts/test/." >&2
  exit 1
fi
old_ifs=$IFS
IFS=$(printf '\nx')
IFS=${IFS%x}
set -f
# Append newline-delimited repository test paths after Node's options.
# shellcheck disable=SC2086
set -- "$@" $test_files
IFS=$old_ifs
exec node --test "$@"
