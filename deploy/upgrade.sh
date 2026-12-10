#!/bin/sh
# Download and stage a release bundle; optionally back up and replace deployment files.
# Requires POSIX sh, curl, tar, gzip and Docker Compose. Run on the deployment host.
# Usage: ./upgrade.sh --version TAG --registry https://HOST --owner OWNER --repo NAME --package NAME --user USER [options]
#   --dir DIR       deployment directory (default: this script's directory)
#   --repo NAME     Gitea repository name containing the release
#   --package NAME  bundle filename prefix (root package name plus -deploy)
#   --apply         require stopped writers, back up, then replace files and release version
#   -h, --help      show usage
# Curl prompts for the user's password or token. Staging never starts/stops services.
# Apply runs the existing backup.sh; it does not migrate, start services or delete backups.
set -eu

die() { echo "error: $*" >&2; exit 1; }

cleanup() {
  status=$?
  trap - 0 HUP INT TERM
  if [ "$replacing" -eq 1 ]; then
    echo "Replacement interrupted; restoring previous bundle files and .env." >&2
    recovery_failed=0
    while IFS= read -r entry; do
      if [ -f "$previous/$entry" ]; then
        cp -p "$previous/$entry" "$target/$entry" || recovery_failed=1
      else
        rm -f "$target/$entry" || recovery_failed=1
      fi
    done <"$work/replaced-files"
    cp -p "$previous/.env" "$target/.env" || recovery_failed=1
    if [ "$recovery_failed" -eq 1 ]; then echo "Automatic recovery incomplete; restore from $previous manually." >&2; fi
    status=1
  fi
  rmdir "$lock" || status=1
  exit "$status"
}

main() {
  version='' registry='' owner='' repo='' username='' package='' apply=0 replacing=0
  target=$(CDPATH='' cd "$(dirname "$0")" && pwd)
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --version | --registry | --owner | --repo | --user | --package | --dir)
        [ "$#" -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
        case "$1" in
          --version) version=$2 ;; --registry) registry=${2%/} ;; --owner) owner=$2 ;; --repo) repo=$2 ;;
          --user) username=$2 ;; --package) package=$2 ;; --dir) target=$2 ;;
        esac
        shift 2 ;;
      --apply) apply=1; shift ;;
      -h | --help) sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'; return ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
  done
  printf '%s\n' "$version" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$' || die "provide a release tag with --version"
  case "$registry" in https://?*) ;; *) die "--registry must be an HTTPS URL" ;; esac
  for value in "$owner" "$repo" "$package"; do
    case "$value" in '' | *[!a-zA-Z0-9._-]* | . | ..) die "provide valid --owner, --repo and --package values" ;; esac
  done
  case "$username" in '' | *:*) die "--user must contain a username only; curl prompts for the secret" ;; esac
  target=$(CDPATH='' cd "$target" && pwd)
  [ -f "$target/compose.yml" ] && [ -f "$target/.env" ] || die "--dir must contain compose.yml and .env"
  for command in curl tar gzip docker; do command -v "$command" >/dev/null 2>&1 || die "need $command"; done
  umask 077
  # A single lock covers download and replacement, including concurrent versions.
  lock="$target/.upgrade-lock"
  mkdir "$lock" 2>/dev/null || die "deployment is locked; inspect .upgrade-lock before retrying"
  trap cleanup 0
  trap 'exit 1' HUP INT TERM
  [ ! -L "$target/upgrades" ] || die "upgrades must not be a symlink"
  mkdir -p "$target/upgrades"
  stamp=$(date -u +%Y%m%d-%H%M%S)
  attempt=0
  while :; do
    suffix=$(od -An -N2 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#suffix}" -eq 4 ] || die "could not generate the work directory suffix"
    work="$target/upgrades/$version.$stamp.$suffix"
    if mkdir "$work" 2>/dev/null; then break; fi
    attempt=$((attempt + 1))
    [ "$attempt" -lt 10 ] || die "could not create a unique work directory"
  done
  bundle="$work/bundle"
  mkdir "$bundle"
  file="$package-$version.tar.gz"
  echo "Downloading $package $version from $owner/$repo; recovery files remain in $work"
  curl --fail --location --proto '=https' --proto-redir '=https' --user "$username" \
    --output "$work/$file" "$registry/$owner/$repo/releases/download/$version/$file"
  gzip -t "$work/$file"
  # Reject symlinks, hard links and special files before extraction. Restrict paths to the bundle's owned surface.
  tar -tvzf "$work/$file" >"$work/types"
  if LC_ALL=C grep -Ev '^[-d]' "$work/types" >/dev/null; then die "archive contains links or special files"; fi
  tar -tzf "$work/$file" >"$work/entries"
  : >"$work/files"
  while IFS= read -r entry; do
    entry=${entry#./}
    entry=${entry%/}
    case "$entry" in '' | .) continue ;; esac
    case "/$entry/" in *'/../'* | *'/./'* | *'//'*) die "unsafe archive path" ;; esac
    case "$entry" in *[!a-zA-Z0-9._/-]* | /*) die "unsafe archive path" ;; esac
    case "$entry" in
      templates | templates/*) ;;
      */*) die "unexpected archive directory: $entry" ;;
      compose.yml | .env.example | README.md | RELEASE.md | *.sh | *.mjs) ;;
      *) die "unexpected archive entry: $entry" ;;
    esac
    printf '%s\n' "$entry" >>"$work/files"
  done <"$work/entries"
  LC_ALL=C sort "$work/files" | uniq -d >"$work/duplicates"
  [ ! -s "$work/duplicates" ] || die "duplicate archive paths"
  tar -xzf "$work/$file" -C "$bundle"
  for required in compose.yml .env.example setup.sh seed-service-key.mjs backup.sh restore.sh; do
    [ -f "$bundle/$required" ] || die "bundle is missing $required"
  done
  grep -qxF "RELEASE_VERSION=$version" "$bundle/.env.example" || die "bundle version does not match request"
  [ "$(grep -c '^RELEASE_VERSION=' "$target/.env")" -eq 1 ] || die ".env must contain one RELEASE_VERSION assignment"
  sed "s/^RELEASE_VERSION=.*/RELEASE_VERSION=$version/" "$target/.env" >"$work/candidate.env"
  set -- docker compose --project-directory "$target" --env-file "$work/candidate.env" -f "$bundle/compose.yml"
  if [ -f "$target/compose.override.yml" ]; then set -- "$@" -f "$target/compose.override.yml"; fi
  "$@" config --quiet
  echo "Staged files in $bundle; compare Compose, templates and .env.example with the live deployment."
  if [ "$apply" -eq 0 ]; then
    echo "No live files changed. Review the bundle, then rerun with --apply during maintenance."
    return
  fi
  # Check the current stack before changing any active files. External writers must be drained by the operator.
  running=$(cd "$target" && docker compose ps --status running --services)
  if printf '%s\n' "$running" | grep -Ev '^(mongo)?$' >/dev/null; then
    die "stop all application services and workers before --apply (leave MongoDB running)"
  fi
  printf '%s\n' "$running" | grep -qx mongo || die "MongoDB must already be running before --apply"
  [ -f "$target/backup.sh" ] && [ ! -L "$target/backup.sh" ] || die "need the existing deployment's backup.sh"
  # Check all destination ancestors before writing, including .env and snapshot inputs.
  cat "$work/files" >"$work/destinations"
  printf '%s\n' .env compose.override.yml volumes volumes/auth-server volumes/core-server volumes/migrator >>"$work/destinations"
  while IFS= read -r entry; do
    path="$entry"
    while [ "$path" != . ]; do
      [ ! -L "$target/$path" ] || die "refusing symlink destination: $path"
      case "$path" in */*) path=${path%/*} ;; *) path=. ;; esac
    done
    if [ -f "$bundle/$entry" ] && [ -e "$target/$entry" ] && [ ! -f "$target/$entry" ]; then
      die "destination is not a regular file: $entry"
    fi
  done <"$work/destinations"
  echo "Backing up before replacement. External writers and provisioning commands must already be stopped."
  (cd "$target" && ./backup.sh --out "$work/database-backups")
  previous="$work/previous"
  mkdir "$previous"
  : >"$work/replaced-files"
  while IFS= read -r entry; do
    [ -f "$bundle/$entry" ] || continue
    printf '%s\n' "$entry" >>"$work/replaced-files"
    if [ -f "$target/$entry" ]; then
      mkdir -p "$previous/$(dirname "$entry")"
      cp -p "$target/$entry" "$previous/$entry"
    fi
  done <"$work/files"
  cp -p "$target/.env" "$previous/.env"
  if [ -f "$target/compose.override.yml" ]; then cp -p "$target/compose.override.yml" "$previous/compose.override.yml"; fi
  # Snapshot private configuration and signing keys without copying MongoDB data or application logs.
  for service in auth-server core-server migrator; do
    mkdir -p "$previous/volumes/$service"
    if [ -f "$target/volumes/$service/config.json" ]; then
      cp -p "$target/volumes/$service/config.json" "$previous/volumes/$service/config.json"
    fi
  done
  if [ -d "$target/volumes/auth-server/keys" ]; then cp -Rp "$target/volumes/auth-server/keys" "$previous/volumes/auth-server/keys"; fi
  echo "Recovery snapshot: $previous; database backup: $work/database-backups"
  # The exit trap restores replaced files on copy errors and catchable interruptions.
  replacing=1
  while IFS= read -r entry; do
    mkdir -p "$target/$(dirname "$entry")"
    cp -p "$bundle/$entry" "$target/$entry"
  done <"$work/replaced-files"
  cat "$work/candidate.env" >"$target/.env"
  replacing=0
  echo "Applied $version. Services remain stopped. Review configuration, pull images, run migrations and verify startup."
  echo "Keep $work until verification and the rollback window succeed; then clean it up per your retention policy."
}

# Parse the complete function before replacing this script's own on-disk file.
main "$@"
