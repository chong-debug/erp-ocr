#!/bin/sh
# Add each new server covered by the root integration suites to this list.
# Requirements: pnpm installed at the repository root.
# Options: --help prints this usage.
set -eu

cd "$(dirname "$0")/../.."

INTEGRATION_SERVICES='@erp-ocr/auth-server
@erp-ocr/core-server
@erp-ocr/migrator'

if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  cat <<'USAGE'
Usage: test/integration/build.sh
USAGE
  printf 'Related services: %s\n' "$INTEGRATION_SERVICES" | sed 's/@erp-ocr\///g' | tr '\n' ' '
  echo
  exit 0
fi

if [ "$#" -gt 0 ]; then
  echo "Unexpected argument: $1" >&2
  echo "Run test/integration/build.sh --help for usage." >&2
  exit 2
fi

pnpm --filter '@erp-ocr/auth-server...' --filter '@erp-ocr/core-server...' --filter '@erp-ocr/migrator...' -r build
