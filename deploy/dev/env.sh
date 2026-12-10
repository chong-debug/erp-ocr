# shellcheck shell=sh
# Shared environment for host development and its optional Docker dependencies.
dev_stack=${DEV_STACK_DIR:?set DEV_STACK_DIR before sourcing this file}
repo=$(CDPATH='' cd "$dev_stack/../.." && pwd)
dev_env="$dev_stack/.env"
if [ -f "$dev_env" ]; then
  # Preserve explicitly supplied settings over values read from the stack .env file.
  project_name_is_set=${PROJECT_NAME+x}
  project_name_override=${PROJECT_NAME-}
  infra_dir_is_set=${INFRA_DIR+x}
  infra_dir_override=${INFRA_DIR-}
  dev_session_is_set=${DEV_SESSION+x}
  dev_session_override=${DEV_SESSION-}
  core_port_is_set=${CORE_PORT+x}
  core_port_override=${CORE_PORT-}
  auth_port_is_set=${AUTH_PORT+x}
  auth_port_override=${AUTH_PORT-}
  web_dev_port_is_set=${WEB_DEV_PORT+x}
  web_dev_port_override=${WEB_DEV_PORT-}
  mongo_port_is_set=${MONGO_PORT+x}
  mongo_port_override=${MONGO_PORT-}
  tz_is_set=${TZ+x}
  tz_override=${TZ-}
  set -a
  # shellcheck disable=SC1090 # The stack .env file is runtime operator configuration.
  . "$dev_env"
  set +a
  [ -z "$project_name_is_set" ] || PROJECT_NAME=$project_name_override
  [ -z "$infra_dir_is_set" ] || INFRA_DIR=$infra_dir_override
  [ -z "$dev_session_is_set" ] || DEV_SESSION=$dev_session_override
  [ -z "$core_port_is_set" ] || CORE_PORT=$core_port_override
  [ -z "$auth_port_is_set" ] || AUTH_PORT=$auth_port_override
  [ -z "$web_dev_port_is_set" ] || WEB_DEV_PORT=$web_dev_port_override
  [ -z "$mongo_port_is_set" ] || MONGO_PORT=$mongo_port_override
  [ -z "$tz_is_set" ] || TZ=$tz_override
fi

common_git=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)
shared_repo=$(CDPATH='' cd "$common_git/.." && pwd)
[ -n "${PROJECT_NAME:-}" ] || PROJECT_NAME='erp-ocr'
export PROJECT_NAME
[ -n "${CORE_PORT:-}" ] || CORE_PORT='3100'
export CORE_PORT
[ -n "${AUTH_PORT:-}" ] || AUTH_PORT='3101'
export AUTH_PORT
[ -n "${WEB_DEV_PORT:-}" ] || WEB_DEV_PORT='5180'
export WEB_DEV_PORT
[ -n "${MONGO_PORT:-}" ] || MONGO_PORT='27118'
export MONGO_PORT

case "$PROJECT_NAME" in
  '' | [!a-z0-9]* | *[!a-z0-9_-]*) echo "error: set PROJECT_NAME to the initialized project slug" >&2; exit 1 ;;
esac
export INFRA_DIR="${INFRA_DIR:-$shared_repo/deploy/dev/volumes}"
case "$INFRA_DIR" in /*) ;; *) echo "error: INFRA_DIR must be an absolute path" >&2; exit 1 ;; esac
