#!/bin/sh
# Provision an application administrator through the selected stack's core-server image.
# Requires POSIX sh and Docker Compose, a built/pulled core-server image, configured volumes and applied migrations.
# MongoDB must already be running; local-account mode also requires the internal auth-server.
# No host Node.js/pnpm is needed. The one-off container starts no dependencies and publishes no service ports.
#
# Usage: provision-user.sh [STACK] [CLI_OPTIONS...]
#   STACK: preview, prod, or a stack folder. Omit only when this script sits beside a Compose file in a release bundle.
#   --username USER --name NAME --password-stdin: local administrator; supply the password on redirected stdin.
#   --request-id UUID: reuse the printed creation request ID and identical details after an interruption.
#   --auth-subject SUBJECT --name NAME: bootstrap an existing broker identity without creating a local account.
#   --config FILE: configuration path inside the container (default: ./volumes/config.json).
#   -h, --help: show this help. Remaining arguments are forwarded unchanged to the application CLI.
#
# Examples: deploy/provision-user.sh prod --username admin --name Administrator --password-stdin < /secure/password
#           ./provision-user.sh --auth-subject SUBJECT --name Administrator
# Passwords are never command arguments. This script neither starts services nor builds/pulls images.
set -eu

usage() { sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'; }
die() { echo "error: $*" >&2; exit 1; }

if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  usage
  exit 0
fi

here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
stack=''
case "${1:-}" in
  '' | -*) ;;
  *)
  stack="$1"
  shift
  ;;
esac
if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  usage
  exit 0
fi
if [ "${1:-}" = -- ]; then shift; fi

has_compose() { [ -f "$1/compose.yml" ] || [ -f "$1/docker-compose.yml" ]; }
if [ -z "$stack" ]; then
  has_compose "$here" || die "select a stack: preview, prod, or a stack folder (see --help)"
  stack_dir="$here"
elif [ -d "$here/$stack" ]; then
  stack_dir="$(cd "$here/$stack" && pwd)"
elif [ -d "$stack" ]; then
  stack_dir="$(cd "$stack" && pwd)"
else
  die "no stack $stack"
fi
has_compose "$stack_dir" || die "$stack_dir has no Compose file"
if [ -t 0 ]; then
  for arg in "$@"; do
    [ "$arg" != --password-stdin ] || die "redirect password stdin from a file or pipe; do not enter it on a terminal"
  done
fi
command -v docker >/dev/null 2>&1 || die "need Docker Compose"

# Preserve the stack's .env/overrides, mounted config, network and container user. Keep stdin for password input.
cd "$stack_dir"
exec docker compose run --rm --no-deps -T --interactive --pull never --entrypoint node core-server dist/provision-user.mjs "$@"
