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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NO_DECISION = process.argv.includes("--no-decision");
const STALE_MS = 12 * 60 * 60 * 1000;
const MAX_TASK_CHARS = 800;
const PROMPT_PREFIX_CHARS = 240;
const SPAWN_TOOL_NAMES = new Set(["Task", "Agent", "spawn_agent"]);
const SHELL_TOOL_NAMES = new Set(["Shell", "Bash", "shell", "exec_command", "shell_command"]);
const TALK_KEEP_MS = 60_000;

// Keep this standalone parser identical to the copy in mods/herdrmon/interactions.js.
export function parseHcSendTargets(command, self = "") {
  const targets = new Set();
  function segments(text) {
    const result = [];
    let words = [], value = "", started = false, quote = "", dynamic = false, quoted = false;
    const push = () => {
      if (started) words.push({ value, dynamic });
      value = ""; started = dynamic = quoted = false;
    };
    const split = () => { push(); if (words.length) result.push(words); words = []; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i], next = text[i + 1];
      if (ch === quote) { quote = ""; continue; }
      if (!quote && (ch === "'" || ch === '"')) { quote = ch; started = quoted = true; continue; }
      if (quote !== "'" && ch === "\\"
        && (!quote || next === "$" || next === "`" || next === '"' || next === "\\" || next === "\n")) {
        if (next === undefined) return result;
        if (next !== "\n") { value += next; started = quoted = true; }
        i++;
        continue;
      }
      // Do not mistake substitutions or here-doc text for commands. This is a literal parser.
      if (quote !== "'" && (ch === "`" || (ch === "$" && next === "("))) return result;
      if (!quote && ((ch === "<" && next === "<") || (/[<>]/.test(ch) && next === "("))) return result;
      if (!quote && ch === "#" && !started) {
        split();
        const end = text.indexOf("\n", i);
        if (end < 0) break;
        i = end;
        continue;
      }
      if (!quote && (/[<>]/.test(ch) || ch === "&" && next === ">")) {
        // A literal redirection's operator and destination aren't command arguments.
        if (ch !== "&" && !quoted && /^\d+$/.test(value)) { value = ""; started = dynamic = false; }
        push(); words.push({ redirect: true });
        if (next && (/[<>&]/.test(next) || ch === ">" && next === "|")) i++;
        if (ch === "&" && text[i + 1] === ">") i++;
        continue;
      }
      if (!quote && /[;&|()\n]/.test(ch)) { split(); continue; }
      if (!quote && /\s/.test(ch)) { push(); continue; }
      if ((quote !== "'" && ch === "$") || (!quote && /[*?[\]~]/.test(ch))) dynamic = true;
      value += ch; started = true;
    }
    if (!quote) split();
    return result;
  }
  function visit(input, depth) {
    if (depth > 8) return;
    const batches = Array.isArray(input)
      ? input.every((value) => typeof value === "string") ? [input.map((value) => ({ value }))] : []
      : typeof input === "string" ? segments(input) : [];
    for (const raw of batches) {
      const batch = [];
      let malformed = false;
      for (let i = 0; i < raw.length; i++) {
        if (!raw[i].redirect) batch.push(raw[i]);
        else if (!raw[i + 1] || raw[++i].redirect) { malformed = true; break; }
      }
      if (malformed) continue;
      let start = 0;
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(batch[start]?.value ?? "")) start++;
      const [bin, verb, ...args] = batch.slice(start);
      if (!bin || bin.dynamic) continue;
      const name = bin.value.split("/").pop();
      if (/^(?:bash|sh|zsh)$/.test(name)) {
        for (let i = 1; i < batch.length - start; i++) {
          const option = batch[start + i].value;
          if (!/^-[a-zA-Z]+$/.test(option)) break;
          if (option.includes("c")) { visit(batch[start + i + 1]?.value, depth + 1); break; }
        }
        continue;
      }
      if (name !== "hc" || verb?.value !== "send" || verb.dynamic) continue;
      const positional = [];
      let options = true, valid = true;
      for (let i = 0; i < args.length; i++) {
        const arg = args[i], word = arg.value;
        if (options && word === "--") { options = false; continue; }
        if (options && (word === "-h" || word === "--help")) { valid = false; break; }
        if (options && ["--wait", "--force", "--json"].includes(word)) continue;
        if (options && /^--(?:timeout|if)=.+/.test(word)) continue;
        if (options && (word === "--timeout" || word === "--if")) {
          if (!args[++i]?.value || args[i].value.startsWith("-")) { valid = false; break; }
          continue;
        }
        if (options && word.startsWith("-")) { valid = false; break; }
        positional.push(arg);
      }
      const [target, text] = positional;
      const to = target?.value;
      if (valid && positional.length === 2 && !target.dynamic && text.value.trim()
        && to.trim() === to && to && to !== self && to !== "." && to !== ".."
        && !/[\u0000-\u001f\u007f]/.test(to)) targets.add(to);
    }
  }
  visit(command, 0);
  return [...targets];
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
  return process.env.HERDR_APP_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
}

function safeId(raw) {
  const id = String(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "_");
  return id === "." || id === ".." ? "" : id;
}

function recordTalk(event, from, now) {
  if (!SHELL_TOOL_NAMES.has(event.tool_name)) return;
  // Preserve a machine-qualified sender in the record but never use a slash in the directory.
  const parts = from.split("/");
  if (from.length > 256 || parts.length > 2
    || parts.some((s) => !/^[A-Za-z0-9._-]+$/.test(s) || s === "." || s === "..")) return;
  const input = parseMaybeJson(event.tool_input);
  const command = input?.command ?? input?.cmd ?? event.command ?? event.cmd;
  const targets = parseHcSendTargets(command, from);
  const dir = join(appHome(), "herdrmon-talk", encodeURIComponent(from));
  if (existsSync(dir)) for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const file = join(dir, name), record = readJson(file);
    if (record?.kind === "talk" && now - record.at > TALK_KEEP_MS) rmSync(file, { force: true });
  }
  for (const to of targets) if (to.length <= 256) {
    writeJsonAtomic(join(dir, `${now}-${randomUUID()}.json`), { kind: "talk", version: 1, from, to, at: now });
  }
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
    if (event && typeof event === "object") handleEvent(event, terminalId, terminal);
  } catch {
    // Never block agent hooks on state write failures or malformed input.
  }
  finish();
}

function handleEvent(event, terminalId, terminal) {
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
    try { recordTalk(event, terminal, now); } catch { /* independent of subagent bookkeeping */ }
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
        if (!rec || rec.status !== "working") continue;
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
