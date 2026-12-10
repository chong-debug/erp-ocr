#!/bin/sh
# Preview auth accounts without core profiles, or delete explicitly reviewed orphan account IDs through Docker.
# Requires POSIX sh and Docker Compose, a built/pulled core-server image, configured volumes and applied migrations.
# MongoDB and internal auth-server must already be running. No host Node.js/pnpm is needed.
# The one-off container starts no dependencies and publishes no service ports.
#
# Usage: cleanup-orphan-accounts.sh [STACK] [CLI_OPTIONS...]
#   STACK: preview, prod, or a stack folder. Omit only beside a Compose file in a release bundle.
#   With no deletion options: preview only; no accounts are deleted.
#   --delete-account ID: select one reviewed ID; repeat for additional accounts. No delete-all mode exists.
#   --operator NAME --provisioning-stopped: required for deletion. First stop/drain every provisioning caller,
#     including all core HTTP instances and other provisioning CLI containers. This flag is an acknowledgement,
#     not a distributed lock. This script does not stop or restart services automatically.
#   --min-age-hours HOURS: positive finite minimum age (default: 24 hours).
#   --config FILE: configuration path inside the container (default: ./volumes/config.json).
#   -h, --help: show this help. Remaining arguments are forwarded unchanged to the application CLI.
#
# Examples: deploy/cleanup-orphan-accounts.sh prod
#           ./cleanup-orphan-accounts.sh --delete-account ID --operator NAME --provisioning-stopped
# The CLI reports JSON and exits nonzero for unconfirmed results. Inspect those before retrying deletion.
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
command -v docker >/dev/null 2>&1 || die "need Docker Compose"

# Preserve the stack's .env/overrides, mounted config, network and container user. Keep stdin for password input.
cd "$stack_dir"
exec docker compose run --rm --no-deps -T --interactive --pull never --entrypoint node core-server dist/cleanup-orphan-accounts.mjs "$@"
