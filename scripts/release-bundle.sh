#!/bin/sh
# Build and upload the deployment bundle of a release: <name>-deploy-<tag>.tar.gz, attached to the Gitea Release
# for <tag>, where <name> is the root package.json's name (without a scope). The CI release
# workflow (.gitea/workflows/release.yaml) runs this after the images, and it can be run locally when CI is unavailable.
#
# The bundle is deploy/prod/ as committed at the tag (never the working tree), with deployment scripts deploy/*.sh
# and *.mjs (including setup and its seed helper) placed inside it and RELEASE_VERSION in .env.example set to the tag. Unpacked, it is the project's folder on the server, as is.
#
# Before building, it refuses to continue if:
#   - the tag is not pushed to origin
#   - an image the bundle's compose.yml names is not in the registry at this tag (push the images first)
#   - the bundle is already attached to the release
# Pass --force to proceed anyway (an existing asset is deleted and uploaded again); every reason is printed first.
#
# Usage: scripts/release-bundle.sh [options]
#   -v, --version TAG   release version (default: the git tag pointing at HEAD)
#       --registry HOST Gitea host, or a URL such as http://localhost:3000 (default: the origin remote's host)
#       --owner OWNER   package owner (default: the origin remote's owner)
#       --repo NAME     repository name (default: the origin remote's repository)
#       --package NAME  bundle filename prefix (default: <name>-deploy, above)
#       --out DIR       where to write the bundle (default: a new temporary folder)
#       --no-upload     build only
#       --force         continue despite the checks above
#   -h, --help
#
# Needs GNU tar, `docker login <registry>` (to check the images), jq and RELEASE_USER and RELEASE_TOKEN in the
# environment (a Gitea token that can write repository releases) unless --no-upload. On macOS, Homebrew installs GNU tar as `gtar`.
set -eu

version=''
registry=''
owner=''
repo=''
package=''
out=''
upload=1
force=0
images_file=$(mktemp)
reasons_file=$(mktemp)
scripts_file=$(mktemp)
api_response=$(mktemp)
trap 'rm -f "$images_file" "$reasons_file" "$scripts_file" "$api_response"' 0

die() {
  echo "error: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    -v | --version) version="$2"; shift 2 ;;
    --registry) registry="$2"; shift 2 ;;
    --owner) owner="$2"; shift 2 ;;
    --repo) repo="$2"; shift 2 ;;
    --package) package="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --no-upload) upload=0; shift ;;
    --force) force=1; shift ;;
    -h | --help) sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"

# GNU tar normalizes archive metadata for reproducible bundles. Homebrew names it gtar on macOS; Debian names it tar.
if tar --version 2>/dev/null | grep -q 'GNU tar'; then
  tar_command=tar
elif command -v gtar >/dev/null 2>&1; then
  tar_command=gtar
else
  die "GNU tar is required (on macOS, install it with 'brew install gnu-tar')"
fi

[ -n "$version" ] || version=$(git describe --exact-match --tags HEAD 2>/dev/null || true)
[ -n "$version" ] || die "HEAD has no tag; tag the release commit or pass --version"
git rev-parse -q --verify "refs/tags/$version" >/dev/null || die "no tag '$version'"
git cat-file -e "$version:deploy/prod/compose.yml" 2>/dev/null || die "tag '$version' has no deploy/prod/ (older layout)"
if [ "$upload" -eq 1 ]; then
  [ -n "${RELEASE_USER:-}" ] || die "RELEASE_USER is not set"
  [ -n "${RELEASE_TOKEN:-}" ] || die "RELEASE_TOKEN is not set"
  command -v jq >/dev/null 2>&1 || die "jq is required to publish a Gitea Release asset"
fi

# ssh://git@host:2222/<owner>/<repo>.git, git@host:<owner>/<repo>.git or https://host/<owner>/<repo>.git
origin=$(git remote get-url origin)
[ -n "$registry" ] || registry=$(printf '%s\n' "$origin" | sed -E 's#^[a-z+]+://##; s#^[^@/]*@##; s#[:/].*$##')
[ -n "$owner" ] || owner=$(printf '%s\n' "$origin" | sed -E 's#\.git$##; s#^.*[:/]([^/]+)/[^/]+$#\1#')
[ -n "$repo" ] || repo=$(printf '%s\n' "$origin" | sed -E 's#\.git$##; s#^.*/([^/]+)$#\1#; s#^.*:([^:]+)$#\1#')
owner=$(echo "$owner" | tr '[:upper:]' '[:lower:]')
if [ -z "$package" ]; then
  # The top-level "name" (two-space indent) of the tag's package.json, e.g. "@scope/app" -> app-deploy.
  name=$(git show "$version:package.json" | sed -nE 's/^  "name": *"([^"]+)".*/\1/p')
  [ -n "$name" ] || die "no \"name\" in the root package.json; pass --package"
  package="${name##*/}-deploy"
fi

file="$package-$version.tar.gz"
case "$registry" in *://*) base="${registry%/}" ;; *) base="https://$registry" ;; esac
if [ "$upload" -eq 1 ]; then
  for value in "$owner" "$repo"; do
    case "$value" in '' | . | .. | *[!a-zA-Z0-9._-]*) die "invalid repository owner/name: $owner/$repo" ;; esac
  done
fi
release_url="$base/api/v1/repos/$owner/$repo/releases/tags/$version"
release_collection_url="$base/api/v1/repos/$owner/$repo/releases"
[ -n "$out" ] || out=$(mktemp -d)
mkdir -p "$out"
stage=$(mktemp -d)
trap 'rm -rf "$stage"; rm -f "$images_file" "$reasons_file" "$scripts_file" "$api_response"' 0

# --- Assemble ----------------------------------------------------------------
git archive "$version:deploy/prod" | "$tar_command" -x -C "$stage"
git ls-tree --name-only "$version" deploy/ | grep -E '\.(sh|mjs)$' >"$scripts_file"
while IFS= read -r script; do
  git show "$version:$script" >"$stage/${script##*/}"
  case "$script" in *.sh) chmod 755 "$stage/${script##*/}" ;; esac
done <"$scripts_file"
[ -f "$stage/setup.sh" ] || die "no deploy/setup.sh at $version"
if grep -qF seed-service-key.mjs "$stage/setup.sh"; then
  [ -f "$stage/seed-service-key.mjs" ] || die "no deploy/seed-service-key.mjs at $version"
fi
sed "s|^RELEASE_VERSION=.*|RELEASE_VERSION=$version|" "$stage/.env.example" >"$stage/.env.example.tmp"
mv "$stage/.env.example.tmp" "$stage/.env.example"
grep -qxF "RELEASE_VERSION=$version" "$stage/.env.example" || die "no RELEASE_VERSION line in deploy/prod/.env.example"

# The images the servers will pull: compose.yml's default prefix and PROJECT_NAME, at this tag.
prefix=$(sed -nE 's/.*\$\{IMAGE_PREFIX:-([^}]+)\}.*/\1/p' "$stage/compose.yml" | sort -u)
[ "$(printf '%s\n' "$prefix" | wc -l | tr -d ' ')" -eq 1 ] || die "compose.yml should name one default IMAGE_PREFIX, found: $prefix"
project_name=$(sed -n 's/^PROJECT_NAME=//p' "$stage/.env.example")
case "$project_name" in '' | -* | *- | *[!a-z0-9-]*) die "no initialized PROJECT_NAME in .env.example" ;; esac
sed -nE 's/.*\$\{PROJECT_NAME\}-([^:]+):\$\{RELEASE_VERSION.*/\1/p' "$stage/compose.yml" | sort -u | while IFS= read -r app; do
  printf '%s/%s-%s:%s\n' "$prefix" "$project_name" "$app" "$version"
done >"$images_file"
[ -s "$images_file" ] || die "compose.yml names no image at \${RELEASE_VERSION}"

# --- Safety checks -----------------------------------------------------------
if ! git ls-remote --exit-code --tags origin "refs/tags/$version" >/dev/null 2>&1; then
  echo "tag '$version' is not pushed to origin" >>"$reasons_file"
fi

while IFS= read -r image; do
  if ! inspect=$(docker manifest inspect "$image" 2>&1); then
    if printf '%s\n' "$inspect" | grep -qiE 'no such manifest|manifest unknown|not found'; then
      echo "$image is not in the registry" >>"$reasons_file"
    else
      printf "error: cannot check %s in the registry (run 'docker login %s'?):\n%s\n" "$image" "${image%%/*}" "$inspect" >&2
      exit 1
    fi
  fi
done <"$images_file"

exists=0
release_id=''
asset_id=''
if [ "$upload" -eq 1 ]; then
  status=$(curl -sS -o "$api_response" -w '%{http_code}' -u "$RELEASE_USER:$RELEASE_TOKEN" "$release_url")
  case "$status" in
    200)
      release_id=$(jq -er '.id | numbers' "$api_response") || die "Gitea returned a release without a numeric id"
      asset_id=$(jq -r --arg name "$file" '.assets[]? | select(.name == $name) | .id' "$api_response" | sed -n '1p')
      if [ -n "$asset_id" ]; then
        exists=1
        echo "bundle asset $file is already attached to release $version" >>"$reasons_file"
      fi
      ;;
    404) ;;
    *) die "cannot check $release_url: HTTP $status" ;;
  esac
fi

echo "Bundle $package $version, for $owner/$repo release"
while IFS= read -r image; do echo "  runs $image"; done <"$images_file"

if [ -s "$reasons_file" ]; then
  echo
  while IFS= read -r r; do echo "  ✗ $r"; done <"$reasons_file"
  if [ "$force" -eq 0 ]; then
    echo
    die "refusing to continue; pass --force to override"
  fi
  echo "  --force given, continuing."
fi

# --- Pack, upload ------------------------------------------------------------
# The same bytes for the same tag: sorted entries, no owners, the tag's commit time, gzip without a timestamp. No
# top-level folder: it unpacks into the project's folder.
mtime=$(git log -1 --format=%ct "$version^{commit}")
(cd "$stage" && find . -mindepth 1 | sed 's#^\./##' | LC_ALL=C sort) >"$out/.files"
"$tar_command" -C "$stage" --no-recursion -T "$out/.files" --owner=0 --group=0 --numeric-owner --mtime="@$mtime" \
  --mode='u+rwX,go+rX,go-w' -cf - | gzip -n >"$out/$file"
rm "$out/.files"
echo
echo "Built $out/$file:"
"$tar_command" -tvzf "$out/$file" | sed 's/^/  /'

if [ "$upload" -eq 0 ]; then
  echo "--no-upload: not uploaded"
  exit 0
fi

if [ -z "$release_id" ]; then
  prerelease=false
  case "$version" in *-rc.*) prerelease=true ;; esac
  release_json=$(jq -cn --arg tag "$version" --argjson prerelease "$prerelease" \
    '{tag_name:$tag,name:$tag,draft:false,prerelease:$prerelease}')
  curl --fail-with-body -sS -u "$RELEASE_USER:$RELEASE_TOKEN" -H 'Content-Type: application/json' \
    --data "$release_json" "$release_collection_url" >"$api_response"
  release_id=$(jq -er '.id | numbers' "$api_response") || die "Gitea created a release without a numeric id"
fi

if [ "$exists" -eq 1 ]; then
  echo "Deleting the existing $file (--force)..."
  curl --fail-with-body -sS -X DELETE -u "$RELEASE_USER:$RELEASE_TOKEN" \
    "$base/api/v1/repos/$owner/$repo/releases/$release_id/assets/$asset_id" >/dev/null
fi
curl --fail-with-body -sS -u "$RELEASE_USER:$RELEASE_TOKEN" -H 'Content-Type: application/octet-stream' \
  --data-binary "@$out/$file" "$base/api/v1/repos/$owner/$repo/releases/$release_id/assets?name=$file" >"$api_response"
echo
echo "Uploaded: $base/$owner/$repo/releases/download/$version/$file"
