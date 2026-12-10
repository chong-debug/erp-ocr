#!/bin/sh
# Build and push release images. The single source of truth for releases: the CI release workflow
# (.gitea/workflows/release.yaml) runs this script, and it can be run locally when CI is unavailable.
#
# It is NOT a way to re-push over published images. Before building, it refuses to continue if:
#   - an image with this tag already exists in the registry
#   - the working tree has uncommitted changes (the image would not match its GIT_COMMIT stamp)
#   - HEAD is not tagged with the version, or the tag is not pushed to origin
# Pass --force to proceed anyway; every reason is printed first.
#
# Usage: scripts/release-image.sh [options] [-- extra docker buildx build args]
#   -a, --app APP       app to build; repeatable (default: every app below)
#   -v, --version TAG   release version (default: the git tag pointing at HEAD)
#       --registry HOST registry host (default: the origin remote's host)
#       --owner OWNER   registry owner (default: the origin remote's owner)
#       --name NAME     image name prefix (default: PROJECT_NAME in deploy/prod/.env.example)
#       --no-push       build and verify only
#       --force         continue despite the checks above
#   -h, --help
#
# Images: <registry>/<owner>/<name>-<app>:<tag>.
#
# Needs: `docker login <registry>`, and JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN in the environment (private npm packages).
# Example: scripts/release-image.sh -- --builder default --network host
set -eu

# Every app with a Dockerfile is released. Each must follow the conventions:
#   1. its Dockerfile is at apps/<app>/Dockerfile, built from the repo root
#   2. it accepts APP_VERSION and GIT_COMMIT build args and keeps them in the image as ENV
PLATFORM=linux/amd64

apps_file=$(mktemp)
reasons_file=$(mktemp)
trap 'rm -f "$apps_file" "$reasons_file"' 0
version=''
registry=''
owner=''
name=''
push=1
force=0

die() {
  echo "error: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    -a | --app) [ -n "${2:-}" ] || die "$1 needs an app"; printf '%s\n' "$2" >>"$apps_file"; shift 2 ;;
    -v | --version) version="$2"; shift 2 ;;
    --registry) registry="$2"; shift 2 ;;
    --owner) owner="$2"; shift 2 ;;
    --name) name="$2"; shift 2 ;;
    --no-push) push=0; shift ;;
    --force) force=1; shift ;;
    -h | --help) sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0 ;;
    --) shift; break ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"

if [ ! -s "$apps_file" ]; then
  for dockerfile in apps/*/Dockerfile; do
    [ -f "$dockerfile" ] && basename "$(dirname "$dockerfile")" >>"$apps_file"
  done
  [ -s "$apps_file" ] || die "no apps/<app>/Dockerfile"
fi
while IFS= read -r app; do
  [ -f "apps/$app/Dockerfile" ] || die "no Dockerfile for app '$app' (apps/$app/Dockerfile)"
done <"$apps_file"

[ -n "${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN:-}" ] || die "JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN is not set"

# --- Build arguments -------------------------------------------------------
head_tag=$(git describe --exact-match --tags HEAD 2>/dev/null || true)
[ -n "$version" ] || version="$head_tag"
[ -n "$version" ] || die "HEAD has no tag; tag the release commit or pass --version"
commit=$(git rev-parse --short=7 HEAD)

# ssh://git@host:2222/<owner>/<repo>.git, git@host:<owner>/<repo>.git or https://host/<owner>/<repo>.git
origin=$(git remote get-url origin)
[ -n "$registry" ] || registry=$(printf '%s\n' "$origin" | sed -E 's#^[a-z+]+://##; s#^[^@/]*@##; s#[:/].*$##')
[ -n "$owner" ] || owner=$(printf '%s\n' "$origin" | sed -E 's#\.git$##; s#^.*[:/]([^/]+)/[^/]+$#\1#')
owner=$(echo "$owner" | tr '[:upper:]' '[:lower:]')
if [ -z "$name" ]; then
  name=$(sed -n 's/^PROJECT_NAME=//p' deploy/prod/.env.example)
  case "$name" in '' | -* | *- | *[!a-z0-9-]*) die "no initialized PROJECT_NAME in deploy/prod/.env.example; pass --name" ;; esac
fi

image_of() { echo "$registry/$owner/$name-$1:$version"; }

# --- Safety checks -----------------------------------------------------------
if [ -n "$(git status --porcelain)" ]; then
  echo "working tree has uncommitted changes; the image would not match commit $commit" >>"$reasons_file"
fi
if [ "$head_tag" != "$version" ] && ! git tag --points-at HEAD | grep -qxF "$version"; then
  echo "HEAD ($commit) is not tagged '$version'" >>"$reasons_file"
elif ! git ls-remote --exit-code --tags origin "refs/tags/$version" >/dev/null 2>&1; then
  echo "tag '$version' is not pushed to origin" >>"$reasons_file"
fi

while IFS= read -r app; do
  image=$(image_of "$app")
  if out=$(docker manifest inspect "$image" 2>&1); then
    echo "$image already exists in the registry" >>"$reasons_file"
  elif ! printf '%s\n' "$out" | grep -qiE 'no such manifest|manifest unknown|not found'; then
    printf "error: cannot check %s in the registry (run 'docker login %s'?):\n%s\n" "$image" "$registry" "$out" >&2
    exit 1
  fi
done <"$apps_file"

echo "Release $version (commit $commit), platform $PLATFORM"
while IFS= read -r app; do echo "  $(image_of "$app")"; done <"$apps_file"

if [ -s "$reasons_file" ]; then
  echo
  while IFS= read -r r; do echo "  ✗ $r"; done <"$reasons_file"
  if [ "$force" -eq 0 ]; then
    echo
    die "refusing to continue; pass --force to override"
  fi
  echo "  --force given, continuing."
fi

# --- Build, verify, push -----------------------------------------------------
while IFS= read -r app; do
  image=$(image_of "$app")
  echo
  echo "=== $app → $image"

  # --pull: the base images are floating tags, so never build a release on a stale cached one.
  docker buildx build \
    --pull \
    --platform "$PLATFORM" \
    --secret id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
    --build-arg APP_VERSION="$version" \
    --build-arg GIT_COMMIT="$commit" \
    -f "apps/$app/Dockerfile" \
    -t "$image" \
    --load \
    "$@" \
    .

  stamp=$(docker run --rm --entrypoint sh "$image" -c 'echo "$APP_VERSION $GIT_COMMIT"')
  [ "$stamp" = "$version $commit" ] || die "$image is stamped '$stamp', expected '$version $commit'"
  echo "stamp ok: $stamp"

  if [ "$push" -eq 1 ]; then
    docker push "$image"
  else
    echo "--no-push: not pushed"
  fi
done <"$apps_file"
