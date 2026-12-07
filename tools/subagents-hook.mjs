#!/usr/bin/env node
// Agent-agnostic hook that records active in-process subagents per Herdr terminal ($HC_TERMINAL_ID)
// so Herdrmon can display and inspect them in TEAM and the overworld.
//
// Supports:
//   - Cursor CLI & IDE hooks: preToolUse, postToolUse, postToolUseFailure, subagentStart, subagentStop,
//     beforeSubmitPrompt, stop, sessionEnd
//   - Claude Code hooks: PreToolUse (Agent/Task/Bash), PostToolUse, PostToolUseFailure, SubagentStart,
//     SubagentStop, UserPromptSubmit, Stop, SessionEnd
//   - Codex / generic hooks: PreToolUse (spawn_agent/Agent/Task/shell/exec_command), PostToolUse, UserPromptSubmit,
//     Stop, SessionEnd
//
// Optional flags:
//   --agent <name>   Explicit agent key (cursor, claude, codex, opencode, ...)
//   --no-decision    Exit 1 with empty stdout (for Cursor preToolUse/subagentStart fail-open mode)
//   --root-status    Cursor only: also report the root agent's state to its Herdr terminal with
//                    OSC 7501, since cursor-agent does not emit it (Claude Code and Codex do)
//
// On SessionStart it also hands the agent Herdrmon's opt-in agent policy (the worktree rule)
// when it is turned on in Herdrmon's settings (<herdr-home>/herdrmon/agent-policy.json).

import {
  accessSync,
  appendFileSync,
  closeSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Command-line flags apply only to a hook process (runSubagentsHook). A plugin that imports this
// module (OpenCode, Pi) runs inside the agent, whose own argv (opencode --agent build) means nothing here.
let NO_DECISION = false;
let ROOT_STATUS = false;
let CLI_AGENT = "";
const STALE_MS = 12 * 60 * 60 * 1000;
const MAX_TASK_CHARS = 800;
const PROMPT_PREFIX_CHARS = 240;
const SPAWN_TOOL_NAMES = new Set(["Task", "Agent", "spawn_agent", "invoke_subagent"]);
const SHELL_TOOL_NAMES = new Set(["Shell", "Bash", "shell", "exec_command", "shell_command"]);
const TALK_KEEP_MS = 60_000;

// Only ONE literal command. A shell's exit code does not attest to any individual
// command inside a list, pipeline, substitution, redirection or background job.
function literalArgv(command) {
  if (Array.isArray(command)) return command.every((arg) => typeof arg === "string") ? command : [];
  if (typeof command !== "string") return [];
  // A Windows provider may use cmd or PowerShell. Trust only their common literal subset.
  if (process.platform === "win32" && !/^[\w.:\-/= \t"]+$/.test(command)) return [];
  const words = [], token = /[ \t]+|[a-zA-Z0-9_./:=,+%@-]+|'([^']*)'|"([^"$`\\!]*)"/gy;
  let word = "", started = false;
  for (let i = 0; i < command.length;) {
    const m = token.exec(command);
    if (!m) return [];
    i = token.lastIndex;
    if (/^[ \t]/.test(m[0])) {
      if (started) words.push(word);
      word = ""; started = false;
    } else {
      word += m[1] ?? m[2] ?? m[0]; started = true;
    }
  }
  if (started) words.push(word);
  return words;
}

// Native argv, not shell text. Unknown flags (including help) cannot establish a delivery.
export function sendIntent(args) {
  let i = args[0] === "--json" ? 1 : 0;
  if (args[i++] !== "send") return null;
  const positional = [];
  let options = true, wait = false;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (options && arg === "--") { options = false; continue; }
    if (options && arg.startsWith("-")) {
      if (arg === "--wait") wait = true;
      else if (arg === "--if" || arg === "--timeout") {
        if (!args[++i] || args[i].startsWith("-")) return null;
      } else if (arg !== "--force" && arg !== "--json" && !/^--(?:if|timeout)=.+$/.test(arg)) return null;
    } else positional.push(arg);
  }
  const [to, text] = positional;
  return positional.length === 2 && to && to === to.trim() && to.length <= 256
    && !/[\x00-\x1f\x7f]/.test(to) && text.trim() ? { to, wait } : null;
}

// Native terminal addresses are immutable; names can be reassigned to another terminal.
export function isAddress(s) {
  return typeof s === "string" && s.length <= 256
    && /^(?:(?!\.{1,2}\/)[\w.-]+\/)?t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(s);
}

export function deliverySender() {
  const { HC_TERMINAL_ID: from, HC_TERMINAL_SOCKET, HC_SOCKET } = process.env;
  if (HC_TERMINAL_SOCKET && HC_SOCKET && HC_TERMINAL_SOCKET !== HC_SOCKET) return null;
  return isAddress(from) ? from : null;
}

function readFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) return String(argv[idx + 1] || "").trim();
  const prefixed = argv.find((a) => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1).trim() : "";
}

function finish(output = {}) {
  if (NO_DECISION) process.exit(1);
  process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}

function appHome() {
  if (process.env.HERDR_APP_HOME) return process.env.HERDR_APP_HOME;
  const legacy = join(homedir(), ".config", "herdr-app");
  if (process.platform === "win32" && process.env.APPDATA) {
    const roaming = join(process.env.APPDATA, "herdr-app");
    return existsSync(roaming) || !existsSync(legacy) ? roaming : legacy;
  }
  return process.env.XDG_CONFIG_HOME ? join(process.env.XDG_CONFIG_HOME, "herdr-app") : legacy;
}

function safeId(raw) {
  const id = String(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "_");
  return id === "." || id === ".." ? "" : id;
}

export function recordDelivery(from, to, at, now = Date.now()) {
  if (!isAddress(from) || !isAddress(to) || from === to || !Number.isSafeInteger(at)
    || at < 0 || at > now || now - at >= 30_000) return;
  const dir = join(appHome(), "herdrmon-talk", encodeURIComponent(from));
  if (existsSync(dir)) for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const file = join(dir, name), record = readJson(file);
    if (record?.kind === "talk" && now - record.at > TALK_KEEP_MS) rmSync(file, { force: true });
  }
  writeJsonAtomic(join(dir, `${at}-${randomUUID()}.json`), { kind: "talk", version: 2, from, to, at });
}

function unsuccessful(output) {
  return output && (output.error || output.is_error || output.isError || output.success === false
    || output.interrupted || output.cancelled || output.timed_out || output.signal
    || output.isAsync || output.background || output.isBackground || output.backgroundTaskId || output.background_task_id
    || output.status && !["completed", "success", "done"].includes(output.status));
}

function nativeReceipt(raw) {
  const r = parseMaybeJson(raw);
  return r && !r.error && r.wait == null && (r.status === null || typeof r.status === "string")
    && Number.isSafeInteger(r.turn) && r.turn >= 0
    && (r.started === null || typeof r.started === "boolean");
}

function recordHookDelivery(event, agent, now) {
  const from = deliverySender();
  if (!from || !SHELL_TOOL_NAMES.has(event.tool_name) || event.tool_target_is_remote || unsuccessful(event)) return;
  const input = parseMaybeJson(event.tool_input);
  if (!input || input.run_in_background || input.background || input.is_background || input.block_until_ms === 0
    || input.env || input.shell) return;
  const [bin, ...args] = literalArgv(input.command ?? input.cmd);
  if (!bin || /^[A-Za-z_]\w*=/.test(bin) || !["hc", "hc.exe"].includes(basename(bin))) return;
  const send = sendIntent(args);
  // A post hook has no send timestamp for --wait and cannot pin a reusable name after the fact.
  if (!send || send.wait || !isAddress(send.to)) return;
  const raw = event.tool_output ?? event.tool_response;
  // Codex Bash can supply just the command's output string, not an exit-code envelope.
  // In that case only hc's own structured SendResult is evidence. Never store that output.
  if (typeof raw === "string" && agent !== "cursor") {
    if (!nativeReceipt(raw)) return;
  } else {
    const out = parseMaybeJson(raw);
    if (!out || unsuccessful(out) || out.session_id != null || out.stderr) return;
    const codes = [out.exitCode, out.exit_code].filter((c) => c !== undefined);
    if (codes.length ? !codes.every((c) => c === 0) : !nativeReceipt(out.stdout)) return;
  }
  recordDelivery(from, send.to, now);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, path);
}

function clipText(raw, max = MAX_TASK_CHARS) {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function parseMaybeJson(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeAgentKey(raw) {
  const k = String(raw ?? "").trim().toLowerCase();
  if (!k) return "";
  if (k === "cursor-agent" || k === "agent") return "cursor";
  if (k === "claude-code") return "claude";
  return k;
}

function detectAgent(event, hookRaw) {
  const explicit = normalizeAgentKey(CLI_AGENT || event.agent || process.env.HERDRMON_SUBAGENT_APP);
  if (explicit) return explicit;
  const tp = String(event.agent_transcript_path || event.transcript_path || "").replace(/\\/g, "/");
  if (tp.includes("/.claude/") || event.agent_id || event.agent_type || event.tool_name === "Agent") return "claude";
  if (tp.includes("/.codex/") || event.tool_name === "spawn_agent") return "codex";
  if (tp.includes("/.cursor/") || tp.includes("/agent-transcripts/") || "conversation_id" in event || /^[a-z]/.test(hookRaw)) {
    return "cursor";
  }
  return "";
}

function normalizeEventName(raw) {
  switch (String(raw ?? "").trim()) {
    case "subagentStart":
    case "SubagentStart":
      return "subagentStart";
    case "subagentStop":
    case "SubagentStop":
      return "subagentStop";
    case "preToolUse":
    case "PreToolUse":
      return "preToolUse";
    case "postToolUse":
    case "PostToolUse":
      return "postToolUse";
    case "postToolUseFailure":
    case "PostToolUseFailure":
      return "postToolUseFailure";
    case "beforeSubmitPrompt":
    case "UserPromptSubmit":
    case "BeforeAgent": // Gemini CLI
      return "beforeSubmitPrompt";
    case "stop":
    case "Stop":
    case "AfterAgent": // Gemini CLI
      return "stop";
    case "sessionEnd":
    case "SessionEnd":
      return "sessionEnd";
    case "sessionStart":
    case "SessionStart":
      return "sessionStart";
    default:
      return String(raw ?? "").trim();
  }
}

function parseSubagentTranscriptPath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const normalized = rawPath.trim().replace(/\\/g, "/");
  const cursorMatch = normalized.match(/\/agent-transcripts\/([^/]+)\/subagents\/([^/]+)\.jsonl$/);
  if (cursorMatch) {
    return { parentConversationId: cursorMatch[1], subagentId: cursorMatch[2], path: rawPath.trim() };
  }
  const claudeMatch = normalized.match(/\/([^/]+)\/subagents\/(?:agent-)?([^/]+)\.jsonl$/);
  if (claudeMatch) {
    return { parentConversationId: claudeMatch[1], subagentId: claudeMatch[2], path: rawPath.trim() };
  }
  const simple = normalized.match(/\/subagents\/([^/]+)\.jsonl$/);
  if (simple) {
    return { parentConversationId: "", subagentId: simple[1], path: rawPath.trim() };
  }
  return null;
}

function deriveTranscriptPath(event, subagentId, agentKey) {
  if (typeof event.agent_transcript_path === "string" && event.agent_transcript_path.trim()) {
    return event.agent_transcript_path.trim();
  }
  const parentTranscript = typeof event.transcript_path === "string" ? event.transcript_path.trim() : "";
  if (!parentTranscript || !subagentId) return null;
  const idx = parentTranscript.lastIndexOf("/");
  if (idx < 0) return null;
  const dir = parentTranscript.slice(0, idx);
  if (agentKey === "claude") {
    const fileId = subagentId.startsWith("agent-") ? subagentId : `agent-${subagentId}`;
    const stem = parentTranscript.slice(idx + 1).replace(/\.jsonl$/, "");
    const sessionSub = `${dir}/${stem}/subagents/${fileId}.jsonl`;
    if (existsSync(sessionSub)) return sessionSub;
    return `${dir}/subagents/${fileId}.jsonl`;
  }
  return `${dir}/subagents/${subagentId}.jsonl`;
}

function readTranscriptFirstPrompt(path) {
  if (!path || !existsSync(path)) return "";
  let fd;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(8192);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    if (bytes <= 0) return "";
    const firstLine = buf.subarray(0, bytes).toString("utf8").split(/\r?\n/, 1)[0];
    if (!firstLine) return "";
    const row = JSON.parse(firstLine);
    const content = row?.message?.content ?? row?.content;
    if (typeof content === "string") return clipText(content, PROMPT_PREFIX_CHARS);
    if (Array.isArray(content)) {
      const texts = content.filter((b) => b?.type === "text" && b.text).map((b) => b.text);
      return clipText(texts.join(" "), PROMPT_PREFIX_CHARS);
    }
    return "";
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function listTermRecords(termDir) {
  if (!existsSync(termDir)) return [];
  const out = [];
  for (const name of readdirSync(termDir)) {
    if (!name.endsWith(".json")) continue;
    const file = join(termDir, name);
    const rec = readJson(file);
    if (rec && rec.id) out.push({ file, rec });
  }
  return out;
}

function findMatchingRecord(termDir, { subId, rawId, conversationId, type, transcriptPath }) {
  const entries = listTermRecords(termDir);
  const direct = entries.find(
    ({ rec }) =>
      rec.id === subId
      || (rawId && rec.childConversationId === rawId)
      || (transcriptPath && rec.transcriptPath === transcriptPath),
  );
  if (direct) return direct;

  // Correlate PreToolUse(Agent/Task) -> SubagentStart when agent_id != tool_use_id.
  const pending = entries.filter(({ rec }) => {
    if (rec.status !== "working" || rec.childConversationId) return false;
    if (conversationId && rec.conversationId && rec.conversationId !== conversationId) return false;
    return true;
  });
  if (pending.length === 1) return pending[0];
  if (pending.length > 1 && type) {
    const byType = pending.filter(({ rec }) => rec.type === type);
    if (byType.length === 1) return byType[0];
  }
  return null;
}

function bindChildTranscriptRecord(termDir, subInfo, event, now, terminalId, agentKey) {
  const entries = listTermRecords(termDir);
  const subId = safeId(subInfo.subagentId);
  const existing = entries.find(
    ({ rec }) =>
      rec.childConversationId === subInfo.subagentId
      || rec.transcriptPath === subInfo.path
      || rec.id === subId,
  );
  if (existing) {
    return existing;
  }

  const workingTasks = entries.filter(({ rec }) => {
    if (rec.status !== "working" || rec.transcriptPath) return false;
    if (subInfo.parentConversationId && rec.conversationId && rec.conversationId !== subInfo.parentConversationId) {
      return false;
    }
    return true;
  });

  if (workingTasks.length === 1) {
    return workingTasks[0];
  }
  if (workingTasks.length > 1) {
    const promptPrefix = readTranscriptFirstPrompt(subInfo.path);
    if (promptPrefix) {
      const matched = workingTasks.find(
        ({ rec }) => rec.promptPrefix && (rec.promptPrefix === promptPrefix || promptPrefix.startsWith(rec.promptPrefix.slice(0, 60))),
      );
      if (matched) return matched;
    }
    return null;
  }

  const file = join(termDir, `${subId}.json`);
  const prompt = readTranscriptFirstPrompt(subInfo.path);
  return {
    file,
    rec: {
      id: subId,
      agent: agentKey || "",
      parentTerminal: terminalId,
      conversationId: String(subInfo.parentConversationId || ""),
      childConversationId: subInfo.subagentId,
      type: String(event.subagent_type || event.agent_type || "subagent"),
      task: prompt,
      model: String(event.model || ""),
      transcriptPath: subInfo.path,
      status: "working",
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
    },
  };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

export async function runSubagentsHook(argv = process.argv) {
  NO_DECISION = argv.includes("--no-decision");
  ROOT_STATUS = argv.includes("--root-status");
  CLI_AGENT = readFlagValue(argv, "--agent");
  // `policy` prints the worktree policy text (nothing when it is off), for agents and wrappers
  // that have no hook Herdrmon knows: any of them can run it at session start.
  // `sync` rewrites the managed policy blocks of the instructions files recorded in
  // hooks/installed.json (OpenCode 2's global AGENTS.md). Herdrmon runs it when its setting changes.
  if (argv.slice(2).find((a) => !a.startsWith("-")) === "sync") {
    syncInstructionFiles();
    process.exit(0);
  }
  if (argv.slice(2).find((a) => !a.startsWith("-")) === "policy") {
    const policy = readAgentPolicy();
    if (policy.worktrees && process.env.HC_TERMINAL_ID) process.stdout.write(`${worktreePolicyText(policy.directory)}\n`);
    process.exit(0);
  }
  // Running at all means the agent runs Herdrmon's hooks: Codex only does once its user approved them.
  markSeen(CLI_AGENT);
  const terminal = String(process.env.HC_TERMINAL_ID ?? "").trim();
  const terminalId = safeId(terminal);
  if (!terminalId) finish();
  try {
    const raw = await readStdin();
    const event = normalizeHookPayload(raw.trim() ? JSON.parse(raw) : null);
    if (event && typeof event === "object") {
      try { handleEvent(event, terminalId); } catch { /* the status and policy below still apply */ }
      const hookRaw = String(event.hook_event_name || "");
      const hookName = normalizeEventName(hookRaw);
      if (ROOT_STATUS && detectAgent(event, hookRaw) === "cursor") {
        try { reportCursorRootStatus(hookName, event, terminal); } catch { /* best effort */ }
      }
      if (hookName === "sessionStart") finish(sessionStartOutput(detectAgent(event, hookRaw), readAgentPolicy()));
    }
  } catch {
    // Never block agent hooks on state write failures or malformed input.
  }
  finish();
}

// --- Cursor root status (OSC 7501, Program Status Protocol) ---
// cursor-agent does not report its state, so Herdr lists it as a plain program. Like
// awesome-ai-setup's mux-agent-status: sessionStart -> idle, prompt and each tool call ->
// working, stop -> done (error on status error, idle on aborted), sessionEnd -> clear.
// Events of a child transcript (an in-process subagent) never touch the root's state.
const CURSOR_APP = "cursor-agent";

export function cursorRootReport(hookName, event, currentState = "") {
  if (event?.subagent_id || parseSubagentTranscriptPath(event?.transcript_path)) return null;
  const tag = (state) => `state=${state}:app=${CURSOR_APP}`;
  switch (hookName) {
    // With a prompt on the command line, beforeSubmitPrompt can fire before sessionStart.
    case "sessionStart": return currentState === "working" ? null : tag("idle");
    case "beforeSubmitPrompt":
    case "postToolUse":
    case "postToolUseFailure": return tag("working");
    case "stop": return tag(event?.status === "error" ? "error" : event?.status === "aborted" ? "idle" : "done");
    case "sessionEnd": return "state=clear";
    default: return null;
  }
}

function terminalState(terminal) {
  for (const bin of ["hc", join(homedir(), ".local", "bin", "hc")]) {
    try {
      const out = execFileSync(bin, ["get", "--json", terminal], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 });
      const status = JSON.parse(out)?.status;
      return String((typeof status === "object" ? status?.state : status) ?? "");
    } catch (err) {
      if (err?.code !== "ENOENT") return "";
    }
  }
  return "";
}

function writeTty(path, data) {
  const fd = openSync(path, "w");
  try { writeSync(fd, data); } finally { closeSync(fd); }
}

// Cursor can spawn hooks without a controlling terminal: then use the nearest ancestor's.
function writeToAgentTerminal(data) {
  const override = process.env.HERDRMON_STATUS_TTY;
  if (override) { appendFileSync(override, data); return; }
  if (process.platform === "win32") return;
  try { writeTty("/dev/tty", data); return; } catch { /* no controlling terminal */ }
  let pid = process.ppid;
  for (let hops = 0; pid > 1 && hops < 32; hops++) {
    try {
      const tty = execFileSync("ps", ["-o", "tty=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 }).trim();
      if (tty && !/^\?+$/.test(tty)) {
        const path = `/dev/${tty}`;
        accessSync(path, fsConstants.W_OK);
        writeTty(path, data);
        return;
      }
      pid = Number(execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 }).trim());
    } catch {
      return;
    }
    if (!Number.isInteger(pid)) return;
  }
}

function reportCursorRootStatus(hookName, event, terminal) {
  const report = cursorRootReport(hookName, event, hookName === "sessionStart" ? terminalState(terminal) : "");
  if (report) writeToAgentTerminal(`\x1b]7501;${report}\x1b\\`);
}

// --- Opt-in agent policy (Herdrmon settings > WORK > Agents use worktrees) ---
const DEFAULT_WORKTREES_DIR = "~/.herdr/worktrees";

export const policyFilePath = (home = appHome()) => join(home, "herdrmon", "agent-policy.json");

export function readAgentPolicy(home = appHome()) {
  const policy = readJson(policyFilePath(home));
  if (policy?.worktrees !== true) return { worktrees: false };
  let directory = DEFAULT_WORKTREES_DIR;
  try {
    const settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
    const dir = settings?.worktrees?.directory;
    if (typeof dir === "string" && dir.trim()) directory = dir.trim();
  } catch { /* Herdr's default */ }
  return { worktrees: true, directory };
}

export function worktreePolicyText(directory = DEFAULT_WORKTREES_DIR) {
  const dir = String(directory).replace(/\/+$/, "");
  return [
    "Herdrmon worktree policy (turned on in the user's Herdrmon settings):",
    "- Before you change files for a feature or a fix in a git repository, work in a dedicated git worktree on its own branch, never in the repository's main checkout. Questions, reviews and read-only work need none.",
    "- Skip creating one when the current folder is already a linked worktree for this task (`git rev-parse --git-dir` differs from `git rev-parse --git-common-dir`), or when the user tells you to work in place.",
    `- Create it at ${dir}/<repo>/<slug>, the slug being the branch name with / as - (Herdr's worktree folder, so Herdr nests its space under the repo): \`git -C <repo> worktree add ${dir}/<repo>/<slug> -b <branch> [base]\`, or without -b for an existing branch. Then work from that absolute path.`,
    "- Give subagents and helper terminals the worktree's absolute path as their working directory.",
    "- Never remove a worktree or delete its branch unless the user asks, and then `git worktree remove` without --force: if git refuses, report the changes it holds.",
    "- In your final message, name the worktrees you created.",
  ].join("\n");
}

export function sessionStartOutput(agent, policy) {
  if (!policy?.worktrees) return {};
  const text = worktreePolicyText(policy.directory);
  // Cursor's sessionStart takes additional_context; Claude Code and Codex take hookSpecificOutput.
  if (agent === "cursor") return { additional_context: text };
  if (agent === "antigravity") return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
  return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } };
}

// For in-process plugins: record one event shaped like a Claude Code hook payload
// ({ hook_event_name, tool_name, tool_use_id, tool_input, session_id, agent }).
// <herdr-home>/herdrmon/hooks/seen.json: when each agent last ran its hook (at most one write
// a minute). Herdrmon's settings compare it with installed.json's approval.changedAt.
export function seenPath(home = appHome()) {
  return join(home, "herdrmon", "hooks", "seen.json");
}
function markSeen(agent) {
  const key = normalizeAgentKey(agent);
  if (!key) return;
  try {
    const file = seenPath();
    if (!existsSync(dirname(file))) return; // hooks not installed through Herdrmon
    const seen = readJson(file) || {};
    const now = Date.now();
    if (seen[key] && now - Date.parse(seen[key]) < 60_000) return;
    writeJsonAtomic(file, { ...seen, [key]: new Date(now).toISOString() });
  } catch { /* best effort */ }
}

export function recordHookEvent(event, terminal = process.env.HC_TERMINAL_ID) {
  const terminalId = safeId(String(terminal ?? "").trim());
  if (!terminalId || !event || typeof event !== "object") return;
  try { handleEvent(normalizeHookPayload(event), terminalId); } catch { /* never break the agent */ }
}

// The policy text for this terminal now, or "" (off, or not in a Herdr terminal).
export function currentPolicyText() {
  if (!process.env.HC_TERMINAL_ID) return "";
  try {
    const policy = readAgentPolicy();
    return policy.worktrees ? worktreePolicyText(policy.directory) : "";
  } catch {
    return "";
  }
}

// A marked block in an instructions file (OpenCode 2's global AGENTS.md, which it watches live):
// the policy text when on, removed when off. Returns whether the file changed.
export const POLICY_BLOCK_START = "<!-- herdrmon:agent-policy:start (managed by Herdrmon: change it in Herdrmon's settings) -->";
export const POLICY_BLOCK_END = "<!-- herdrmon:agent-policy:end -->";

export function syncInstructionFiles(home = appHome()) {
  const marker = readJson(join(home, "herdrmon", "hooks", "installed.json"));
  const policy = readAgentPolicy(home);
  const text = policy.worktrees ? worktreePolicyText(policy.directory) : "";
  const files = Object.values(marker?.agents ?? {}).flatMap((a) => (Array.isArray(a?.instructions) ? a.instructions : []));
  for (const file of files) {
    try { syncPolicyBlock(file, text); } catch { /* next file */ }
  }
  return files;
}

export function syncPolicyBlock(file, text) {
  let before = "";
  try { before = readFileSync(file, "utf8"); } catch { /* none yet */ }
  const start = before.indexOf(POLICY_BLOCK_START), end = before.indexOf(POLICY_BLOCK_END);
  let rest = before;
  if (start >= 0 && end > start) {
    rest = (before.slice(0, start) + before.slice(end + POLICY_BLOCK_END.length)).replace(/\n{3,}/g, "\n\n");
  }
  const body = rest.trim();
  const after = text
    ? `${body ? `${body}\n\n` : ""}${POLICY_BLOCK_START}\n${text}\n${POLICY_BLOCK_END}\n`
    : (body ? `${body}\n` : "");
  if (after === before) return false;
  if (!after && before) { rmSync(file, { force: true }); return true; }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, after);
  return true;
}

// Antigravity CLI (agy) sends camelCase protojson ({ hookEventName, conversationId, transcriptPath,
// toolCall: { id, name, args }, error, terminationReason }): map it to the Claude-shaped fields the
// core reads. Other payloads pass through unchanged.
export function normalizeHookPayload(event) {
  if (!event || typeof event !== "object" || event.hook_event_name || !event.hookEventName) return event;
  const call = event.toolCall && typeof event.toolCall === "object" ? event.toolCall : null;
  const failed = event.hookEventName === "PostToolUse" && Boolean(event.error);
  // A Stop while background work goes on (fullyIdle false) is not the end of the turn.
  const pendingStop = event.hookEventName === "Stop" && event.fullyIdle === false;
  const reason = String(event.terminationReason ?? "");
  return {
    ...event,
    agent: event.agent || "antigravity",
    hook_event_name: failed ? "PostToolUseFailure" : pendingStop ? "StopWithBackgroundWork" : event.hookEventName,
    session_id: event.conversationId ?? "",
    transcript_path: event.transcriptPath ?? null,
    cwd: event.cwd,
    model: event.modelName,
    ...(call ? { tool_name: call.name, tool_use_id: call.id, tool_input: call.args ?? {} } : {}),
    ...(event.hookEventName === "Stop"
      ? { status: reason === "ERROR" || event.error ? "error" : reason === "USER_CANCELED" ? "aborted" : "completed" }
      : {}),
  };
}

function handleEvent(event, terminalId) {
  const termDir = join(appHome(), "herdrmon-subagents", terminalId);
  const hookRaw = String(event.hook_event_name || "");
  const hookName = normalizeEventName(hookRaw);
  const agentKey = detectAgent(event, hookRaw);
  const conversationId = String(event.parent_conversation_id || event.conversation_id || event.session_id || "");
  const now = Date.now();
  if (hookName === "subagentStart") {
    const rawId = String(
      event.subagent_id
      || event.agent_id
      || (typeof event.agent_transcript_path === "string"
        ? event.agent_transcript_path.split("/").pop()?.replace(/\.jsonl$/, "")
        : "")
      || event.tool_call_id
      || event.generation_id
      || "",
    ).trim();
    const subId = safeId(rawId);
    const subType = String(event.subagent_type || event.agent_type || "");
    const derivedPath = deriveTranscriptPath(event, rawId || subId, agentKey);
    if (subId) {
      const matched = findMatchingRecord(termDir, {
        subId,
        rawId,
        conversationId,
        type: subType,
        transcriptPath: derivedPath,
      });
      const file = matched?.file || join(termDir, `${subId}.json`);
      const prev = matched?.rec || readJson(file);
      const record = {
        ...(prev || {}),
        id: prev?.id || subId,
        agent: agentKey || prev?.agent || "",
        parentTerminal: terminalId,
        conversationId: conversationId || prev?.conversationId || "",
        childConversationId: rawId || prev?.childConversationId || "",
        type: subType || prev?.type || "subagent",
        task: clipText(event.task) || prev?.task || "",
        model: String(event.subagent_model || event.model || prev?.model || ""),
        transcriptPath: derivedPath || prev?.transcriptPath || null,
        status: "working",
        startedAt: prev?.startedAt ?? now,
        updatedAt: now,
        finishedAt: null,
      };
      writeJsonAtomic(file, record);
    }
  } else if (hookName === "subagentStop") {
    const rawId = String(
      event.subagent_id
      || event.agent_id
      || (typeof event.agent_transcript_path === "string"
        ? event.agent_transcript_path.split("/").pop()?.replace(/\.jsonl$/, "")
        : "")
      || "",
    ).trim();
    const subId = safeId(rawId);
    const subType = String(event.subagent_type || event.agent_type || "");
    const derivedPath = deriveTranscriptPath(event, rawId || subId, agentKey);
    if (subId) {
      const matched = findMatchingRecord(termDir, {
        subId,
        rawId,
        conversationId,
        type: subType,
        transcriptPath: derivedPath,
      });
      const file = matched?.file || join(termDir, `${subId}.json`);
      const prev = matched?.rec || readJson(file);
      const record = {
        ...(prev || {}),
        id: prev?.id || subId,
        agent: agentKey || prev?.agent || "",
        parentTerminal: terminalId,
        conversationId: conversationId || prev?.conversationId || "",
        childConversationId: rawId || prev?.childConversationId || "",
        type: subType || prev?.type || "subagent",
        task: clipText(event.task) || prev?.task || "",
        model: String(event.subagent_model || event.model || prev?.model || ""),
        transcriptPath: derivedPath || prev?.transcriptPath || null,
        status: event.status === "error" ? "error" : "done",
        startedAt: prev?.startedAt ?? now,
        updatedAt: now,
        finishedAt: now,
      };
      writeJsonAtomic(file, record);
    }
  } else if (hookName === "preToolUse") {
    const childInfo = parseSubagentTranscriptPath(event.transcript_path);
    if (SPAWN_TOOL_NAMES.has(event.tool_name)) {
      const input = parseMaybeJson(event.tool_input) || {};
      const subId = safeId(event.tool_use_id || input.resume || event.generation_id);
      if (subId) {
        const file = join(termDir, `${subId}.json`);
        const prev = readJson(file);
        const resumedId = typeof input.resume === "string" && input.resume.trim() ? input.resume.trim() : "";
        const record = {
          id: subId,
          agent: agentKey || prev?.agent || "",
          toolUseId: event.tool_use_id || prev?.toolUseId || subId,
          parentTerminal: terminalId,
          conversationId: conversationId || prev?.conversationId || "",
          childConversationId: resumedId || prev?.childConversationId || "",
          parentTranscriptPath: event.transcript_path || prev?.parentTranscriptPath || null,
          type: String(input.subagent_type || input.agent_type || input.TypeName || prev?.type || "subagent"),
          task: clipText(input.description || input.prompt || input.message || input.Description || input.Prompt || input.Task) || prev?.task || "",
          promptPrefix: clipText(input.prompt || input.message || input.Prompt || input.Task, PROMPT_PREFIX_CHARS) || prev?.promptPrefix || "",
          model: String((input.model && input.model !== "inherit" ? input.model : "") || event.model || prev?.model || ""),
          background: Boolean(input.run_in_background),
          transcriptPath: (resumedId ? deriveTranscriptPath(event, resumedId, agentKey) : null) || prev?.transcriptPath || null,
          status: "working",
          startedAt: prev?.startedAt ?? now,
          updatedAt: now,
          finishedAt: null,
        };
        writeJsonAtomic(file, record);
      }
    } else if (childInfo) {
      const bound = bindChildTranscriptRecord(termDir, childInfo, event, now, terminalId, agentKey);
      if (bound) {
        writeJsonAtomic(bound.file, {
          ...bound.rec,
          agent: bound.rec.agent || agentKey || "",
          childConversationId: childInfo.subagentId,
          transcriptPath: childInfo.path,
          model: bound.rec.model || String(event.model || ""),
          updatedAt: now,
        });
      }
    }
  } else if (hookName === "postToolUse" || hookName === "postToolUseFailure") {
    if (hookName === "postToolUse") {
      try { recordHookDelivery(event, agentKey, now); } catch { /* never affect subagent bookkeeping */ }
    }
    const childInfo = parseSubagentTranscriptPath(event.transcript_path);
    if (SPAWN_TOOL_NAMES.has(event.tool_name)) {
      const subId = safeId(event.tool_use_id);
      if (subId) {
        const file = join(termDir, `${subId}.json`);
        const prev = readJson(file);
        const output = parseMaybeJson(event.tool_output ?? event.tool_response);
        const agentId = typeof (output?.agentId ?? output?.agent_id) === "string" && String(output.agentId ?? output.agent_id).trim()
          ? String(output.agentId ?? output.agent_id).trim()
          : "";
        const derivedPath = agentId
          ? deriveTranscriptPath({ transcript_path: prev?.parentTranscriptPath || event.transcript_path }, agentId, agentKey || prev?.agent)
          : null;
        const stillBackground = hookName === "postToolUse" && (
          prev?.background === true
          || output?.isAsync === true
          || output?.status === "running"
          || output?.status === "running_in_background"
          || output?.status === "started"
          || output?.status === "async_launched"
        );
        // Agents without a usable PreToolUse (Antigravity) are first seen here.
        const input = prev ? {} : parseMaybeJson(event.tool_input) || {};
        const firstSeen = prev ? {} : {
          type: String(input.subagent_type || input.agent_type || input.TypeName || "subagent"),
          task: clipText(input.description || input.prompt || input.message || input.Description || input.Prompt || input.Task) || "",
          model: String(event.model || ""),
        };
        const record = {
          ...(prev || { id: subId, parentTerminal: terminalId, startedAt: now }),
          ...firstSeen,
          id: subId,
          agent: agentKey || prev?.agent || "",
          parentTerminal: terminalId,
          conversationId: conversationId || prev?.conversationId || "",
          childConversationId: agentId || prev?.childConversationId || "",
          transcriptPath: derivedPath || prev?.transcriptPath || null,
          background: stillBackground,
          status: stillBackground ? "working" : (hookName === "postToolUseFailure" ? "error" : "done"),
          updatedAt: now,
          finishedAt: stillBackground ? null : now,
        };
        writeJsonAtomic(file, record);
      }
    } else if (childInfo) {
      const bound = bindChildTranscriptRecord(termDir, childInfo, event, now, terminalId, agentKey);
      if (bound) {
        writeJsonAtomic(bound.file, {
          ...bound.rec,
          agent: bound.rec.agent || agentKey || "",
          childConversationId: childInfo.subagentId,
          transcriptPath: childInfo.path,
          updatedAt: now,
        });
      }
    }
  } else if (hookName === "beforeSubmitPrompt") {
    if (existsSync(termDir)) {
      for (const name of readdirSync(termDir)) {
        if (!name.endsWith(".json")) continue;
        const file = join(termDir, name);
        const rec = readJson(file);
        if (!rec || rec.status !== "working" || now - (rec.updatedAt || rec.startedAt || 0) > STALE_MS) {
          rmSync(file, { force: true });
        }
      }
    }
  } else if (hookName === "stop") {
    const childInfo = parseSubagentTranscriptPath(event.transcript_path);
    const status = event.status === "error" ? "error" : "done";
    if (childInfo) {
      const bound = bindChildTranscriptRecord(termDir, childInfo, event, now, terminalId, agentKey);
      if (bound) {
        writeJsonAtomic(bound.file, {
          ...bound.rec,
          agent: bound.rec.agent || agentKey || "",
          childConversationId: childInfo.subagentId,
          transcriptPath: childInfo.path,
          status,
          updatedAt: now,
          finishedAt: now,
        });
      }
    } else if (!event.subagent_id && !event.agent_id && existsSync(termDir)) {
      for (const name of readdirSync(termDir)) {
        if (!name.endsWith(".json")) continue;
        const file = join(termDir, name);
        const rec = readJson(file);
        // A parent turn can end while an asynchronous child keeps running.
        if (!rec || rec.status !== "working" || rec.background === true) continue;
        if (conversationId && rec.conversationId && rec.conversationId !== conversationId) continue;
        writeJsonAtomic(file, {
          ...rec,
          status,
          updatedAt: now,
          finishedAt: now,
        });
      }
    }
  } else if (hookName === "sessionEnd") {
    if (!event.subagent_id && !event.agent_id && !parseSubagentTranscriptPath(event.transcript_path) && existsSync(termDir)) {
      rmSync(termDir, { recursive: true, force: true });
    }
  }
}

// Imported by a plugin, argv[1] is the agent's own entry, which can be a virtual path
// (OpenCode's Bun binary: /$bunfs/root/opencode) that realpath rejects.
function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  await runSubagentsHook();
}
