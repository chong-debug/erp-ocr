#!/bin/sh
# Build the app images referenced by the preview Compose stack from the current checkout.
# Usage: deploy/preview/build.sh [--tag TAG] [-- extra docker buildx build args]
#   --tag TAG   override PREVIEW_TAG from deploy/preview/.env for this build and use the same tag when starting Compose
#   -h, --help  show this help
# Needs Docker BuildKit and JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN for the private npm registry.
set -eu

die() { echo "error: $*" >&2; exit 1; }

while [ "$#" -gt 0 ]; do
  case "$1" in
    --tag)
      [ -n "${2:-}" ] || die "--tag needs a value"
      export PREVIEW_TAG="$2"
      shift 2
      ;;
    --) shift; break ;;
    -h | --help)
      sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
      exit 0
      ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

[ -n "${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN:-}" ] || die "JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN is required"
preview_dir=$(CDPATH='' cd "$(dirname "$0")" && pwd)
root=$(CDPATH='' cd "$preview_dir/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' 0
if ! (cd "$preview_dir" && docker compose config --no-env-resolution --images) >"$tmp/images.unsorted"; then
  die "could not read images from preview Compose configuration"
fi
images=$(LC_ALL=C sort -u "$tmp/images.unsorted")
commit=$(git -C "$root" rev-parse --short HEAD)
cd "$root"

printf '%s\n' "$images" >"$tmp/images"
built=0
while IFS= read -r image; do
  [ -n "$image" ] || continue
  for dockerfile in apps/*/Dockerfile; do
    [ -f "$dockerfile" ] || continue
    app=${dockerfile#apps/}
    app=${app%/Dockerfile}
    case "$image" in *-"$app":*) ;; *) continue ;; esac
    image_tag=${image##*:}
    docker buildx build -f "$dockerfile" --load \
      --build-arg "APP_VERSION=$image_tag" --build-arg "GIT_COMMIT=$commit" \
      --secret id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
      -t "$image" "$@" .
    built=$((built + 1))
    break
  done
done <"$tmp/images"
[ "$built" -gt 0 ] || die "no Compose images match apps/<app>/Dockerfile"
