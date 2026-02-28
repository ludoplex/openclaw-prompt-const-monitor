#!/usr/bin/env bash
set -euo pipefail

HOME_DIR="${HOME:-/home/user}"
LAB_ROOT="${LAB_ROOT:-${HOME_DIR}/.openclaw/runtime-lab}"
STATE_FILE="${LAB_ROOT}/state.env"
COPIES_DIR="${LAB_ROOT}/copies"
MONITOR_DIR="${LAB_ROOT}/monitor"
SERVICE_NAME="${SERVICE_NAME:-openclaw-prompt-monitor.service}"
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_FILE="${SYSTEMD_DIR}/${SERVICE_NAME}"
ENV_FILE="${MONITOR_DIR}/service.env"
RUNNER="${MONITOR_DIR}/run-monitor.sh"
DEFAULT_AGENTS_ROOT="${DEFAULT_AGENTS_ROOT:-${HOME_DIR}/.openclaw/agents}"
DEFAULT_INTERVAL="${DEFAULT_INTERVAL:-2}"

info() { printf "[prompt-monitor-service] %s\n" "$*"; }
err() { printf "[prompt-monitor-service] ERROR: %s\n" "$*" >&2; }

usage() {
  cat <<'EOF'
Usage:
  openclaw-prompt-monitor-service.sh install [copy-name] [--interval <sec>] [--agents-root <dir>]
  openclaw-prompt-monitor-service.sh start
  openclaw-prompt-monitor-service.sh stop
  openclaw-prompt-monitor-service.sh restart
  openclaw-prompt-monitor-service.sh status
  openclaw-prompt-monitor-service.sh logs [--lines <n>]
  openclaw-prompt-monitor-service.sh uninstall

Notes:
- install creates a baseline for the selected copy and enables + starts the user service.
- if copy-name is omitted, install tries ACTIVE_COPY from LAB_ROOT/state.env.
EOF
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    err "missing command: $1"
    exit 2
  }
}

resolve_active_copy_name() {
  if [[ ! -f "$STATE_FILE" ]]; then
    err "no state file found at ${STATE_FILE}; provide copy-name explicitly"
    exit 2
  fi
  # shellcheck disable=SC1090
  source "$STATE_FILE"
  local active="${ACTIVE_COPY:-}"
  [[ -n "$active" ]] || {
    err "ACTIVE_COPY not set in ${STATE_FILE}; provide copy-name explicitly"
    exit 2
  }
  basename "$active"
}

resolve_copy_dir() {
  local copy_name="$1"
  printf "%s/%s" "$COPIES_DIR" "$copy_name"
}

write_runner() {
  mkdir -p "$MONITOR_DIR"
  cat >"$RUNNER" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
: "${LAB_ROOT:=${HOME}/.openclaw/runtime-lab}"
ENV_FILE="${1:-${LAB_ROOT}/monitor/service.env}"
[[ -f "$ENV_FILE" ]] || {
  echo "[prompt-monitor-service] ERROR: missing env file: ${ENV_FILE}" >&2
  exit 2
}
# shellcheck disable=SC1090
source "$ENV_FILE"
exec "$MONITOR_BIN" watch --baseline "$BASELINE_PATH" --interval "$INTERVAL_SEC" --agents-root "$AGENTS_ROOT"
EOF
  chmod +x "$RUNNER"
}

write_unit_file() {
  mkdir -p "$SYSTEMD_DIR"
  cat >"$UNIT_FILE" <<EOF
[Unit]
Description=OpenClaw Prompt Const Drift Monitor
After=default.target

[Service]
Type=simple
ExecStart=${RUNNER} ${ENV_FILE}
Restart=always
RestartSec=2
NoNewPrivileges=true

[Install]
WantedBy=default.target
EOF
}

write_env_file() {
  local copy_name="$1"
  local monitor_bin="$2"
  local baseline_path="$3"
  local interval_sec="$4"
  local agents_root="$5"
  mkdir -p "$MONITOR_DIR"
  cat >"$ENV_FILE" <<EOF
COPY_NAME=${copy_name}
MONITOR_BIN=${monitor_bin}
BASELINE_PATH=${baseline_path}
INTERVAL_SEC=${interval_sec}
AGENTS_ROOT=${agents_root}
EOF
}

install_service() {
  local copy_name="$1"
  local interval_sec="$2"
  local agents_root="$3"

  local copy_dir monitor_bin baseline_path
  copy_dir="$(resolve_copy_dir "$copy_name")"
  [[ -d "$copy_dir" ]] || {
    err "copy not found: ${copy_dir}"
    exit 2
  }

  monitor_bin="${copy_dir}/tooling/bin/openclaw-prompt-monitor.sh"
  [[ -x "$monitor_bin" ]] || {
    err "monitor app not found or not executable: ${monitor_bin}"
    err "run: /home/user/.openclaw/workspace/scripts/openclaw-runtime-lab.sh equip ${copy_name}"
    exit 2
  }

  baseline_path="${copy_dir}/tooling/baseline-service.json"
  "$monitor_bin" baseline --out "$baseline_path"

  write_runner
  write_env_file "$copy_name" "$monitor_bin" "$baseline_path" "$interval_sec" "$agents_root"
  write_unit_file

  systemctl --user daemon-reload
  systemctl --user enable --now "$SERVICE_NAME"

  info "installed + started ${SERVICE_NAME}"
  info "unit: ${UNIT_FILE}"
  info "env: ${ENV_FILE}"
  info "baseline: ${baseline_path}"
}

status_service() {
  systemctl --user status "$SERVICE_NAME" --no-pager
}

logs_service() {
  local lines="${1:-120}"
  journalctl --user -u "$SERVICE_NAME" -n "$lines" --no-pager
}

uninstall_service() {
  if systemctl --user list-unit-files | grep -q "^${SERVICE_NAME}"; then
    systemctl --user disable --now "$SERVICE_NAME" || true
  fi
  rm -f "$UNIT_FILE"
  systemctl --user daemon-reload
  info "uninstalled ${SERVICE_NAME}"
}

parse_install_args() {
  local maybe_copy="${1:-}"
  local copy_name=""
  local interval_sec="$DEFAULT_INTERVAL"
  local agents_root="$DEFAULT_AGENTS_ROOT"

  if [[ -n "$maybe_copy" && "$maybe_copy" != --* ]]; then
    copy_name="$maybe_copy"
    shift
  fi

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --interval)
        interval_sec="${2:-}"
        shift 2
        ;;
      --agents-root)
        agents_root="${2:-}"
        shift 2
        ;;
      *)
        err "unknown install option: $1"
        exit 2
        ;;
    esac
  done

  [[ -n "$interval_sec" ]] || {
    err "--interval requires a value"
    exit 2
  }
  [[ -n "$agents_root" ]] || {
    err "--agents-root requires a value"
    exit 2
  }
  if [[ -z "$copy_name" ]]; then
    copy_name="$(resolve_active_copy_name)"
  fi

  printf "%s\n%s\n%s\n" "$copy_name" "$interval_sec" "$agents_root"
}

main() {
  need_cmd systemctl
  need_cmd journalctl
  need_cmd node

  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    install)
      mapfile -t install_args < <(parse_install_args "$@")
      install_service "${install_args[0]}" "${install_args[1]}" "${install_args[2]}"
      ;;
    start)
      systemctl --user start "$SERVICE_NAME"
      ;;
    stop)
      systemctl --user stop "$SERVICE_NAME"
      ;;
    restart)
      systemctl --user restart "$SERVICE_NAME"
      ;;
    status)
      status_service
      ;;
    logs)
      local lines=120
      if [[ "${1:-}" == "--lines" ]]; then
        lines="${2:-120}"
      fi
      logs_service "$lines"
      ;;
    uninstall)
      uninstall_service
      ;;
    -h|--help|"")
      usage
      ;;
    *)
      err "unknown command: ${cmd}"
      usage
      exit 2
      ;;
  esac
}

main "$@"
