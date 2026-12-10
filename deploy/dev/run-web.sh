#!/bin/sh
# Start the host Vite process with proxy targets from the server configs.
set -eu

core_port="$(node -p 'require(process.argv[1]).port' "$INFRA_DIR/core-server/config.json")"
auth_port="$(node -p 'require(process.argv[1]).port' "$INFRA_DIR/auth-server/config.json")"
export AUTH_TARGET="http://127.0.0.1:$auth_port"
export API_TARGET="http://127.0.0.1:$core_port"
exec pnpm --filter ./apps/web-client dev --port "$WEB_DEV_PORT" --strictPort "$@"
