#!/bin/sh
# Run the test suite against a throwaway Mongo in docker, then remove it (also on failure or Ctrl-C). CI does not use
# this: it provides Mongo itself and runs `pnpm test`. The image floats (Mongo 7) and is pulled first, so the tests
# run on the newest release (security fixes included).
#
# Usage: scripts/test.sh [-p|--port PORT] [-i|--image IMAGE] [-- VITEST_ARGS...]
#   -p, --port   host port for Mongo (default 27137; change it if the port is taken)
#   -i, --image  Mongo image (default mongo:7, the newest 7.0.x, as CI)
#   anything else is passed to vitest, e.g. `scripts/test.sh -p 27100 -- -t "DELETE"`
set -eu

PORT=27137
IMAGE=mongo:7

# `pnpm test:docker -- --port N` forwards the `--` itself; drop it so our options still parse.
[ "${1:-}" = "--" ] && shift

while [ $# -gt 0 ]; do
  case "$1" in
    -p | --port) PORT="$2"; shift 2 ;;
    -i | --image) IMAGE="$2"; shift 2 ;;
    -h | --help) sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0 ;;
    --) shift; break ;;
    *) break ;;
  esac
done

cd "$(dirname "$0")/.."

NAME="migrate-test-mongo-$$-$(date +%s)"
CREATED=0
cleanup() {
  # -v: also remove the container's anonymous volumes (the image declares some), or every run leaves them behind.
  if [ "$CREATED" -eq 1 ]; then docker rm -f -v "$NAME" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# The newest release of the tag; offline, the copy already here.
docker pull "$IMAGE" || echo "Could not pull $IMAGE; using the local copy."

echo "Starting $IMAGE as $NAME on port $PORT..."
# tmpfs: the test data is throwaway. A single-member replica set: each migration runs in a transaction. The cache is
# capped, as in CI: the test data is small, and it would otherwise size itself from the host's RAM.
# --ulimit: every collection and index is an open file. containerd 2 gives containers a soft limit of 1024, at which
# Mongo dies ("Too many open files"); 64000 is MongoDB's recommendation.
# Create separately so cleanup owns the container even if starting it fails, such as on a port conflict.
docker create --name "$NAME" --tmpfs /data/db --ulimit nofile=64000:64000 -p "127.0.0.1:$PORT:27017" "$IMAGE" \
  --replSet rs0 --bind_ip_all \
  --wiredTigerCacheSizeGB 0.25 >/dev/null
CREATED=1
docker start "$NAME" >/dev/null

i=0
# Initiate the set (as itself, inside the container) and wait until the member is primary.
until docker exec "$NAME" mongosh --quiet --eval '
  try { rs.status() } catch (e) { rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }) }
  if (!db.hello().isWritablePrimary) quit(1)' >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "Mongo did not become a ready replica-set primary in 30s." >&2
    docker logs "$NAME" >&2 || true
    exit 1
  fi
  sleep 0.5
done

# directConnection: the member calls itself 127.0.0.1:27017, which is not where the host reaches it.
TEST_MONGO_URL="mongodb://127.0.0.1:$PORT/?directConnection=true" pnpm exec vitest run "$@"
