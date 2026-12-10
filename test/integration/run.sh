#!/bin/sh
# Build integration services and run root suites against one isolated disposable MongoDB replica set.
set -eu

cd "$(dirname "$0")/../.."

if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  cat <<'USAGE'
Usage: pnpm test:integration [NODE_TEST_OPTIONS...]

Builds the integration services and their workspace dependencies, starts an
isolated MongoDB 7 replica set, and runs every
test/integration/*.test.mjs suite with Node's built-in test runner. Arguments
are passed to `node --test`, for example:

  pnpm test:integration -- --test-name-pattern=refresh
USAGE
  exit 0
fi

IMAGE=mongo:7
NAME="integration-mongo-$$-$(date +%s)"
CREATED=0
cleanup() {
  if [ "$CREATED" -eq 1 ]; then docker rm -f -v "$NAME" >/dev/null 2>&1 || true; fi
}
trap cleanup 0
trap 'exit 130' INT TERM

test/integration/build.sh
docker pull "$IMAGE" || echo "Could not pull $IMAGE; using the local copy."

echo "Starting isolated $IMAGE replica set as $NAME..."
docker create --name "$NAME" --tmpfs /data/db --ulimit nofile=64000:64000 \
  -p '127.0.0.1::27017' "$IMAGE" --replSet rs0 --bind_ip_all --wiredTigerCacheSizeGB 0.25 >/dev/null
CREATED=1
docker start "$NAME" >/dev/null

i=0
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

PORT="$(docker port "$NAME" 27017/tcp | sed 's/.*://')"
TEST_MONGO_URL="mongodb://127.0.0.1:$PORT/?directConnection=true" \
  node --test --test-concurrency=1 "$@" test/integration/*.test.mjs
