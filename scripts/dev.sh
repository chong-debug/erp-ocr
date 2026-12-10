#!/bin/sh
# Configure and run the development applications on the host.
# Usage: scripts/dev.sh COMMAND [ARGS]
#   setup              create host application configs and seed the service key
#   up                 ensure the host app windows exist or attach to their tmux session
#   attach             attach to the existing app session
#   down               stop the host app session
#   guide              show tmux shortcuts and the dev README
#   run APP [ARGS]     run a host service from deploy/dev/services.json
#   loop APP [ARGS]    run a host service with an Enter-to-restart prompt (used by tmux windows)
#   -h, --help
# Needs Git, Node and pnpm. 'up', 'attach', and 'down' also need tmux.
set -eu

die() { echo "error: $*" >&2; exit 1; }

repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"

if [ "${1:-}" = -h ] || [ "${1:-}" = --help ] || { [ "${1:-}" = setup ] && { [ "${2:-}" = -h ] || [ "${2:-}" = --help ]; }; }; then
  sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi

DEV_STACK_DIR="$repo/deploy/dev"
export DEV_STACK_DIR
. "$repo/deploy/dev/env.sh"
session="${DEV_SESSION:-$PROJECT_NAME-dev}"
service_runner="$repo/scripts/dev-services.mjs"
tab="$(printf '\t')"

attach() {
  if [ -n "${TMUX:-}" ]; then
    tmux switch-client -t "=$session"
  else
    tmux attach-session -t "=$session"
  fi
}

configure_tmux_status() {
  session_id="$(tmux display-message -p -t "=$session:" '#{session_id}')"
  status="$(tmux show-options -Av -t "$session_id" status-left)"
  length="$(tmux show-options -Av -t "$session_id" status-left-length)"
  case "$status" in *'#S'* | *'#{session_name}'*) ;; *)
    tmux set-option -t "$session_id" status-left "[#S] $status"
    ;;
  esac
  if [ "$length" -lt "$(( ${#session} + 3 ))" ]; then
    tmux set-option -t "$session_id" status-left-length "$((${#session} + 3))"
  fi

  while IFS="$tab" read -r window_name window_id; do
    if [ "$window_name" != help ] && ! printf '%s\n' "$1" | grep -Fxq "$window_name"; then continue; fi
    for option in window-status-format window-status-current-format; do
      format="$(tmux show-options -Avw -t "$window_id" "$option")"
      labels=$(printf '%s' "$format" | sed 's/#T/#W/g; s/#{pane_title}/#{window_name}/g')
      if [ "$labels" != "$format" ]; then
        tmux set-option -w -t "$window_id" "$option" "$labels"
      fi
    done
  done <<EOF
$(tmux list-windows -t "=$session" -F "#{window_name}${tab}#{window_id}")
EOF
}

print_guide() {
  cat <<'GUIDE'
Dev tmux shortcuts (default prefix Ctrl-b)

  Ctrl-b w     Choose a host service or the help window
  Ctrl-b n     Next window
  Ctrl-b p     Previous window
  Ctrl-b [     Scroll through logs (q to exit copy mode)
  Ctrl-b d     Detach and keep the apps running
  Ctrl-b ?     Show tmux key bindings

  If an app exits or you stop it with Ctrl-C, press Enter to restart it.
  Press Ctrl-C at the restart prompt to close that app window.
  Run scripts/dev.sh up to restore any missing app windows.

  scripts/dev.sh attach    Return to the apps
  scripts/dev.sh down      Stop the host apps

Dev README (deploy/dev/README.md)

GUIDE
  cat "$repo/deploy/dev/README.md"
}

has_window() {
  tmux list-windows -t "=$session" -F '#{window_name}' | grep -Fxq "$1"
}

ensure_app_window() {
  if has_window "$2"; then return; fi

  tmux new-window -d -t "=$session:" -n "$2" -c "$repo" \
    env PROJECT_NAME="$PROJECT_NAME" DEV_SESSION="$session" INFRA_DIR="$INFRA_DIR" WEB_DEV_PORT="$WEB_DEV_PORT" \
    "$repo/scripts/dev.sh" loop "$1"
}

run_restart_loop() {
  app="$1"
  interrupted=0
  waiting_for_restart=0
  shift

  on_interrupt() {
    if [ "$waiting_for_restart" -eq 1 ]; then exit 0; else interrupted=1; fi
  }
  trap on_interrupt INT
  while true; do
    interrupted=0
    if "$repo/scripts/dev.sh" run "$app" "$@"; then
      status=0
    else
      status=$?
    fi

    if [ "$interrupted" -eq 1 ]; then
      printf '\n%s stopped by Ctrl+C.\n' "$app"
    else
      printf '\n%s exited with status %s.\n' "$app" "$status"
    fi
    interrupted=0
    waiting_for_restart=1
    printf 'Press Enter to restart %s, or Ctrl+C to close this window.\n' "$app"
    if ! IFS= read -r _; then break; fi
    waiting_for_restart=0
  done
  trap - INT
}

command="${1:-}"
[ "$#" -eq 0 ] || shift
case "$command" in
  setup)
    [ "$#" -eq 0 ] || die "setup takes no arguments"
    exec "$repo/deploy/setup.sh" dev
    ;;
  up)
    command -v tmux >/dev/null || die "install tmux or use scripts/dev.sh run in separate terminals"
    apps="$(node "$service_runner" session-services)" || exit 1
    created_session=0
    if ! tmux has-session -t "=$session" 2>/dev/null; then
      IFS="$tab" read -r first_app first_label <<EOF
$apps
EOF
      tmux new-session -d -s "$session" -n "$first_label" -c "$repo" \
        env PROJECT_NAME="$PROJECT_NAME" DEV_SESSION="$session" INFRA_DIR="$INFRA_DIR" WEB_DEV_PORT="$WEB_DEV_PORT" \
        "$repo/scripts/dev.sh" loop "$first_app"
      created_session=1
      trap 'tmux kill-session -t "=$session" 2>/dev/null || true' 0
    fi

    while IFS="$tab" read -r app label; do
      ensure_app_window "$app" "$label"
    done <<EOF
$apps
EOF
    if ! tmux list-windows -t "=$session" -F '#{window_name}' | grep -Fx 'help' >/dev/null; then
      # shellcheck disable=SC2016 # This is the command string passed to the child Bash.
      tmux new-window -d -t "=$session:" -n help -c "$repo" sh -c '
        while "$1" guide; do
          printf "\nPress Enter to reopen the guide.\n"
          IFS= read -r || break
        done
      ' sh "$repo/scripts/dev.sh"
    fi
    configure_tmux_status "$(printf '%s\n' "$apps" | cut -f2)"
    if [ "$created_session" -eq 1 ]; then trap - 0; fi
    if [ -t 0 ] && [ -t 1 ]; then attach; else echo "tmux session: $session"; fi
    ;;
  attach) attach ;;
  down)
    if ! tmux has-session -t "=$session" 2>/dev/null; then
      printf 'Development session "%s" is not running; nothing to clean up.\n' "$session"
      exit 0
    fi
    windows="$(tmux list-windows -t "=$session" -F '#{window_name}')"
    tmux kill-session -t "=$session"
    if [ -n "$windows" ]; then
      window_summary=$(printf '%s\n' "$windows" | awk 'NR > 1 { printf ", " } { printf "%s", $0 }')
      printf 'Stopped development session "%s"; closed windows: %s.\n' "$session" "$window_summary"
    else
      printf 'Stopped development session "%s"; no windows were listed.\n' "$session"
    fi
    ;;
  guide)
    if [ -t 0 ] && [ -t 1 ] && command -v less >/dev/null; then
      print_guide | less
    else
      print_guide
    fi
    ;;
  run)
    exec node "$service_runner" run "$@"
    ;;
  loop)
    app="${1:-}"
    [ "$#" -eq 0 ] || shift
    node "$service_runner" check-loop "$app"
    run_restart_loop "$app" "$@"
    ;;
  *) die "unknown command: $command (see --help)" ;;
esac
