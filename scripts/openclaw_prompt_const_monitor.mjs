#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  buildSnapshot,
  classifyTextDelta,
  loadJson,
  loadRegistry,
  sampleRuntimeMetadata,
  summarizeDelta,
  utcNowIso,
  writeJson
} from "./openclaw_prompt_toolkit.mjs";

const HOME_DIR = process.env.HOME || "/home/user";
const DEFAULT_WORKSPACE_ROOT =
  process.env.OPENCLAW_WORKSPACE_ROOT || path.join(HOME_DIR, ".openclaw", "workspace");
const DEFAULT_AGENTS_ROOT = process.env.OPENCLAW_AGENTS_ROOT || path.join(HOME_DIR, ".openclaw", "agents");
const DEFAULT_BASELINE_PATH = path.join(
  DEFAULT_WORKSPACE_ROOT,
  "state",
  "prompt-const-monitor",
  "baseline.json"
);

function usage() {
  console.log(
    [
      "Usage:",
      "  node scripts/openclaw_prompt_const_monitor.mjs baseline [--out <json>] [--registry <json>]",
      "  node scripts/openclaw_prompt_const_monitor.mjs check --baseline <json> [--runtime-metadata] [--agents-root <dir>] [--registry <json>]",
      "  node scripts/openclaw_prompt_const_monitor.mjs watch --baseline <json> [--interval <sec>] [--registry <json>] [--agents-root <dir>]",
      "",
      "Exit codes:",
      "  0: no drift",
      "  1: drift detected (check)",
      "  2: argument/runtime error"
    ].join("\n")
  );
}

function parseArgs(argv) {
  const args = [...argv];
  const command = args.shift();
  const opts = { command, interval: 2, agentsRoot: DEFAULT_AGENTS_ROOT };
  while (args.length > 0) {
    const a = args.shift();
    if (a === "--registry") opts.registry = args.shift();
    else if (a === "--out") opts.out = args.shift();
    else if (a === "--baseline") opts.baseline = args.shift();
    else if (a === "--runtime-metadata") opts.runtimeMetadata = true;
    else if (a === "--interval") opts.interval = Number(args.shift());
    else if (a === "--agents-root") opts.agentsRoot = args.shift();
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function defaultBaselinePath() {
  return DEFAULT_BASELINE_PATH;
}

function compareSnapshots(base, cur) {
  const fileChanges = [];
  const inventoryChanges = [];
  const targetChanges = [];
  const targetMissing = [];
  const targetAdded = [];

  const baseFiles = base.files || {};
  const curFiles = cur.files || {};
  for (const [file, oldEntry] of Object.entries(baseFiles)) {
    const now = curFiles[file];
    if (!now) {
      fileChanges.push({ file, status: "missing_now" });
      continue;
    }
    if (oldEntry.sha256 && now.sha256 && oldEntry.sha256 !== now.sha256) {
      fileChanges.push({ file, status: "hash_changed", old_hash: oldEntry.sha256, new_hash: now.sha256 });
    }
  }

  const baseTargets = base.targets || {};
  const curTargets = cur.targets || {};
  for (const [key, oldTarget] of Object.entries(baseTargets)) {
    const now = curTargets[key];
    if (!now) {
      targetMissing.push({ key, target_id: oldTarget.target_id, file: oldTarget.file });
      continue;
    }
    if (oldTarget.value_hash !== now.value_hash) {
      const oldText = String(oldTarget.value_text || "");
      const newText = String(now.value_text || "");
      targetChanges.push({
        key,
        target_id: oldTarget.target_id,
        file: oldTarget.file,
        ...summarizeDelta(oldText, newText)
      });
    }
  }
  for (const [key, target] of Object.entries(curTargets)) {
    if (!Object.prototype.hasOwnProperty.call(baseTargets, key)) {
      targetAdded.push({ key, target_id: target.target_id, file: target.file });
    }
  }

  const trackedFiles = new Set([...Object.keys(baseFiles), ...Object.keys(curFiles)]);
  const baseInventory = base.dir_js_inventory || {};
  const curInventory = cur.dir_js_inventory || {};
  for (const [file, oldEntry] of Object.entries(baseInventory)) {
    if (trackedFiles.has(file)) continue;
    const now = curInventory[file];
    if (!now) {
      inventoryChanges.push({ file, status: "missing_now" });
      continue;
    }
    if (oldEntry.sha256 && now.sha256 && oldEntry.sha256 !== now.sha256) {
      inventoryChanges.push({ file, status: "hash_changed", old_hash: oldEntry.sha256, new_hash: now.sha256 });
    }
  }
  for (const file of Object.keys(curInventory)) {
    if (trackedFiles.has(file)) continue;
    if (!Object.prototype.hasOwnProperty.call(baseInventory, file)) {
      inventoryChanges.push({ file, status: "added_now" });
    }
  }

  return {
    fileChanges,
    inventoryChanges,
    targetChanges,
    targetMissing,
    targetAdded
  };
}

function printCheckReport(diff) {
  if (
    diff.fileChanges.length === 0 &&
    diff.inventoryChanges.length === 0 &&
    diff.targetChanges.length === 0 &&
    diff.targetMissing.length === 0 &&
    diff.targetAdded.length === 0
  ) {
    console.log("No prompt-constant drift detected.");
    return false;
  }

  console.log("Prompt drift detected:");
  for (const c of diff.fileChanges) {
    if (c.status === "hash_changed") {
      console.log(`- file hash changed: ${c.file}`);
    } else {
      console.log(`- file missing: ${c.file}`);
    }
  }
  for (const c of diff.inventoryChanges) {
    if (c.status === "hash_changed") {
      console.log(`- untracked js changed: ${c.file}`);
    } else if (c.status === "added_now") {
      console.log(`- untracked js added: ${c.file}`);
    } else {
      console.log(`- untracked js missing: ${c.file}`);
    }
  }
  for (const c of diff.targetChanges) {
    console.log(
      `- target changed: ${c.file} :: ${c.target_id} (${c.classification}, old=${c.old_len}, new=${c.new_len}, delta=${c.delta})`
    );
  }
  for (const c of diff.targetMissing) {
    console.log(`- target missing: ${c.file} :: ${c.target_id}`);
  }
  for (const c of diff.targetAdded) {
    console.log(`- target added: ${c.file} :: ${c.target_id}`);
  }
  return true;
}

function printRuntimeMetadataEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return false;
  console.log("Runtime metadata drift detected:");
  for (const evt of events) {
    if (evt.type === "prompt_chars_changed") {
      console.log(
        `- ${evt.key} chars ${evt.old_chars} -> ${evt.new_chars} (${evt.classification}, delta=${evt.delta})`
      );
    } else if (evt.type === "session_added") {
      console.log(`- ${evt.key} session added (chars=${evt.chars})`);
    } else if (evt.type === "session_removed") {
      console.log(`- ${evt.key} session removed`);
    }
  }
  return true;
}

function compareRuntimeMetadata(prev, cur) {
  const events = [];
  for (const [key, now] of Object.entries(cur)) {
    if (!Object.prototype.hasOwnProperty.call(prev, key)) {
      events.push({ key, type: "session_added", chars: now.chars });
      continue;
    }
    const old = prev[key];
    if (old.chars !== now.chars) {
      const oldText = "x".repeat(Math.max(0, old.chars));
      const newText = "x".repeat(Math.max(0, now.chars));
      events.push({
        key,
        type: "prompt_chars_changed",
        classification: classifyTextDelta(oldText, newText),
        old_chars: old.chars,
        new_chars: now.chars,
        delta: now.chars - old.chars,
        model: now.model
      });
    }
  }
  for (const key of Object.keys(prev)) {
    if (!Object.prototype.hasOwnProperty.call(cur, key)) {
      events.push({ key, type: "session_removed" });
    }
  }
  return events;
}

async function sleepMs(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function cmdBaseline(registry, outPath, agentsRoot) {
  const snap = buildSnapshot(registry);
  snap.runtime_metadata_root = agentsRoot;
  snap.runtime_metadata = sampleRuntimeMetadata(agentsRoot);
  writeJson(outPath, snap);
  console.log(`Baseline written: ${outPath}`);
}

function cmdCheck(registry, baselinePath, runtimeMetadata, agentsRoot) {
  const base = loadJson(baselinePath);
  const cur = buildSnapshot(registry);
  const diff = compareSnapshots(base, cur);
  let changed = printCheckReport(diff);

  if (runtimeMetadata) {
    const prevRuntime =
      base.runtime_metadata && typeof base.runtime_metadata === "object" ? base.runtime_metadata : {};
    const nowRuntime = sampleRuntimeMetadata(agentsRoot);
    const runtimeEvents = compareRuntimeMetadata(prevRuntime, nowRuntime);
    if (runtimeEvents.length > 0) {
      changed = true;
      printRuntimeMetadataEvents(runtimeEvents);
    }
  }
  process.exit(changed ? 1 : 0);
}

async function cmdWatch(registry, baselinePath, intervalSec, agentsRoot) {
  let base = loadJson(baselinePath);
  let prevRuntime =
    base.runtime_metadata && typeof base.runtime_metadata === "object"
      ? base.runtime_metadata
      : sampleRuntimeMetadata(agentsRoot);
  console.log(`watch started: ${utcNowIso()}`);
  console.log(`baseline: ${baselinePath}`);
  console.log(`registry: ${registry.sourcePath}`);
  console.log(`interval: ${intervalSec}s`);
  console.log(`agents_root: ${agentsRoot}`);
  console.log("");

  while (true) {
    const cur = buildSnapshot(registry);
    const diff = compareSnapshots(base, cur);
    const changed =
      diff.fileChanges.length > 0 ||
      diff.inventoryChanges.length > 0 ||
      diff.targetChanges.length > 0 ||
      diff.targetMissing.length > 0 ||
      diff.targetAdded.length > 0;
    if (changed) {
      console.log(`[${utcNowIso()}] prompt-drift`);
      printCheckReport(diff);
      console.log("");
      base = cur;
    }

    const nowRuntime = sampleRuntimeMetadata(agentsRoot);
    const runtimeEvents = compareRuntimeMetadata(prevRuntime, nowRuntime);
    if (runtimeEvents.length > 0) {
      console.log(`[${utcNowIso()}] runtime-metadata-drift`);
      printRuntimeMetadataEvents(runtimeEvents);
      console.log("");
    }
    prevRuntime = nowRuntime;
    await sleepMs(Math.max(250, Math.floor(intervalSec * 1000)));
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    usage();
    process.exit(2);
  }

  if (!opts.command || opts.help) {
    usage();
    process.exit(opts.help ? 0 : 2);
  }

  const registry = loadRegistry(opts.registry);

  if (opts.command === "baseline") {
    const out = path.resolve(opts.out || defaultBaselinePath());
    cmdBaseline(registry, out, path.resolve(opts.agentsRoot));
    return;
  }

  if (opts.command === "check") {
    const baselinePath = path.resolve(opts.baseline || defaultBaselinePath());
    if (!fs.existsSync(baselinePath)) {
      throw new Error(`Baseline not found: ${baselinePath}`);
    }
    cmdCheck(registry, baselinePath, Boolean(opts.runtimeMetadata), path.resolve(opts.agentsRoot));
    return;
  }

  if (opts.command === "watch") {
    const baselinePath = path.resolve(opts.baseline || defaultBaselinePath());
    if (!fs.existsSync(baselinePath)) {
      throw new Error(`Baseline not found: ${baselinePath}`);
    }
    await cmdWatch(registry, baselinePath, opts.interval || 2, path.resolve(opts.agentsRoot));
    return;
  }

  throw new Error(`Unknown command: ${opts.command}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
