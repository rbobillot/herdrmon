#!/usr/bin/env node
// Idempotent installer/uninstaller/doctor for Herdrmon's agent hooks. One core
// (subagents-hook.mjs, installed as herdrmon-hook.mjs) and one small adapter per agent:
//   cursor    ~/.cursor/hooks.json            command hooks (+ root status, see below)
//   claude    ~/.claude/settings.json         command hooks
//   codex     ~/.codex/hooks.json             command hooks (approve them once in Codex's /hooks)
//   gemini    ~/.gemini/settings.json         command hooks (Gemini CLI; timeouts in milliseconds)
//   antigravity ~/.gemini/config/hooks.json   a named "herdrmon" hook (Antigravity CLI, agy)
//   opencode  ~/.config/opencode/plugins/     an in-process plugin that imports the core
//   pi        ~/.pi/agent/extensions/         an in-process extension that imports the core
// Any other agent: `node herdrmon-hook.mjs --agent <name>` with a Claude-shaped JSON event on stdin,
// and `node herdrmon-hook.mjs policy` for the worktree policy (docs/agent-hooks.md).
//
// Usage:
//   node tools/subagents-install.mjs install   [--agents a,b|--all] [--home DIR] [--no-<agent>] [--no-cursor-status]
//   node tools/subagents-install.mjs uninstall [--agents a,b] [--home DIR] [--no-<agent>]
//   node tools/subagents-install.mjs doctor    [--home DIR] [--json]
// Without --agents, install wires the agents found on this computer (config folder or command on PATH)
// and uninstall removes every adapter. A record of what is wired goes to
// <herdr-home>/herdrmon/hooks/installed.json, which Herdrmon's settings read.
//
// Cursor's root status (OSC 7501, which cursor-agent does not emit) rides on the same hook as
// --root-status, unless another status hook is wired (awesome-ai-setup's mux-agent-status,
// cursor-mux-status) or --no-cursor-status is given.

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

const HERE = dirname(fileURLToPath(import.meta.url));
// Run from a checkout, the core is tools/subagents-hook.mjs; run from <herdr-home>/herdrmon/hooks/
// (where tools/install.mjs --agent-hooks copies both), it is herdrmon-hook.mjs.
export const DEFAULT_HOOK_SCRIPT = existsSync(join(HERE, "herdrmon-hook.mjs"))
  ? join(HERE, "herdrmon-hook.mjs")
  : resolve(HERE, "subagents-hook.mjs");
export const AGENT_KEYS = ["cursor", "claude", "codex", "gemini", "antigravity", "opencode", "pi"];

export function herdrHome(home = homedir(), env = process.env) {
  if (env.HERDR_APP_HOME) return env.HERDR_APP_HOME;
  const legacy = join(home, ".config", "herdr-app");
  if (process.platform === "win32" && env.APPDATA) {
    const roaming = join(env.APPDATA, "herdr-app");
    return existsSync(roaming) || !existsSync(legacy) ? roaming : legacy;
  }
  return env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, "herdr-app") : legacy;
}

// The environment's XDG and Herdr folders belong to the real home: a --home of a scratch folder
// (tests, a dry run) must never reach them.
export const envFor = (home) => (resolve(home) === resolve(homedir()) ? process.env : { PATH: process.env.PATH });
const xdgConfig = (home, env = envFor(home)) => env.XDG_CONFIG_HOME || join(home, ".config");

const CURSOR_EVENTS = [
  { event: "sessionStart", args: "", status: true },
  { event: "preToolUse", args: " --no-decision" },
  { event: "postToolUse", args: "", status: true },
  { event: "postToolUseFailure", args: "", status: true },
  { event: "subagentStart", args: " --no-decision" },
  { event: "subagentStop", args: "" },
  { event: "beforeSubmitPrompt", args: "", status: true },
  { event: "stop", args: "", status: true },
  { event: "sessionEnd", args: "", status: true },
];

// Other hooks that already report cursor-agent's OSC 7501 status: never report it twice.
const EXTERNAL_CURSOR_STATUS = /mux-agent-status|cursor-mux-status/;

const CLAUDE_EVENTS = [
  { event: "SessionStart" },
  { event: "PreToolUse", matcher: "Agent|Task|Bash" },
  { event: "PostToolUse", matcher: "Agent|Task|Bash" },
  { event: "PostToolUseFailure", matcher: "Agent|Task" },
  { event: "SubagentStart" },
  { event: "SubagentStop" },
  { event: "UserPromptSubmit" },
  { event: "Stop" },
  { event: "SessionEnd" },
];

// Codex names its shell tool Bash in hook events; spawn_agent itself runs no tool hooks (0.174), but
// SubagentStart / SubagentStop carry the child's agent_id like Claude Code's. Codex clamps
// SessionEnd hooks to 3 s.
const CODEX_EVENTS = [
  { event: "SessionStart" },
  { event: "PreToolUse", matcher: "spawn_agent|Agent|Task|Bash|shell|exec_command" },
  { event: "PostToolUse", matcher: "spawn_agent|Agent|Task|Bash|shell|shell_command|exec_command" },
  { event: "PostToolUseFailure", matcher: "spawn_agent|Agent|Task" },
  { event: "SubagentStart" },
  { event: "SubagentStop" },
  { event: "UserPromptSubmit" },
  { event: "Stop" },
  { event: "SessionEnd", timeout: 3 },
];

// Gemini CLI: Claude-shaped events under other names (BeforeAgent/AfterAgent are a turn's start and
// end). Its subagents are tools named after the agent, so only the root's lifecycle is wired.
const GEMINI_EVENTS = [
  { event: "SessionStart" },
  { event: "BeforeAgent" },
  { event: "AfterAgent" },
  { event: "SessionEnd" },
];

// Antigravity CLI (agy): ~/.gemini/config/hooks.json maps hook names to their events. Herdrmon owns
// the "herdrmon" entry (Herdr's own is "herdr"). SessionStart and Stop take flat handler lists, the
// tool events matcher groups. Payloads are camelCase (hookEventName, toolCall), which the core maps.
const ANTIGRAVITY_HOOK = "herdrmon";
// No PreToolUse: agy reads every answer to it as a permission decision ({} denies the tool, and
// allow/ask would change the person's own approvals), so subagents are recorded on PostToolUse.
const ANTIGRAVITY_EVENTS = [
  { event: "SessionStart" },
  { event: "PostToolUse", matcher: "invoke_subagent" },
  { event: "Stop" },
];
const antigravityDir = (home) => join(home, ".gemini", "config");

function installAntigravity(home, hookScriptPath) {
  const dir = antigravityDir(home);
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const configPath = join(dir, "hooks.json");
  mkdirSync(dirname(shimPath), { recursive: true });
  writeFileSync(shimPath, buildShimScript(hookScriptPath, "antigravity"));
  chmodSync(shimPath, 0o755);
  const cfg = readJsonOrEmpty(configPath, {});
  const handler = { type: "command", command: "~/.gemini/config/hooks/herdrmon-subagents", timeout: 5 };
  cfg[ANTIGRAVITY_HOOK] = Object.fromEntries(ANTIGRAVITY_EVENTS.map(({ event, matcher }) =>
    [event, matcher ? [{ matcher, hooks: [handler] }] : [handler]]));
  writeJsonWithBackup(configPath, cfg);
  return { agent: "antigravity", configPath, shimPath, events: ANTIGRAVITY_EVENTS.map((e) => e.event) };
}

function uninstallAntigravity(home) {
  const dir = antigravityDir(home);
  const configPath = join(dir, "hooks.json");
  if (existsSync(configPath)) {
    const cfg = readJsonOrEmpty(configPath, {});
    if (cfg[ANTIGRAVITY_HOOK]) {
      delete cfg[ANTIGRAVITY_HOOK];
      writeJsonWithBackup(configPath, cfg);
    }
  }
  rmSync(join(dir, "hooks", "herdrmon-subagents"), { force: true });
  return { agent: "antigravity", removed: true };
}

function doctorAntigravity(home) {
  const dir = antigravityDir(home);
  const configPath = join(dir, "hooks.json");
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const ours = (existsSync(configPath) ? readJsonOrEmpty(configPath, {}) : {})[ANTIGRAVITY_HOOK] ?? {};
  const wired = ANTIGRAVITY_EVENTS.map((e) => e.event).filter((event) => Array.isArray(ours[event])
    && ours[event].some((h) => isHerdrmonCommand(h?.command) || h?.hooks?.some?.((x) => isHerdrmonCommand(x?.command))));
  return {
    agent: "antigravity",
    configExists: existsSync(configPath),
    shimExists: existsSync(shimPath),
    wiredEvents: wired,
    missingEvents: ANTIGRAVITY_EVENTS.map((e) => e.event).filter((e) => !wired.includes(e)),
  };
}

// Agents that run new or changed hooks only once their user approves them, with what to tell them.
const APPROVAL = { codex: "In Codex, type /hooks and approve Herdrmon's hooks (once)." };

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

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
  return s.includes("herdrmon-subagents") || s.includes("subagents-hook.mjs") || s.includes("cursor-subagents-hook.mjs")
    || s.includes("herdrmon-hook.mjs");
}

// --- In-process plugins (OpenCode, Pi): they import the core and call it, no process per event ---
const PLUGIN_HEADER = "// installed by Herdrmon (herdrmon-hooks.mjs install); reinstalling overwrites this file, uninstall removes it.";

// OpenCode 1 loads plugins/herdrmon.js in the terminal's process and calls `server`. OpenCode 2
// loads the same file in its shared server, which needs a default export with an id and `setup`
// (a no-op here: that server can't tell which terminal a session belongs to). For OpenCode 2 the
// work happens in buildOpenCodeCliPlugin(), which runs in the terminal.
export function buildOpenCodePlugin(hookScriptPath) {
  return `${PLUGIN_HEADER}
// OpenCode 1: records task subagents for Herdrmon and adds its worktree policy (Herdrmon settings,
// WORK) to the system prompt. OpenCode 2 uses ../herdrmon-opencode/ instead. Only inside a Herdr terminal.
import { pathToFileURL } from "node:url";

const CORE = ${JSON.stringify(hookScriptPath)};
let core;
const load = async () => (core ??= await import(pathToFileURL(CORE).href).catch(() => ({})));
const record = async (event) => (await load()).recordHookEvent?.({ agent: "opencode", ...event });

export const HerdrmonPlugin = async () => {
  if (!process.env.HC_TERMINAL_ID) return {};
  return {
    "experimental.chat.system.transform": async (_input, output) => {
      const text = (await load()).currentPolicyText?.();
      if (text && Array.isArray(output?.system)) output.system.push(text);
    },
    "tool.execute.before": async (input, output) => {
      if (input?.tool !== "task") return;
      await record({ hook_event_name: "PreToolUse", tool_name: "Task", tool_use_id: input.callID, tool_input: output?.args ?? {}, session_id: input.sessionID });
    },
    "tool.execute.after": async (input) => {
      if (input?.tool !== "task") return;
      await record({ hook_event_name: "PostToolUse", tool_name: "Task", tool_use_id: input.callID, tool_input: input.args ?? {}, session_id: input.sessionID });
    },
  };
};

export default { id: "herdrmon.opencode", server: HerdrmonPlugin, setup() {} };
`;
}

// OpenCode 2: a CLI plugin (listed in cli.json), run by the terminal's own OpenCode process.
// Child sessions are its subagents. Instructions can't be added per request without replacing
// the agent's prompt, so the policy goes to a marked block of OpenCode's global AGENTS.md, which
// OpenCode watches. Herdrmon rewrites the block when its setting changes (herdrmon-hook.mjs sync);
// this plugin brings it up to date when OpenCode starts.
export function buildOpenCodeCliPlugin(hookScriptPath, agentsMdPath) {
  return `${PLUGIN_HEADER}
// OpenCode 2: records child sessions (subagents) for Herdrmon, and keeps Herdrmon's worktree policy
// in a marked block of ${agentsMdPath} while it is on. Only inside a Herdr terminal.
import { pathToFileURL } from "node:url";

const CORE = ${JSON.stringify(hookScriptPath)};
const AGENTS_MD = ${JSON.stringify(agentsMdPath)};
let core;
const load = async () => (core ??= await import(pathToFileURL(CORE).href).catch(() => ({})));

function setup(api) {
  if (!process.env.HC_TERMINAL_ID) return;
  let disposed = false;
  const children = new Map();
  const record = (event) => load().then((c) => { if (!disposed) c.recordHookEvent?.({ agent: "opencode", ...event }); });
  const start = (id, parent) => {
    const title = api?.data?.session?.get?.(id)?.title ?? "";
    record({ hook_event_name: "SubagentStart", agent_id: id, agent_type: "subagent", task: title, session_id: parent });
  };
  // OpenCode names a child session after creating it: pick the title up again as it runs and ends.
  const stop = (id, status) => record({ hook_event_name: "SubagentStop", agent_id: id, status, task: api?.data?.session?.get?.(id)?.title ?? "", session_id: children.get(id) });

  const receive = ({ details: event } = {}) => {
    const data = event?.data;
    if (!data?.sessionID) return;
    if (event.type === "session.created" && data.parentID) {
      children.set(data.sessionID, data.parentID);
      start(data.sessionID, data.parentID);
      return;
    }
    if (!children.has(data.sessionID)) return;
    if (event.type === "session.execution.started") start(data.sessionID, children.get(data.sessionID));
    else if (event.type === "session.execution.succeeded" || event.type === "session.execution.interrupted") stop(data.sessionID, "completed");
    else if (event.type === "session.execution.failed") stop(data.sessionID, "error");
    else if (event.type === "session.deleted") { stop(data.sessionID, "completed"); children.delete(data.sessionID); }
  };
  const unsubscribe = api?.data?.listen?.(receive);

  load().then((c) => { if (!disposed) c.syncPolicyBlock?.(AGENTS_MD, c.currentPolicyText?.() ?? ""); }).catch(() => {});

  return () => {
    disposed = true;
    if (typeof unsubscribe === "function") unsubscribe();
    children.clear();
  };
}

export default { id: "herdrmon.opencode.cli", setup, tui: async () => {} };
`;
}

export function buildPiExtension(hookScriptPath) {
  return `${PLUGIN_HEADER}
// Adds Herdrmon's worktree policy (Herdrmon settings, WORK) to Pi's system prompt as its own section,
// read again on every run, so turning it on or off applies at the next prompt. Only inside a Herdr terminal.
// @ts-nocheck
import { pathToFileURL } from "node:url";

const CORE = ${JSON.stringify(hookScriptPath)};
const SECTION = "herdrmon_worktrees";

export default function herdrmon(pi) {
  if (!process.env.HC_TERMINAL_ID) return;
  let core;
  const load = async () => (core ??= await import(pathToFileURL(CORE).href).catch(() => ({})));
  pi.on("before_agent_start", async (event) => {
    const sections = event?.systemPromptOptions?.sections;
    if (!sections) return;
    const text = (await load()).currentPolicyText?.() ?? "";
    if (text) sections[SECTION] = text;
    else delete sections[SECTION];
  });
}
`;
}

const opencodeDir = (home) => join(xdgConfig(home), "opencode");
const OPENCODE_CLI_DIR = "herdrmon-opencode";

const PLUGIN_ADAPTERS = {
  opencode: { file: (home) => join(opencodeDir(home), "plugins", "herdrmon.js"), build: buildOpenCodePlugin },
  pi: { file: (home) => join(home, ".pi", "agent", "extensions", "herdrmon.ts"), build: buildPiExtension },
};

const ownFile = (path) => existsSync(path) && readFileSync(path, "utf8").startsWith(PLUGIN_HEADER);

function updateOpenCodeCliJson(home, add) {
  const path = join(opencodeDir(home), "cli.json");
  let cfg;
  try { cfg = readJsonOrEmpty(path, { $schema: "https://opencode.ai/v2/cli.json" }); } catch { return false; } // not JSON: leave it
  const entry = `./${OPENCODE_CLI_DIR}`;
  const list = Array.isArray(cfg.plugins) ? cfg.plugins.filter((p) => p !== entry) : [];
  if (add) list.push(entry);
  if (list.length) cfg.plugins = list; else delete cfg.plugins;
  if (!add && !existsSync(path)) return true;
  writeJsonWithBackup(path, cfg);
  return true;
}

function removePolicyBlock(file) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  const start = text.indexOf("<!-- herdrmon:agent-policy:start"), end = text.indexOf("<!-- herdrmon:agent-policy:end -->");
  if (start < 0 || end < start) return;
  const rest = (text.slice(0, start) + text.slice(end + "<!-- herdrmon:agent-policy:end -->".length)).replace(/\n{3,}/g, "\n\n").trim();
  if (rest) writeFileSync(file, `${rest}\n`); else rmSync(file, { force: true });
}

function installPlugin(home, agent, hookScriptPath) {
  const { file, build } = PLUGIN_ADAPTERS[agent];
  const path = file(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, build(hookScriptPath));
  if (agent !== "opencode") return { agent, configPath: path, events: ["plugin"] };
  const cliPlugin = join(opencodeDir(home), OPENCODE_CLI_DIR, "tui.js");
  mkdirSync(dirname(cliPlugin), { recursive: true });
  writeFileSync(cliPlugin, buildOpenCodeCliPlugin(hookScriptPath, join(opencodeDir(home), "AGENTS.md")));
  const registered = updateOpenCodeCliJson(home, true);
  return { agent, configPath: path, cliPlugin, cliRegistered: registered, instructions: [join(opencodeDir(home), "AGENTS.md")], events: ["plugin"] };
}

function uninstallPlugin(home, agent) {
  const path = PLUGIN_ADAPTERS[agent].file(home);
  // Only ever a file Herdrmon wrote.
  if (ownFile(path)) rmSync(path, { force: true });
  if (agent === "opencode") {
    const cliPlugin = join(opencodeDir(home), OPENCODE_CLI_DIR, "tui.js");
    if (ownFile(cliPlugin)) rmSync(dirname(cliPlugin), { recursive: true, force: true });
    updateOpenCodeCliJson(home, false);
    removePolicyBlock(join(opencodeDir(home), "AGENTS.md"));
  }
  return { agent, removed: true };
}

function doctorPlugin(home, agent, hookScriptPath) {
  const path = PLUGIN_ADAPTERS[agent].file(home);
  const files = [path];
  let missing = [];
  if (agent === "opencode") {
    const cliPlugin = join(opencodeDir(home), OPENCODE_CLI_DIR, "tui.js");
    files.push(cliPlugin);
    const cli = readJsonOrEmpty(join(opencodeDir(home), "cli.json"), {});
    if (!(Array.isArray(cli.plugins) && cli.plugins.includes(`./${OPENCODE_CLI_DIR}`))) missing.push("cli.json");
  }
  const texts = files.map((f) => (existsSync(f) ? readFileSync(f, "utf8") : ""));
  const wired = texts.every((t) => t.startsWith(PLUGIN_HEADER));
  const cores = texts.map((t) => t.match(/^const CORE = (".*");$/m)).map((m) => (m ? JSON.parse(m[1]) : null));
  if (!wired) missing = ["plugin", ...missing];
  return {
    agent,
    configExists: texts.some(Boolean),
    shimExists: wired && cores.every((c) => c && existsSync(c)),
    wiredEvents: wired ? ["plugin"] : [],
    missingEvents: missing,
    stale: wired && cores.some((c) => c !== hookScriptPath),
  };
}

// --- Which agents this computer has ---
function onPath(names, env = process.env) {
  const dirs = String(env.PATH ?? "").split(process.platform === "win32" ? ";" : ":").filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd"] : [""];
  return names.some((n) => dirs.some((d) => exts.some((e) => existsSync(join(d, n + e)))));
}

export function detectAgents(home = homedir(), env = envFor(home)) {
  const has = {
    cursor: existsSync(join(home, ".cursor")) || onPath(["cursor-agent"], env),
    claude: existsSync(join(home, ".claude")) || onPath(["claude"], env),
    codex: existsSync(join(home, ".codex")) || onPath(["codex"], env),
    gemini: existsSync(join(home, ".gemini", "settings.json")) || onPath(["gemini"], env),
    antigravity: existsSync(join(home, ".gemini", "antigravity-cli")) || onPath(["agy"], env),
    opencode: existsSync(join(xdgConfig(home, env), "opencode")) || onPath(["opencode"], env),
    pi: existsSync(join(home, ".pi", "agent")) || onPath(["pi"], env),
  };
  return AGENT_KEYS.filter((k) => has[k]);
}

// --- The record Herdrmon's settings read ---
export function markerPath(appHome) {
  return join(appHome, "herdrmon", "hooks", "installed.json");
}

function writeMarker(appHome, hookScript, results, removed = []) {
  const path = markerPath(appHome);
  const prev = readJsonOrEmpty(path, {});
  const agents = { ...(prev.agents ?? {}) };
  for (const agent of removed) delete agents[agent];
  const now = new Date().toISOString();
  for (const r of results) {
    // An agent that asks its user to approve new hooks (Codex) asks again whenever they change:
    // changedAt lets Herdrmon show the hint until the agent runs them (seen.json, written by the core).
    const approval = r.approval
      ? { approval: { hint: r.approval, changedAt: r.changed || !prev.agents?.[r.agent]?.approval ? now : prev.agents[r.agent].approval.changedAt } }
      : {};
    agents[r.agent] = { ...(r.rootStatus ? { rootStatus: r.rootStatus } : {}), ...(r.instructions ? { instructions: r.instructions } : {}), ...approval };
  }
  if (!Object.keys(agents).length) { rmSync(path, { force: true }); return; }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ version: 1, hook: hookScript, agents, at: now }, null, 2)}\n`);
}

// Turning the hooks off (uninstall of every agent, or Herdrmon's "Connect my agents" switch)
// leaves this file, so a later Herdrmon update doesn't wire them again; install removes it.
export const disconnectedPath = (appHome) => join(appHome, "herdrmon", "hooks", "disconnected");
export const agentsDisconnected = (appHome) => existsSync(disconnectedPath(appHome));

function cursorStatusOwner(cfg) {
  const commands = Object.values(cfg?.hooks ?? {}).flatMap((list) => (Array.isArray(list) ? list : []))
    .map((entry) => String(entry?.command ?? ""));
  if (commands.some((cmd) => !isHerdrmonCommand(cmd) && EXTERNAL_CURSOR_STATUS.test(cmd))) return "external";
  if (commands.some((cmd) => isHerdrmonCommand(cmd) && cmd.includes("--root-status"))) return "herdrmon";
  return "missing";
}

function installCursor(home, hookScriptPath, cursorStatus = true) {
  const cursorDir = join(home, ".cursor");
  const shimPath = join(cursorDir, "hooks", "herdrmon-subagents");
  const configPath = join(cursorDir, "hooks.json");

  mkdirSync(dirname(shimPath), { recursive: true });
  writeFileSync(shimPath, buildShimScript(hookScriptPath, "cursor"));
  chmodSync(shimPath, 0o755);

  const cfg = readJsonOrEmpty(configPath, { version: 1, hooks: {} });
  if (!cfg.version) cfg.version = 1;
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};
  const rootStatus = !cursorStatus ? "off" : cursorStatusOwner(cfg) === "external" ? "external" : "herdrmon";

  for (const { event, args, status } of CURSOR_EVENTS) {
    const existing = Array.isArray(cfg.hooks[event]) ? cfg.hooks[event] : [];
    const filtered = existing.filter((entry) => !isHerdrmonCommand(entry?.command));
    const flags = `${args}${status && rootStatus === "herdrmon" ? " --root-status" : ""}`;
    filtered.push({ command: `./hooks/herdrmon-subagents${flags}`, timeout: 5 });
    cfg.hooks[event] = filtered;
  }

  writeJsonWithBackup(configPath, cfg);
  return { agent: "cursor", configPath, shimPath, events: CURSOR_EVENTS.map((e) => e.event), rootStatus };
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

function installPascalHooks(home, dotDir, fileName, agent, events, hookScriptPath, timeout = 5) {
  const dir = join(home, dotDir);
  const shimPath = join(dir, "hooks", "herdrmon-subagents");
  const configPath = join(dir, fileName);
  const command = `"$HOME/${dotDir}/hooks/herdrmon-subagents"`;

  mkdirSync(dirname(shimPath), { recursive: true });
  writeFileSync(shimPath, buildShimScript(hookScriptPath, agent));
  chmodSync(shimPath, 0o755);

  const cfg = readJsonOrEmpty(configPath, { hooks: {} });
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};

  for (const { event, matcher, timeout: eventTimeout } of events) {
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
      hooks: [{ type: "command", command, timeout: eventTimeout ?? timeout }],
    };
    cleaned.push(newGroup);
    cfg.hooks[event] = cleaned;
  }

  // What an agent approves is each hook, not the file's key order: compare Herdrmon's own hooks.
  const ours = (c) => canonicalJson(Object.fromEntries(Object.entries(c?.hooks ?? {}).map(([event, groups]) => [event,
    (Array.isArray(groups) ? groups : []).filter((g) => g?.hooks?.some?.((h) => isHerdrmonCommand(h?.command)))])));
  const before = ours(existsSync(configPath) ? readJsonOrEmpty(configPath, {}) : {});
  writeJsonWithBackup(configPath, cfg);
  const changed = before !== ours(cfg);
  return { agent, configPath, shimPath, events: events.map((e) => e.event), changed, ...(APPROVAL[agent] ? { approval: APPROVAL[agent] } : {}) };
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
    rootStatus: cursorStatusOwner(cfg),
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

// agents: the adapters to act on. Default: the detected ones (install) or all (uninstall, doctor).
// The older cursor/claude/codex booleans still turn single agents off.
function selectAgents({ agents, home, cursor = true, claude = true, codex = true, gemini = true, antigravity = true, opencode = true, pi = true }, fallback) {
  const off = { cursor, claude, codex, gemini, antigravity, opencode, pi };
  const list = agents ?? (fallback === "detected" ? detectAgents(home) : AGENT_KEYS);
  return list.filter((a) => AGENT_KEYS.includes(a) && off[a] !== false);
}

export function installSubagentHooks(opts = {}) {
  const { home = homedir(), hookScript = DEFAULT_HOOK_SCRIPT, cursorStatus = true, appHome = herdrHome(home, envFor(home)) } = opts;
  const results = [];
  for (const agent of selectAgents({ ...opts, home }, "detected")) {
    if (agent === "cursor") results.push(installCursor(home, hookScript, cursorStatus));
    else if (agent === "claude") results.push(installPascalHooks(home, ".claude", "settings.json", "claude", CLAUDE_EVENTS, hookScript));
    else if (agent === "codex") results.push(installPascalHooks(home, ".codex", "hooks.json", "codex", CODEX_EVENTS, hookScript));
    else if (agent === "gemini") results.push(installPascalHooks(home, ".gemini", "settings.json", "gemini", GEMINI_EVENTS, hookScript, 5000));
    else if (agent === "antigravity") results.push(installAntigravity(home, hookScript));
    else results.push(installPlugin(home, agent, hookScript));
  }
  if (results.length) writeMarker(appHome, hookScript, results);
  rmSync(disconnectedPath(appHome), { force: true });
  return results;
}

export function uninstallSubagentHooks(opts = {}) {
  const { home = homedir(), appHome = herdrHome(home, envFor(home)) } = opts;
  const results = [];
  for (const agent of selectAgents({ ...opts, home }, "all")) {
    if (agent === "cursor") results.push(uninstallCursor(home));
    else if (agent === "claude") results.push(uninstallPascalHooks(home, ".claude", "settings.json", "claude"));
    else if (agent === "codex") results.push(uninstallPascalHooks(home, ".codex", "hooks.json", "codex"));
    else if (agent === "gemini") results.push(uninstallPascalHooks(home, ".gemini", "settings.json", "gemini"));
    else if (agent === "antigravity") results.push(uninstallAntigravity(home));
    else results.push(uninstallPlugin(home, agent));
  }
  writeMarker(appHome, null, [], results.map((r) => r.agent));
  if (!opts.agents) {
    mkdirSync(dirname(disconnectedPath(appHome)), { recursive: true });
    writeFileSync(disconnectedPath(appHome), `${new Date().toISOString()}\n`);
  }
  return results;
}

export function doctorSubagentHooks(opts = {}) {
  const { home = homedir(), hookScript = DEFAULT_HOOK_SCRIPT } = opts;
  const detected = new Set(detectAgents(home));
  const results = [];
  for (const agent of selectAgents({ ...opts, home }, "all")) {
    let row;
    if (agent === "cursor") row = doctorCursor(home);
    else if (agent === "claude") row = doctorPascal(home, ".claude", "settings.json", "claude", CLAUDE_EVENTS);
    else if (agent === "codex") row = doctorPascal(home, ".codex", "hooks.json", "codex", CODEX_EVENTS);
    else if (agent === "gemini") row = doctorPascal(home, ".gemini", "settings.json", "gemini", GEMINI_EVENTS);
    else if (agent === "antigravity") row = doctorAntigravity(home);
    else row = doctorPlugin(home, agent, hookScript);
    results.push({ ...row, detected: detected.has(agent) });
  }
  return results;
}

function parseArgs(argv) {
  const opts = { cmd: "install", home: homedir(), cursorStatus: true, json: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--home" && i + 1 < argv.length) opts.home = argv[++i];
    else if (a === "--app-home" && i + 1 < argv.length) opts.appHome = argv[++i];
    else if (a === "--agents" && i + 1 < argv.length) opts.agents = argv[++i].split(",").map((x) => x.trim()).filter(Boolean);
    else if (a === "--all") opts.agents = [...AGENT_KEYS];
    else if (a.startsWith("--no-") && AGENT_KEYS.includes(a.slice(5))) opts[a.slice(5)] = false;
    else if (a === "--no-cursor-status") opts.cursorStatus = false;
    else if (a.endsWith("-only") && AGENT_KEYS.includes(a.slice(2, -5))) opts.agents = [a.slice(2, -5)];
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
    else {
      for (const r of res) {
        const status = r.rootStatus === "herdrmon" ? ", root status"
          : r.rootStatus === "external" ? ", root status left to your existing hook" : "";
        console.log(`Installed ${r.agent} hooks -> ${r.configPath} (${r.events.join(", ") === "plugin" ? "plugin" : `${r.events.length} events`}${status})`);
      }
      if (!res.length) console.log("No supported agent found (cursor, claude, codex, gemini, antigravity, opencode, pi). Pass --agents to choose.");
      if (res.some((r) => r.agent === "codex")) console.log("Codex: approve the Herdrmon hooks once in Codex's /hooks.");
      console.log("Start new agent sessions to load the hooks.");
    }
  } else if (opts.cmd === "uninstall") {
    const res = uninstallSubagentHooks(opts);
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else for (const r of res) console.log(`Removed ${r.agent} hooks.`);
  } else if (opts.cmd === "doctor") {
    const res = doctorSubagentHooks(opts);
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else {
      for (const r of res) {
        const ok = r.shimExists && r.missingEvents.length === 0;
        const none = r.wiredEvents.length === 0;
        const status = r.rootStatus ? `, root status=${r.rootStatus}` : "";
        const state = none ? (r.detected ? "NOT INSTALLED" : "not on this computer") : ok ? (r.stale ? "OK (points at another core: reinstall)" : "OK") : "INCOMPLETE";
        console.log(`${r.agent}: ${state} (wired=${r.wiredEvents.length}, missing=${r.missingEvents.length}${status})`);
      }
    }
  } else {
    console.error(`Unknown command: ${opts.cmd} (expected install | uninstall | doctor)`);
    process.exit(2);
  }
}
