#!/bin/sh
# Warn when a commit changes the recorded template derivation facts.
# Usage: scripts/warn-template-derivation.sh [--help]
# Requires Git. Run from anywhere inside the repository; reads the index and HEAD only.
set -eu

if [ "${1:-}" = --help ]; then
  echo 'Usage: scripts/warn-template-derivation.sh [--help]'
  echo 'Warn when .template/derivation.json changes after it exists in HEAD.'
  exit 0
fi
if [ "$#" -gt 0 ]; then
  echo 'warn-template-derivation: unexpected arguments' >&2
  exit 2
fi

root=$(git rev-parse --show-toplevel)
cd "$root"
path='.template/derivation.json'
if git cat-file -e "HEAD:$path" 2>/dev/null && ! git diff --cached --quiet HEAD -- "$path"; then
  echo "pre-commit warning: staged changes modify $path." >&2
  echo 'This file records the original template and initialization facts. Review the change carefully.' >&2
  echo 'Accepted template alignments belong in .template/alignment.json.' >&2
  echo 'The commit will continue after this warning.' >&2
fi
