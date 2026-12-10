#!/bin/sh
# POSIX entry point for the ShellCheck CLI helper.
set -eu

script_dir=$(CDPATH='' cd "$(dirname "$0")" && pwd)
exec node "$script_dir/check-shell.mjs" "$@"
