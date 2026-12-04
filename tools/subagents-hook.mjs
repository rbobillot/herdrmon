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

import {
  closeSync,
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
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NO_DECISION = process.argv.includes("--no-decision");
const STALE_MS = 12 * 60 * 60 * 1000;
const MAX_TASK_CHARS = 800;
const PROMPT_PREFIX_CHARS = 240;
const SPAWN_TOOL_NAMES = new Set(["Task", "Agent", "spawn_agent"]);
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

function readFlagValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return String(process.argv[idx + 1] || "").trim();
  const prefixed = process.argv.find((a) => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1).trim() : "";
}

const CLI_AGENT = readFlagValue("--agent");

function finish() {
  if (NO_DECISION) process.exit(1);
  process.stdout.write("{}\n");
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
      return "beforeSubmitPrompt";
    case "stop":
    case "Stop":
      return "stop";
    case "sessionEnd":
    case "SessionEnd":
      return "sessionEnd";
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

export async function runSubagentsHook() {
  const terminal = String(process.env.HC_TERMINAL_ID ?? "").trim();
  const terminalId = safeId(terminal);
  if (!terminalId) finish();
  try {
    const raw = await readStdin();
    const event = raw.trim() ? JSON.parse(raw) : null;
    if (event && typeof event === "object") handleEvent(event, terminalId);
  } catch {
    // Never block agent hooks on state write failures or malformed input.
  }
  finish();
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
          type: String(input.subagent_type || input.agent_type || prev?.type || "subagent"),
          task: clipText(input.description || input.prompt || input.message) || prev?.task || "",
          promptPrefix: clipText(input.prompt || input.message, PROMPT_PREFIX_CHARS) || prev?.promptPrefix || "",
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
        const record = {
          ...(prev || { id: subId, parentTerminal: terminalId, startedAt: now }),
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

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runSubagentsHook();
}
