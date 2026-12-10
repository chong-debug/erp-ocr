#!/bin/sh
# Reject references to local material in tracked documents, comments and fixture descriptions.
#
# Usage: scripts/check-docs.sh [--staged]
#   --staged  check the complete Git index instead of tracked working-tree content
# Requires Node and Git. Run from anywhere in the repository; never changes files.
set -eu

if [ "${1:-}" = --help ]; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

bin=$(cd "$(dirname "$0")" && pwd)
exec node "$bin/check-docs.mjs" "$@"
