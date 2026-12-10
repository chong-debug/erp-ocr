#!/bin/sh
# Format Dockerfiles with dockerfile-utils, the formatter Zed's dockerfile extension uses on save (oxfmt does not
# format Dockerfiles). Keep its version in package.json equal to the extension's, so both give the same result.
#
#   scripts/format-dockerfiles.sh [--check] [file...]
#
# Without files it takes every tracked Dockerfile. --check writes nothing and exits 1 if a file would change.
set -eu

root=$(CDPATH='' cd "$(dirname "$0")/.." && pwd)
formatter="$root/node_modules/.bin/dockerfile-utils"
check=0
if [ "${1:-}" = --check ]; then
  check=1
  shift
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' 0
if [ "$#" -eq 0 ]; then
  git -C "$root" ls-files --full-name -- ':(glob)**/Dockerfile*' >"$tmp/files"
  # Git paths in this repository do not contain newlines; prefix each path with the checkout root.
  while IFS= read -r file; do
    [ -n "$file" ] && printf '%s/%s\n' "$root" "$file"
  done <"$tmp/files" >"$tmp/absolute-files"
  files=$tmp/absolute-files
else
  printf '%s\n' "$@" >"$tmp/absolute-files"
  files=$tmp/absolute-files
fi

changed=0
while IFS= read -r file; do
  [ -n "$file" ] || continue
  # --spaces 2 matches .editorconfig (indent_size = 2), which Zed passes to the formatter.
  "$formatter" format --spaces 2 "$file" >"$tmp/formatted"
  if cmp -s "$file" "$tmp/formatted"; then continue; fi
  changed=1
  if [ "$check" -eq 1 ]; then
    printf '  %s\n' "$file" >>"$tmp/changed"
  else
    cat "$tmp/formatted" >"$file"
    echo "formatted $file"
  fi
done <"$files"

if [ "$check" -eq 1 ] && [ "$changed" -eq 1 ]; then
  echo "Not formatted (run pnpm format:docker):" >&2
  cat "$tmp/changed" >&2
  exit 1
fi
