#!/bin/sh
# Back up a stack's database: a mongodump of the whole Mongo instance, consistent to one moment (--oplog) while the
# stack keeps running. Take one before running data migrations; deployment instructions describe the migration process,
# and put it back with restore.sh.
#
# Each backup is a folder backups/<UTC time>/ beside the dev volumes, or in the selected stack folder (or under --out),
# readable by its owner only:
#   mongo.archive.gz   the dump (mongorestore --archive --gzip)
#   backup.txt         when, the images running at the time, and the data migrations the database had
#
# Before dumping, it shows the space the backup may need (the databases' data uncompressed: the gzip archive is usually
# several times smaller) and the free space where it goes, and asks to go on; with less free than that it warns, and
# with --yes it stops instead. A dump that fails (a full disk) leaves nothing behind. When Mongo is not running it is
# started, and stopped again at the end.
#
# Usage: backup.sh [STACK] [options]
#   STACK        a stack folder, or the name of one next to this script (dev, preview, prod). Default: the folder this script
#                is in, when it holds a compose.yml (a deployment from the release bundle)
#   --out DIR    where the backup folders go (default: beside dev volumes, or backups/ in the stack folder)
#   -y, --yes    no question (unattended runs); stops when the free space is less than it may need
#   -h, --help
#
# Needs docker. Examples:
#   deploy/backup.sh dev
#   deploy/backup.sh preview
#   cd /path/to/deployment && ./backup.sh
set -eu

stack=''
out=''
yes=0

die() {
  echo "error: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --out)
      [ $# -ge 2 ] || die "--out takes a folder"
      out="$2"
      shift 2
      ;;
    -y | --yes) yes=1; shift ;;
    -h | --help) sed -n '2,/^set -eu/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option: $1 (see --help)" ;;
    *)
      [ -z "$stack" ] || die "one stack at a time (got $stack and $1)"
      stack="$1"
      shift
      ;;
  esac
done

here=$(CDPATH='' cd "$(dirname "$0")" && pwd)

# compose.yml since deploy/; docker-compose.yml on servers set up before it.
has_compose() { [ -f "$1/compose.yml" ] || [ -f "$1/docker-compose.yml" ]; }

if [ -z "$stack" ]; then
  has_compose "$here" || die "which stack? e.g. $0 preview (see --help)"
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

# docker compose in the stack folder: its compose file, compose.override.yml and .env, as the operator's own commands.
compose() { (cd "$stack_dir" && docker compose "$@"); }
# mongosh in the running Mongo container; $1: the script.
mongo_eval() { compose exec -T mongo mongosh --quiet --eval "$1"; }

human() {
  awk -v bytes="$1" 'BEGIN {
    split("B KiB MiB GiB TiB", units);
    size = bytes;
    unit = 1;
    while (size >= 1024 && unit < 5) { size /= 1024; unit++; }
    printf "%.1f %s\n", size, units[unit];
  }'
}

if [ -z "$out" ]; then
  if [ "$stack_dir" = "$here/dev" ]; then
    out="$(dirname "$INFRA_DIR")/backups"
  else
    out="$stack_dir/backups"
  fi
fi
mkdir -p "$out"
out="$(cd "$out" && pwd)"

# --- Mongo running ---------------------------------------------------------------------------------------------------

started=0
if [ -z "$(compose ps --status running --quiet mongo)" ]; then
  echo "Mongo is not running: starting it for the backup."
  compose up -d --wait mongo
  started=1
fi
if [ "$stack_dir" = "$here/dev" ]; then
  compose run --rm --no-deps mongo-replica-init
fi
cleanup() {
  if [ "$started" = 1 ]; then
    echo "Stopping Mongo again."
    compose stop mongo >/dev/null
  fi
}
trap cleanup 0

# --- Estimate and confirm --------------------------------------------------------------------------------------------

# The data of every database but Mongo's own, uncompressed (bytes). Not their size on disk: recent writes are not
# there yet, so it can be far below what the archive takes.
needed=$(mongo_eval '
  let size = 0;
  for (const { name } of db.adminCommand({ listDatabases: 1 }).databases) {
    if (!["admin", "config", "local"].includes(name)) size += db.getSiblingDB(name).stats().dataSize;
  }
  print(Math.round(size));
')
free=$(($(df -Pk "$out" | awk 'NR == 2 { print $4 }') * 1024))

echo "Backing up the database of $stack_dir"
echo "  into:   $out"
echo "  needs:  up to $(human "$needed") (the data uncompressed; the archive is usually several times smaller)"
echo "  free:   $(human "$free")"
if [ "$free" -le "$needed" ]; then
  [ "$yes" = 0 ] || die "less free space in $out than the backup may need: free some, or use --out on another disk"
  echo "  warning: less free space than the backup may need: if the disk fills up, the dump fails and is removed"
fi

if [ "$yes" = 0 ]; then
  [ -t 0 ] || die "not on a terminal: pass --yes to back up without asking"
  printf '%s' 'Go on? [y/N] ' >&2
  IFS= read -r answer || answer=''
  case "$answer" in y | Y | yes) ;; *) die "stopped: nothing written" ;; esac
fi

# --- Dump ------------------------------------------------------------------------------------------------------------

name=$(date -u +%Y-%m-%dT%H%M%SZ)
dir="$out/$name"
[ ! -e "$dir" ] || die "$dir exists"
# Written as .partial and renamed at the end: a folder without the suffix is a complete backup.
partial="$dir.partial"
umask 077
mkdir "$partial"
trap 'rm -rf "$partial"; cleanup' 0

{
  echo "created     $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "stack       $stack_dir"
  echo "images running:"
  compose ps --format '{{.Service}}  {{.Image}}' | sort | sed 's/^/  /'
  echo "data migrations recorded:"
  mongo_eval '
    for (const { name } of db.adminCommand({ listDatabases: 1 }).databases) {
      const runs = db.getSiblingDB(name).getCollection("_migrations").find().sort({ _id: 1 }).toArray();
      for (const run of runs) print("  " + name + "  " + run._id);
    }
  '
} >"$partial/backup.txt"

compose exec -T mongo mongodump --archive --gzip --oplog --quiet >"$partial/mongo.archive.gz"
mv "$partial" "$dir"
trap cleanup 0

echo "Backup: $dir ($(du -sh "$dir" | cut -f1))"
echo "Put it back with: $(dirname "$0")/restore.sh $( [ "$stack_dir" = "$here" ] || echo "$stack_dir ")$dir"
