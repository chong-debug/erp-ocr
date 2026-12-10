#!/bin/sh
# Seed deployment configs and a shared service key, then set volume ownership.
# Requires POSIX sh and Docker access to node:26-alpine. Dev mode also uses host Node.js.
# Usage: deploy/setup.sh dev|preview|prod, or ./setup.sh without arguments in a release bundle.
# Options: -h, --help prints usage. Existing keys and other configuration values are preserved.
set -eu

if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  cat <<'USAGE'
Usage: deploy/setup.sh dev|preview|prod
       ./setup.sh

The dev mode repairs host ownership, generates host configs and seeds a shared service key.
Seeds missing volume files, initializes matching auth/core service keys and sets
application-volume ownership through Docker. The no-argument form is for a release
bundle. Existing keys are reused; mismatched or invalid keys cause an error.

Requires Docker and the node:26-alpine image. Dev mode also requires host Node.js.
USAGE
  exit 0
fi

die() {
  echo "error: $*" >&2
  exit 1
}

here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
if [ "${1:-}" = dev ]; then
  [ ! -f "$here/compose.yml" ] || die "dev setup is available only from the repository checkout"
  [ "$#" -eq 1 ] || die "usage: $0 dev"
  DEV_STACK_DIR="$here/dev"
  export DEV_STACK_DIR
  . "$here/dev/env.sh"
  command -v docker >/dev/null 2>&1 || die "need Docker to repair development volume ownership"
  command -v node >/dev/null 2>&1 || die "need host Node.js to create development configs"
  mkdir -p "$INFRA_DIR"
  if [ -d "$INFRA_DIR/auth-server" ] || [ -d "$INFRA_DIR/core-server" ] || [ -d "$INFRA_DIR/migrator" ]; then
    echo "This setup will change development config ownership under $INFRA_DIR to $(id -u):$(id -g)." >&2
    printf 'Continue? [y/N] ' >&2
    IFS= read -r confirmation || die "could not read ownership confirmation"
    case "$confirmation" in
      y | Y | yes | YES | Yes) ;;
      *) echo "Setup cancelled; ownership was not changed." >&2; exit 1 ;;
    esac
  fi
  docker run --rm --network none --user 0 --entrypoint sh \
    -v "$INFRA_DIR:/v" node:26-alpine -c \
    'mkdir -p /v/core-server /v/auth-server /v/migrator && chown -R "$1:$2" /v/core-server /v/auth-server /v/migrator' \
    sh "$(id -u)" "$(id -g)"
  umask 077
  node "$here/dev/setup.mjs" "$here/.." "$INFRA_DIR"
  (cd "$INFRA_DIR" && node "$here/seed-service-key.mjs")
  exit 0
fi

if [ -f "$here/compose.yml" ]; then
  [ "$#" -eq 0 ] || die "run this bundled setup script without arguments"
  stack_dir=$here
else
  [ "$#" -eq 1 ] || die "usage: $0 preview|prod"
  case "$1" in
    preview | prod) stack_dir="$here/$1" ;;
    *) die "unknown stack '$1'; expected preview or prod" ;;
  esac
fi

[ -f "$stack_dir/compose.yml" ] || die "$stack_dir has no compose.yml"
[ -d "$stack_dir/templates" ] || die "$stack_dir has no templates/"
[ -f "$here/seed-service-key.mjs" ] || die "$here has no seed-service-key.mjs"

vol="$stack_dir/volumes"
if [ -d "$vol" ]; then
  echo "This setup will change ownership of the auth-server, core-server and migrator directories inside $vol to 1000:1000." >&2
  printf 'Continue? [y/N] ' >&2
  IFS= read -r confirmation || die "could not read ownership confirmation"
  case "$confirmation" in
    y | Y | yes | YES | Yes) ;;
    *) echo "Setup cancelled; ownership was not changed." >&2; exit 1 ;;
  esac
fi
exec 3<&0
mkdir -p "$vol"
command -v docker >/dev/null 2>&1 || die "need docker to prepare ownership for the application volumes"

tmp=$(mktemp -d)
cleanup() { rm -rf "$tmp"; }
trap cleanup 0
trap 'exit 1' HUP INT TERM
mkdir -p "$tmp/replacements"

# Template paths are repository-controlled and contain no newlines; sorting keeps creation order stable.
find "$stack_dir/templates" -type f | LC_ALL=C sort >"$tmp/all-templates"
: >"$tmp/templates"
while IFS= read -r template; do
  target="$stack_dir/volumes/${template#"$stack_dir/templates/"}"
  [ -e "$target" ] || printf '%s\n' "$template" >>"$tmp/templates"
done <"$tmp/all-templates"

while IFS= read -r template; do
  grep -ohE '\{\{[^}]+\}\}' "$template" || true
done <"$tmp/templates" | LC_ALL=C sort -u >"$tmp/placeholders"

index=0
while IFS= read -r placeholder; do
  [ -n "$placeholder" ] || continue
  name=${placeholder#\{\{}
  name=${name%\}\}}
  echo "Unresolved template placeholder {{$name}} found in files setup may create. The project may not have been initialized." >&2
  echo "This is a one-off value for this setup run; it will be used only in files created from templates." >&2
  printf 'Value for {{%s}}: ' "$name" >&2
  if ! IFS= read -r value <&3; then
    die "could not read a value for {{$name}}"
  fi
  [ -n "$value" ] || die "value for {{$name}} cannot be empty"
  printf '%s\n' "$placeholder" >"$tmp/replacements/$index.placeholder"
  printf '%s\n' "$value" >"$tmp/replacements/$index.value"
  index=$((index + 1))
done <"$tmp/placeholders"

# Compose may have created these bind-mount directories as root. Return them to
# the setup caller before copying files; the final ownership step assigns UID 1000.
docker run --rm --network none --user 0 --entrypoint sh -v "$vol:/v" node:26-alpine -c \
  'mkdir -p /v/core-server /v/auth-server /v/migrator && chown -R "$1:$2" /v/core-server /v/auth-server /v/migrator' \
  sh "$(id -u)" "$(id -g)"

while IFS= read -r template; do
  target="$stack_dir/volumes/${template#"$stack_dir/templates/"}"
  mkdir -p "$(dirname "$target")"
  mode=644
  if [ "$(basename "$target")" = config.json ]; then mode=600; fi
  install -m "$mode" "$template" "$target"
  index=0
  while [ -f "$tmp/replacements/$index.placeholder" ]; do
    IFS= read -r placeholder <"$tmp/replacements/$index.placeholder"
    IFS= read -r value <"$tmp/replacements/$index.value"
    escaped=$(printf '%s' "$value" | sed 's/[\\&|]/\\&/g')
    # BSD sed has no GNU-style `-i`; copying back preserves install's file mode.
    temporary_file=$(mktemp "${target}.XXXXXX")
    if sed "s|$placeholder|$escaped|g" "$target" >"$temporary_file"; then
      cat "$temporary_file" >"$target"
      rm -f "$temporary_file"
    else
      rm -f "$temporary_file"
      die "could not substitute $placeholder in $target"
    fi
    index=$((index + 1))
  done
  echo "Created $target from $template."
done <"$tmp/templates"

mkdir -p "$vol/core-server/logs" "$vol/auth-server/logs" "$vol/mongo"
# Seed credentials inside the root container so private configs remain editable after an earlier chown.
# The key stays out of command arguments, environment variables and output. Restrict network access to none.
# The app Dockerfiles select the base image's `node` user with `USER node`; node:26-alpine assigns it UID/GID 1000.
docker run --rm -i --network none --user 0 --entrypoint sh -v "$vol:/v" --workdir /v node:26-alpine -c \
  'node --input-type=module - && chown -R 1000:1000 /v/core-server /v/auth-server /v/migrator' <"$here/seed-service-key.mjs"
