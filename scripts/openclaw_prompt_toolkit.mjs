#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const HOME_DIR = process.env.HOME || "/home/user";
const DEFAULT_WORKSPACE_ROOT =
  process.env.OPENCLAW_WORKSPACE_ROOT || path.join(HOME_DIR, ".openclaw", "workspace");
const DEFAULT_OPENCLAW_GLOBAL_ROOT =
  process.env.OPENCLAW_GLOBAL_ROOT || path.join(HOME_DIR, ".npm-global", "lib", "node_modules", "openclaw");

export const DEFAULT_BUNDLE_PATHS = [
  path.join(DEFAULT_OPENCLAW_GLOBAL_ROOT, "dist", "reply-B4B0jUCM.js"),
  path.join(DEFAULT_OPENCLAW_GLOBAL_ROOT, "dist", "subagent-registry-DOZpiiys.js")
];

export const DEFAULT_TARGETS = [
  {
    id: "HEARTBEAT_PROMPT",
    kind: "const",
    const_name: "HEARTBEAT_PROMPT",
    value_kind: "string",
    description: "Default heartbeat instruction text."
  },
  {
    id: "EXTERNAL_CONTENT_WARNING",
    kind: "const",
    const_name: "EXTERNAL_CONTENT_WARNING",
    value_kind: "string",
    description: "Prompt-injection warning for untrusted content."
  },
  {
    id: "DEFAULT_MEMORY_FLUSH_PROMPT",
    kind: "const",
    const_name: "DEFAULT_MEMORY_FLUSH_PROMPT",
    value_kind: "string",
    description: "Pre-compaction user prompt."
  },
  {
    id: "DEFAULT_MEMORY_FLUSH_SYSTEM_PROMPT",
    kind: "const",
    const_name: "DEFAULT_MEMORY_FLUSH_SYSTEM_PROMPT",
    value_kind: "string",
    description: "Pre-compaction system prompt."
  },
  {
    id: "BARE_SESSION_RESET_PROMPT",
    kind: "const",
    const_name: "BARE_SESSION_RESET_PROMPT",
    value_kind: "string",
    description: "New/reset session reply seed."
  },
  {
    id: "safetySection",
    kind: "const",
    const_name: "safetySection",
    value_kind: "array_string",
    description: "Safety section lines in the assembled system prompt."
  },
  {
    id: "inbound_meta_prompt_lines",
    kind: "function_return_array",
    function_name: "buildInboundMetaSystemPrompt",
    value_kind: "array_string",
    description: "Second treatment: runtime metadata prompt lines."
  }
];

export function utcNowIso() {
  return new Date().toISOString();
}

export function sha256Text(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function sha256File(filePath) {
  const h = crypto.createHash("sha256");
  const buf = fs.readFileSync(filePath);
  h.update(buf);
  return h.digest("hex");
}

export function loadRegistry(registryPath) {
  if (registryPath) {
    const full = path.resolve(registryPath);
    const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
    return {
      bundles: (parsed.bundles || []).map((p) => path.resolve(p)),
      targets: Array.isArray(parsed.targets) ? parsed.targets : [],
      sourcePath: full
    };
  }

  const defaultJson = path.join(DEFAULT_WORKSPACE_ROOT, "config", "openclaw_prompt_targets.json");
  if (fs.existsSync(defaultJson)) {
    return loadRegistry(defaultJson);
  }

  return {
    bundles: [...DEFAULT_BUNDLE_PATHS],
    targets: DEFAULT_TARGETS.map((t) => ({ ...t })),
    sourcePath: "<built-in-defaults>"
  };
}

export function collectBundleDirJsInventory(bundlePaths) {
  const inventory = {};
  const dirs = [...new Set((bundlePaths || []).map((p) => path.dirname(p)))];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!ent.name.endsWith(".js")) continue;
      const full = path.join(dir, ent.name);
      try {
        inventory[full] = { sha256: sha256File(full) };
      } catch {
        inventory[full] = { unreadable: true };
      }
    }
  }
  return inventory;
}

function escapeRegExp(text) {
  return String(text).replace(/[|\\{}()[\]^$+*?.-]/g, "\\$&");
}

function skipJsSpace(text, i) {
  let j = i;
  while (j < text.length && /\s/.test(text[j])) j += 1;
  return j;
}

export function findStatementEnd(text, start) {
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escape = false;
  let depthParen = 0;
  let depthBrack = 0;
  let depthBrace = 0;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    const nx = i + 1 < text.length ? text[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && nx === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "\"") {
        inDouble = false;
      }
      continue;
    }
    if (inTemplate) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && nx === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && nx === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === "\"") {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBrack += 1;
    else if (ch === "]") depthBrack = Math.max(0, depthBrack - 1);
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === ";" && depthParen === 0 && depthBrack === 0 && depthBrace === 0) return i;
  }
  throw new Error("Could not find JS statement end");
}

export function findMatchingBracket(text, start, left = "[", right = "]") {
  if (text[start] !== left) throw new Error(`Expected ${left} at ${start}`);
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escape = false;
  let depth = 0;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    const nx = i + 1 < text.length ? text[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && nx === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "\"") {
        inDouble = false;
      }
      continue;
    }
    if (inTemplate) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && nx === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && nx === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === "\"") {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === left) depth += 1;
    else if (ch === right) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Could not find closing ${right}`);
}

function decodeSimpleQuoted(token) {
  if (token.length < 2) return token;
  const q = token[0];
  if (q !== "'" && q !== "\"") return token;
  let t = token.slice(1, -1);
  t = t.replaceAll("\\\\", "\\");
  t = t.replaceAll("\\/", "/");
  t = t.replaceAll("\\n", "\n").replaceAll("\\r", "\r").replaceAll("\\t", "\t");
  t = t.replaceAll("\\'", "'").replaceAll("\\\"", "\"");
  t = t.replaceAll("\\`", "`");
  return t;
}

function decodeJsLiteralToken(token) {
  const t = token.trim();
  if (!t) return "";
  if (t.startsWith("'") || t.startsWith("\"")) return decodeSimpleQuoted(t);
  if (t.startsWith("`") && t.endsWith("`")) {
    let s = t.slice(1, -1);
    s = s.replaceAll("\\`", "`");
    s = s.replaceAll("\\n", "\n").replaceAll("\\r", "\r").replaceAll("\\t", "\t");
    return s;
  }
  return t;
}

function extractStringTokens(source) {
  const out = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch !== "'" && ch !== "\"" && ch !== "`") {
      i += 1;
      continue;
    }
    const q = ch;
    let j = i + 1;
    let esc = false;
    while (j < source.length) {
      const c = source[j];
      if (esc) {
        esc = false;
        j += 1;
        continue;
      }
      if (c === "\\") {
        esc = true;
        j += 1;
        continue;
      }
      if (c === q) break;
      j += 1;
    }
    if (j >= source.length) break;
    out.push(source.slice(i, j + 1));
    i = j + 1;
  }
  return out;
}

export function parseValueFromExpression(expression, valueKind) {
  const expr = expression.trim();
  if (valueKind === "array_string") {
    const lb = expr.indexOf("[");
    if (lb === -1) return { parsedValue: [], valueText: "" };
    const rb = findMatchingBracket(expr, lb, "[", "]");
    const arrSrc = expr.slice(lb + 1, rb);
    const items = extractStringTokens(arrSrc).map(decodeJsLiteralToken);
    return { parsedValue: items, valueText: JSON.stringify(items) };
  }

  if (valueKind === "string") {
    if (expr.startsWith("[")) {
      const rb = findMatchingBracket(expr, 0, "[", "]");
      const arrSrc = expr.slice(1, rb);
      const items = extractStringTokens(arrSrc).map(decodeJsLiteralToken);
      const tail = expr.slice(rb + 1);
      const m = tail.match(/\.join\(\s*(["'`])([\s\S]*?)\1\s*\)/);
      const delim = m ? decodeJsLiteralToken(`${m[1]}${m[2]}${m[1]}`) : "";
      const text = items.join(delim);
      return { parsedValue: text, valueText: text };
    }
    if (expr.startsWith("'") || expr.startsWith("\"") || expr.startsWith("`")) {
      const tokens = extractStringTokens(expr);
      if (tokens.length > 0) {
        const text = decodeJsLiteralToken(tokens[0]);
        return { parsedValue: text, valueText: text };
      }
    }
    return { parsedValue: expr, valueText: expr };
  }

  return { parsedValue: expr, valueText: expr };
}

export function locateConstAssignment(text, constName) {
  const reConst = new RegExp(`\\bconst\\s+${escapeRegExp(constName)}\\s*=`);
  const m = reConst.exec(text);
  if (!m) throw new Error(`const "${constName}" not found`);
  const eq = text.indexOf("=", m.index);
  if (eq < 0) throw new Error(`const "${constName}" assignment missing "="`);
  const valueStart = skipJsSpace(text, eq + 1);
  const stmtEnd = findStatementEnd(text, valueStart);
  return { valueStart, stmtEnd };
}

export function locateFunctionReturnArray(text, functionName) {
  const reFn = new RegExp(`\\bfunction\\s+${escapeRegExp(functionName)}\\s*\\(`);
  const m = reFn.exec(text);
  if (!m) throw new Error(`function "${functionName}" not found`);
  const bodyStart = text.indexOf("{", m.index + m[0].length);
  if (bodyStart < 0) throw new Error(`function "${functionName}" body not found`);
  const bodyEnd = findMatchingBracket(text, bodyStart, "{", "}");
  const fnBody = text.slice(bodyStart, bodyEnd + 1);
  const rel = fnBody.indexOf("return [");
  if (rel < 0) throw new Error(`function "${functionName}" has no return-array block`);
  const arrStart = bodyStart + rel + "return ".length;
  const arrEnd = findMatchingBracket(text, arrStart, "[", "]");
  return { arrayStart: arrStart, arrayEnd: arrEnd };
}

export function extractTargetFromFile(filePath, target) {
  const text = fs.readFileSync(filePath, "utf8");
  const kind = target.kind || "const";
  const valueKind = target.value_kind || "string";
  const targetId = target.id || target.const_name || target.function_name || "unknown";

  if (kind === "const") {
    const { valueStart, stmtEnd } = locateConstAssignment(text, target.const_name);
    const rawExpression = text.slice(valueStart, stmtEnd).trim();
    const { parsedValue, valueText } = parseValueFromExpression(rawExpression, valueKind);
    return {
      targetId,
      filePath,
      kind,
      valueKind,
      start: valueStart,
      end: stmtEnd,
      rawExpression,
      parsedValue,
      valueText,
      valueHash: sha256Text(valueText),
      meta: { const_name: target.const_name }
    };
  }

  if (kind === "function_return_array") {
    const { arrayStart, arrayEnd } = locateFunctionReturnArray(text, target.function_name);
    const rawExpression = text.slice(arrayStart, arrayEnd + 1);
    const { parsedValue, valueText } = parseValueFromExpression(rawExpression, "array_string");
    return {
      targetId,
      filePath,
      kind,
      valueKind: "array_string",
      start: arrayStart,
      end: arrayEnd + 1,
      rawExpression,
      parsedValue,
      valueText,
      valueHash: sha256Text(valueText),
      meta: { function_name: target.function_name }
    };
  }

  throw new Error(`Unsupported target kind: ${kind}`);
}

export function scanRegistry(registry) {
  const matches = [];
  const errors = [];
  for (const filePath of registry.bundles) {
    if (!fs.existsSync(filePath)) {
      errors.push({ file: filePath, target: "*", error: "file not found" });
      continue;
    }
    for (const target of registry.targets) {
      try {
        matches.push(extractTargetFromFile(filePath, target));
      } catch (err) {
        errors.push({
          file: filePath,
          target: String(target.id || target.const_name || target.function_name || "?"),
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }
  return { matches, errors };
}

export function buildSnapshot(registry) {
  const { matches, errors } = scanRegistry(registry);
  const files = {};
  for (const p of registry.bundles) {
    if (fs.existsSync(p)) files[p] = { sha256: sha256File(p) };
    else files[p] = { missing: true };
  }
  const targets = {};
  for (const m of matches) {
    const key = `${m.filePath}::${m.targetId}`;
    targets[key] = {
      target_id: m.targetId,
      file: m.filePath,
      kind: m.kind,
      value_kind: m.valueKind,
      value_hash: m.valueHash,
      value_text: m.valueText,
      parsed_value: m.parsedValue,
      meta: m.meta
    };
  }
  return {
    generated_at: utcNowIso(),
    registry_source: registry.sourcePath,
    files,
    dir_js_inventory: collectBundleDirJsInventory(registry.bundles),
    targets,
    errors
  };
}

export function writeJson(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function backupFile(filePath) {
  const stamp = new Date().toISOString().replaceAll(":", "").replaceAll("-", "").replaceAll(".", "");
  const backupPath = `${filePath}.bak.ocprompt.${stamp}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

export function renderJsString(text) {
  const normalized = String(text);
  if (normalized.includes("\n")) {
    const escaped = normalized
      .replaceAll("\\", "\\\\")
      .replaceAll("`", "\\`")
      .replaceAll("${", "\\${");
    return `\`${escaped}\``;
  }
  return JSON.stringify(normalized);
}

export function renderJsArray(items) {
  const arr = Array.isArray(items) ? items : [];
  if (arr.length === 0) return "[]";
  const lines = ["["];
  for (const item of arr) lines.push(`  ${JSON.stringify(String(item))},`);
  lines.push("]");
  return lines.join("\n");
}

export function applyTargetReplacement(text, target, replacementValue) {
  const valueKind = target.value_kind || "string";
  const kind = target.kind || "const";
  let rendered;
  if (valueKind === "array_string") {
    if (!Array.isArray(replacementValue)) {
      throw new Error(`Target "${target.id || target.const_name}" expects an array`);
    }
    rendered = renderJsArray(replacementValue);
  } else {
    rendered = renderJsString(replacementValue);
  }

  if (kind === "const") {
    const { valueStart, stmtEnd } = locateConstAssignment(text, target.const_name);
    return {
      nextText: text.slice(0, valueStart) + rendered + text.slice(stmtEnd),
      patchMeta: {
        target: target.id || target.const_name,
        const_name: target.const_name,
        start: valueStart,
        end: stmtEnd
      }
    };
  }

  if (kind === "function_return_array") {
    if (valueKind !== "array_string") {
      throw new Error("function_return_array currently supports only array_string");
    }
    const { arrayStart, arrayEnd } = locateFunctionReturnArray(text, target.function_name);
    return {
      nextText: text.slice(0, arrayStart) + rendered + text.slice(arrayEnd + 1),
      patchMeta: {
        target: target.id || target.function_name,
        function_name: target.function_name,
        start: arrayStart,
        end: arrayEnd + 1
      }
    };
  }

  throw new Error(`Unsupported target kind: ${kind}`);
}

export function classifyTextDelta(oldText, newText) {
  if (oldText === newText) return "unchanged";
  if (oldText && newText.includes(oldText) && newText.length > oldText.length) return "added";
  if (newText && oldText.includes(newText) && oldText.length > newText.length) return "subtracted";
  return "substituted";
}

export function summarizeDelta(oldText, newText) {
  return {
    classification: classifyTextDelta(oldText, newText),
    old_len: oldText.length,
    new_len: newText.length,
    delta: newText.length - oldText.length
  };
}

export function formatTargetRow(match, maxChars = 96) {
  const flat = String(match.valueText || "").replaceAll("\n", "\\n");
  const text = flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat;
  return `${String(match.targetId).padEnd(34)} ${String(match.valueKind).padEnd(12)} ${String(match.valueHash).slice(0, 12)} ${text}`;
}

export function sampleRuntimeMetadata(agentsRoot = "/home/user/.openclaw/agents") {
  const out = {};
  if (!fs.existsSync(agentsRoot)) return out;
  const agentDirs = fs.readdirSync(agentsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const agentDir of agentDirs) {
    const sessionsPath = path.join(agentsRoot, agentDir.name, "sessions", "sessions.json");
    if (!fs.existsSync(sessionsPath)) continue;
    let store;
    try {
      store = JSON.parse(fs.readFileSync(sessionsPath, "utf8"));
    } catch {
      continue;
    }
    if (!store || typeof store !== "object") continue;
    for (const [sessionKey, entry] of Object.entries(store)) {
      if (!entry || typeof entry !== "object") continue;
      const report = entry.systemPromptReport;
      if (!report || typeof report !== "object") continue;
      const sp = report.systemPrompt;
      if (!sp || typeof sp !== "object") continue;
      if (!Number.isInteger(sp.chars)) continue;
      const key = `${agentDir.name}::${sessionKey}`;
      out[key] = {
        agent_id: agentDir.name,
        session_key: sessionKey,
        chars: sp.chars,
        project_context_chars: Number.isInteger(sp.projectContextChars) ? sp.projectContextChars : null,
        updated_at: entry.updatedAt ?? null,
        provider: report.provider ?? null,
        model: report.model ?? null,
        source: report.source ?? null
      };
    }
  }
  return out;
}
