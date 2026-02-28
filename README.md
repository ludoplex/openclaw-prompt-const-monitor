# OpenClaw Prompt Const Monitor

Monitor OpenClaw prompt-constant drift and runtime metadata drift from JS bundles and session artifacts.

## Files
- `scripts/openclaw_prompt_const_monitor.mjs`
- `scripts/openclaw_prompt_toolkit.mjs`
- `scripts/openclaw-prompt-monitor.sh`
- `scripts/openclaw-prompt-monitor-service.sh`
- `config/openclaw_prompt_targets.json`

## Quick Start
```bash
./scripts/openclaw-prompt-monitor.sh baseline --out /tmp/baseline.json --registry config/openclaw_prompt_targets.json
./scripts/openclaw-prompt-monitor.sh check --baseline /tmp/baseline.json --registry config/openclaw_prompt_targets.json
./scripts/openclaw-prompt-monitor.sh watch --baseline /tmp/baseline.json --interval 2 --registry config/openclaw_prompt_targets.json
```
