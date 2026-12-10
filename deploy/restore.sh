#!/bin/sh
# Put a backup from backup.sh back into a stack's database: the way back from a data migration that ran but was wrong.
# The database becomes exactly what the backup holds: everything written since is lost.
#
#   1. Shows the backup's backup.txt and asks to go on (type the word restore).
#   2. Checks the archive is whole, before anything changes.
#   3. Stops every service but Mongo, so nothing writes during or after the restore.
#   4. Drops every database (but Mongo's own), then restores the backup into the empty instance.
#
# The other services stay stopped. Check the images recorded in backup.txt and the deployment's release configuration,
# then start the stack with `docker compose up -d`.
#
# Usage: restore.sh [STACK] BACKUP [options]
#   STACK        a stack folder, or the name of one next to this script (dev, preview, prod). Default: the folder this script
#                is in, when it holds a compose.yml (a deployment from the release bundle)
#   BACKUP       a backup folder from backup.sh (backups/<time>)
#   -y, --yes    no question (unattended operation)
#   -h, --help
#
# Needs docker. Example:
#   cd /path/to/deployment && ./restore.sh backups/<timestamp>
set -eu

yes=0
positional_count=0
first_arg=
second_arg=

die() {
  echo "error: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    -y | --yes) yes=1; shift ;;
    -h | --help) sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option: $1 (see --help)" ;;
    *)
      positional_count=$((positional_count + 1))
      case "$positional_count" in
        1) first_arg=$1 ;;
        2) second_arg=$1 ;;
        *) die "which backup? (see --help)" ;;
      esac
      shift
      ;;
  esac
done
case "$positional_count" in
  1) stack='' backup=$first_arg ;;
  2) stack=$first_arg backup=$second_arg ;;
  *) die "which backup? (see --help)" ;;
esac

here=$(CDPATH='' cd "$(dirname "$0")" && pwd)

# compose.yml since deploy/; docker-compose.yml on servers set up before it.
has_compose() { [ -f "$1/compose.yml" ] || [ -f "$1/docker-compose.yml" ]; }

if [ -z "$stack" ]; then
  has_compose "$here" || die "which stack? e.g. $0 preview BACKUP (see --help)"
  stack_dir="$here"
elif [ -d "$here/$stack" ]; then
  stack_dir="$(cd "$here/$stack" && pwd)"
elif [ -d "$stack" ]; then
  stack_dir="$(cd "$stack" && pwd)"
else
  die "no stack $stack"
fi
has_compose "$stack_dir" || die "$stack_dir has no compose.yml"
command -v docker >/dev/null 2>&1 || die "need docker"
if [ "$stack_dir" = "$here/dev" ]; then
  DEV_STACK_DIR="$here/dev"
  export DEV_STACK_DIR
  . "$here/dev/env.sh"
fi

[ -d "$backup" ] || die "no backup folder $backup"
backup="$(cd "$backup" && pwd)"
archive="$backup/mongo.archive.gz"
[ -f "$archive" ] || die "$backup has no mongo.archive.gz (a backup.sh folder; one ending in .partial never finished)"

# docker compose in the stack folder: its compose file, compose.override.yml and .env, as the operator's own commands.
compose() { (cd "$stack_dir" && docker compose "$@"); }

# Initialize the host-development replica set after stopping its writers.

# --- 1. Confirm ------------------------------------------------------------------------------------------------------

echo "Restoring into the database of $stack_dir"
echo "the backup $backup:"
sed 's/^/  /' "$backup/backup.txt" 2>/dev/null || echo "  (no backup.txt)"
echo "Every database in the stack is replaced by the backup; what was written since it is lost."
if [ "$yes" = 0 ]; then
  [ -t 0 ] || die "not on a terminal: pass --yes to restore without asking"
  printf '%s' 'Type restore to go on: ' >&2
  IFS= read -r answer || answer=''
  [ "$answer" = restore ] || die "stopped: nothing changed"
fi

# --- 2. Archive whole ------------------------------------------------------------------------------------------------

echo "Checking the archive."
# gzip -t reads it all; it runs in the Mongo image, so the host needs nothing but docker.
compose run --rm --no-deps -T --entrypoint gzip mongo -t <"$archive" ||
  die "$archive is damaged: nothing changed"

# --- 3. Writers stopped ----------------------------------------------------------------------------------------------

services=$(compose config --services) || die "could not read services from Compose configuration"
printf '%s\n' "$services" | grep -qx mongo || die "Compose configuration has no mongo service"
others=$(printf '%s\n' "$services" | grep -vx mongo || true)
echo "Stopping $others."
old_ifs=$IFS
IFS=$(printf '\nx')
IFS=${IFS%x}
set -f
# Split service names by newline; Compose service names contain no whitespace.
# shellcheck disable=SC2086
set -- $others
IFS=$old_ifs
if [ "$#" -gt 0 ]; then compose stop "$@"; fi
# Mongo up and primary: the one-shot init service waits for that (and starts Mongo when it is down).
compose run --rm mongo-replica-init >/dev/null

# --- 4. Drop and restore ---------------------------------------------------------------------------------------------

echo "Dropping the databases."
compose exec -T mongo mongosh --quiet --eval '
  for (const { name } of db.adminCommand({ listDatabases: 1 }).databases) {
    if (["admin", "config", "local"].includes(name)) continue;
    db.getSiblingDB(name).dropDatabase();
    print("  dropped " + name);
  }
'
echo "Restoring."
compose exec -T mongo mongorestore --archive --gzip --oplogReplay --drop --quiet <"$archive"

echo "Restored $backup. Every service but Mongo is stopped. Check backup.txt and the stack's image configuration,"
echo "then start the stack with: docker compose up -d"
