#!/usr/bin/env bash
set -euo pipefail

ROOT="${OPENCLAW_WORKSPACE_ROOT:-${HOME}/.openclaw/workspace}"
exec node "$ROOT/scripts/openclaw_prompt_const_monitor.mjs" "$@"
