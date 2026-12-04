#!/usr/bin/env node
// Idempotent installer/uninstaller/doctor for Herdrmon's agent-agnostic subagents hook
// across Cursor (~/.cursor/hooks.json), Claude Code (~/.claude/settings.json),
// and Codex (~/.codex/hooks.json).
//
// Usage:
//   node tools/subagents-install.mjs install [--home DIR] [--no-cursor] [--no-claude] [--no-codex]
//   node tools/subagents-install.mjs uninstall [--home DIR] [--no-cursor] [--no-claude] [--no-codex]
//   node tools/subagents-install.mjs doctor [--home DIR] [--json]

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_HOOK_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "subagents-hook.mjs");

const CURSOR_EVENTS = [
  { event: "preToolUse", args: " --no-decision" },
  { event: "postToolUse", args: "" },
  { event: "postToolUseFailure", args: "" },
  { event: "subagentStart", args: " --no-decision" },
  { event: "subagentStop", args: "" },
  { event: "beforeSubmitPrompt", args: "" },
  { event: "stop", args: "" },
  { event: "sessionEnd", args: "" },
];

const CLAUDE_EVENTS = [
  { event: "PreToolUse", matcher: "Agent|Task|Bash" },
  { event: "PostToolUse", matcher: "Agent|Task|Bash" },
  { event: "PostToolUseFailure", matcher: "Agent|Task" },
  { event: "SubagentStart" },
  { event: "SubagentStop" },
  { event: "UserPromptSubmit" },
  { event: "Stop" },
  { event: "SessionEnd" },
];

const CODEX_EVENTS = [
  { event: "PreToolUse", matcher: "spawn_agent|Agent|Task|shell|exec_command" },
  { event: "PostToolUse", matcher: "spawn_agent|Agent|Task|Bash|shell|shell_command|exec_command" },
  { event: "PostToolUseFailure", matcher: "spawn_agent|Agent|Task" },
  { event: "UserPromptSubmit" },
  { event: "Stop" },
  { event: "SessionEnd" },
];

function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function buildShimScript(hookScriptPath, agent) {
  return `#!/bin/sh
for bin in "$(command -v node 2>/dev/null)" \\
  "$HOME/.local/share/mise/installs/node/latest/bin/node" \\
  /opt/homebrew/bin/node \\
  /usr/local/bin/node; do
  if [ -n "$bin" ] && [ -x "$bin" ]; then
    exec "$bin" ${shQuote(hookScriptPath)} --agent ${shQuote(agent)} "$@"
  fi
done
if [ "\${1:-}" = "--no-decision" ]; then
  exit 1
fi
echo '{}'
exit 0
`;
}

function readJsonOrEmpty(filePath, fallback) {
  if (!existsSync(filePath)) return structuredClone(fallback);
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return structuredClone(fallback);
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? parsed : structuredClone(fallback);
}

function writeJsonWithBackup(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  if (existsSync(filePath) && !existsSync(`${filePath}.herdrmon-bak`)) {
    copyFileSync(filePath, `${filePath}.herdrmon-bak`);
  }
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, filePath);
}

function isHerdrmonCommand(cmd) {
  const s = String(cmd || "");
  return s.includes("herdrmon-subagents") || s.includes("subagents-hook.mjs") || s.includes("cursor-subagents-hook.mjs");
}

function installCursor(home, hookScriptPath) {
  const cursorDir = join(home, ".cursor");
  const shimPath = join(cursorDir, "hooks", "herdrmon-subagents");
  const configPath = join(cursorDir, "hooks.json");

  mkdirSync(dirname(shimPath), { recursive: true });
  writeFileSync(shimPath, buildShimScript(hookScriptPath, "cursor"));
  chmodSync(shimPath, 0o755);

  const cfg = readJsonOrEmpty(configPath, { version: 1, hooks: {} });
  if (!cfg.version) cfg.version = 1;
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};

  for (const { event, args } of CURSOR_EVENTS) {
    const existing = Array.isArray(cfg.hooks[event]) ? cfg.hooks[event] : [];
    const filtered = existing.filter((entry) => !isHerdrmonCommand(entry?.command));
    filtered.push({ command: `./hooks/herdrmon-subagents${args}`, timeout: 5 });
    cfg.hooks[event] = filtered;
  }

  writeJsonWithBackup(configPath, cfg);
  return { agent: "cursor", configPath, shimPath, events: CURSOR_EVENTS.map((e) => e.event) };
}

function uninstallCursor(home) {
  const cursorDir = join(home, ".cursor");
  const shimPath = join(cursorDir, "hooks", "herdrmon-subagents");
  const configPath = join(cursorDir, "hooks.json");
  if (existsSync(configPath)) {
    const cfg = readJsonOrEmpty(configPath, { version: 1, hooks: {} });
    if (cfg.hooks && typeof cfg.hooks === "object") {
      for (const [event, list] of Object.entries(cfg.hooks)) {
        if (!Array.isArray(list)) continue;
        const kept = list.filter((entry) => !isHerdrmonCommand(entry?.command));
        if (kept.length) cfg.hooks[event] = kept;
        else delete cfg.hooks[event];
      }
    }
    writeJsonWithBackup(configPath, cfg);
  }
  rmSync(shimPath, { force: true });
  return { agent: "cursor", removed: true };
}

function installPascalHooks(home, dotDir, fileName, agent, events, hookScriptPath) {
  const dir = join(home, dotDir);
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const configPath = join(dir, fileName);
  const command = `"$HOME/${dotDir}/hooks/herdrmon-subagents"`;

  mkdirSync(dirname(shimPath), { recursive: true });
  writeFileSync(shimPath, buildShimScript(hookScriptPath, agent));
  chmodSync(shimPath, 0o755);

  const cfg = readJsonOrEmpty(configPath, { hooks: {} });
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};

  for (const { event, matcher } of events) {
    const groups = Array.isArray(cfg.hooks[event]) ? cfg.hooks[event] : [];
    const cleaned = [];
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      const hooksList = Array.isArray(group.hooks)
        ? group.hooks.filter((h) => !isHerdrmonCommand(h?.command))
        : [];
      if (hooksList.length > 0) cleaned.push({ ...group, hooks: hooksList });
    }
    const newGroup = {
      ...(matcher ? { matcher } : {}),
      hooks: [{ type: "command", command, timeout: 5 }],
    };
    cleaned.push(newGroup);
    cfg.hooks[event] = cleaned;
  }

  writeJsonWithBackup(configPath, cfg);
  return { agent, configPath, shimPath, events: events.map((e) => e.event) };
}

function uninstallPascalHooks(home, dotDir, fileName, agent) {
  const dir = join(home, dotDir);
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const configPath = join(dir, fileName);
  if (existsSync(configPath)) {
    const cfg = readJsonOrEmpty(configPath, { hooks: {} });
    if (cfg.hooks && typeof cfg.hooks === "object") {
      for (const [event, groups] of Object.entries(cfg.hooks)) {
        if (!Array.isArray(groups)) continue;
        const keptGroups = [];
        for (const group of groups) {
          if (!group || typeof group !== "object") continue;
          const hooksList = Array.isArray(group.hooks)
            ? group.hooks.filter((h) => !isHerdrmonCommand(h?.command))
            : [];
          if (hooksList.length > 0) keptGroups.push({ ...group, hooks: hooksList });
        }
        if (keptGroups.length) cfg.hooks[event] = keptGroups;
        else delete cfg.hooks[event];
      }
    }
    writeJsonWithBackup(configPath, cfg);
  }
  rmSync(shimPath, { force: true });
  return { agent, removed: true };
}

function doctorCursor(home) {
  const cursorDir = join(home, ".cursor");
  const shimPath = join(cursorDir, "hooks", "herdrmon-subagents");
  const configPath = join(cursorDir, "hooks.json");
  const cfg = existsSync(configPath) ? readJsonOrEmpty(configPath, {}) : {};
  const wired = CURSOR_EVENTS.filter(({ event }) =>
    Array.isArray(cfg.hooks?.[event]) && cfg.hooks[event].some((e) => !e?.matcher && isHerdrmonCommand(e?.command)),
  ).map((e) => e.event);
  return {
    agent: "cursor",
    configExists: existsSync(configPath),
    shimExists: existsSync(shimPath),
    wiredEvents: wired,
    missingEvents: CURSOR_EVENTS.map((e) => e.event).filter((e) => !wired.includes(e)),
  };
}

function doctorPascal(home, dotDir, fileName, agent, events) {
  const dir = join(home, dotDir);
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const configPath = join(dir, fileName);
  const cfg = existsSync(configPath) ? readJsonOrEmpty(configPath, {}) : {};
  const covers = (actual, expected) => {
    if (!actual) return true;
    if (!expected) return false;
    const tools = new Set(String(actual).split("|"));
    return expected.split("|").every((tool) => tools.has(tool));
  };
  const wired = events.filter(({ event, matcher }) =>
    Array.isArray(cfg.hooks?.[event])
    && cfg.hooks[event].some((g) => covers(g?.matcher, matcher)
      && Array.isArray(g?.hooks) && g.hooks.some((h) => isHerdrmonCommand(h?.command))),
  ).map((e) => e.event);
  return {
    agent,
    configExists: existsSync(configPath),
    shimExists: existsSync(shimPath),
    wiredEvents: wired,
    missingEvents: events.map((e) => e.event).filter((e) => !wired.includes(e)),
  };
}

export function installSubagentHooks({
  home = homedir(),
  hookScript = DEFAULT_HOOK_SCRIPT,
  cursor = true,
  claude = true,
  codex = true,
} = {}) {
  const results = [];
  if (cursor) results.push(installCursor(home, hookScript));
  if (claude) results.push(installPascalHooks(home, ".claude", "settings.json", "claude", CLAUDE_EVENTS, hookScript));
  if (codex) results.push(installPascalHooks(home, ".codex", "hooks.json", "codex", CODEX_EVENTS, hookScript));
  return results;
}

export function uninstallSubagentHooks({
  home = homedir(),
  cursor = true,
  claude = true,
  codex = true,
} = {}) {
  const results = [];
  if (cursor) results.push(uninstallCursor(home));
  if (claude) results.push(uninstallPascalHooks(home, ".claude", "settings.json", "claude"));
  if (codex) results.push(uninstallPascalHooks(home, ".codex", "hooks.json", "codex"));
  return results;
}

export function doctorSubagentHooks({
  home = homedir(),
  cursor = true,
  claude = true,
  codex = true,
} = {}) {
  const results = [];
  if (cursor) results.push(doctorCursor(home));
  if (claude) results.push(doctorPascal(home, ".claude", "settings.json", "claude", CLAUDE_EVENTS));
  if (codex) results.push(doctorPascal(home, ".codex", "hooks.json", "codex", CODEX_EVENTS));
  return results;
}

function parseArgs(argv) {
  const opts = { cmd: "install", home: homedir(), cursor: true, claude: true, codex: true, json: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--home" && i + 1 < argv.length) opts.home = argv[++i];
    else if (a === "--no-cursor") opts.cursor = false;
    else if (a === "--no-claude") opts.claude = false;
    else if (a === "--no-codex") opts.codex = false;
    else if (a === "--cursor-only") { opts.cursor = true; opts.claude = false; opts.codex = false; }
    else if (a === "--claude-only") { opts.cursor = false; opts.claude = true; opts.codex = false; }
    else if (a === "--codex-only") { opts.cursor = false; opts.claude = false; opts.codex = true; }
    else if (a === "--json") opts.json = true;
    else if (!a.startsWith("-")) positional.push(a);
  }
  if (positional[0]) opts.cmd = positional[0];
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === "install") {
    const res = installSubagentHooks(opts);
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else for (const r of res) console.log(`Installed ${r.agent} subagent hooks -> ${r.configPath} (${r.events.length} events)`);
  } else if (opts.cmd === "uninstall") {
    const res = uninstallSubagentHooks(opts);
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else for (const r of res) console.log(`Removed ${r.agent} subagent hooks.`);
  } else if (opts.cmd === "doctor") {
    const res = doctorSubagentHooks(opts);
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else {
      for (const r of res) {
        const ok = r.shimExists && r.missingEvents.length === 0;
        console.log(`${r.agent}: ${ok ? "OK" : "INCOMPLETE"} (wired=${r.wiredEvents.length}, missing=${r.missingEvents.length})`);
      }
    }
  } else {
    console.error(`Unknown command: ${opts.cmd} (expected install | uninstall | doctor)`);
    process.exit(2);
  }
}
