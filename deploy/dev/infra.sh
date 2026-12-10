#!/bin/sh
# Setup the optional infra with docker for host development.
# Use `docker compose up -d` and `docker compose down` from deploy/dev for ordinary use.
# This wrapper loads the dev environment and resolves shared volumes across worktrees or a custom INFRA_DIR.
# Usage: deploy/dev/infra.sh COMPOSE_ARGS...
set -eu

stack=$(CDPATH='' cd "$(dirname "$0")" && pwd)
repo="$(cd "$stack/../.." && pwd)"
if [ "$#" -eq 0 ] || [ "$1" = -h ] || [ "$1" = --help ]; then
  echo "Usage: deploy/dev/infra.sh COMPOSE_ARGS..."
  exit 0
fi

DEV_STACK_DIR=$stack
export DEV_STACK_DIR
. "$repo/deploy/dev/env.sh"
cd "$stack"
exec docker compose "$@"
