// Pure helpers for merging hc run sub-agents with hook/plugin-reported subagents
// (Cursor, Claude Code, Codex, OpenCode, etc.) and parsing subagent JSONL transcripts.
// Kept free of Herdr imports for node --test.

import { agentRollKey, hookRollKey } from "./rolls.js";

export const SUBAGENT_DONE_TTL_MS = 15000;
export const CURSOR_SUBAGENT_DONE_TTL_MS = SUBAGENT_DONE_TTL_MS;

const AGENT_SOURCE_LABELS = {
  cursor: "Cursor Task",
  "cursor-agent": "Cursor Task",
  claude: "Claude Agent",
  "claude-code": "Claude Agent",
  codex: "Codex subagent",
  opencode: "OpenCode subagent",
  gemini: "Gemini subagent",
  antigravity: "Antigravity subagent",
  copilot: "Copilot subagent",
  amp: "Amp subagent",
  pi: "Pi subagent",
  grok: "Grok subagent",
};

export function isHookSubagent(sub) {
  return sub?.kind === "hook" || sub?.kind === "cursor";
}

export function normalizeSubagentApp(raw) {
  const k = String(raw ?? "").trim().toLowerCase();
  if (!k) return "";
  if (k === "cursor-agent" || k === "agent") return "cursor";
  if (k === "claude-code") return "claude";
  return k;
}

export function subagentSourceLabel(sub) {
  if (!isHookSubagent(sub)) return "hc sub-agent";
  const agentKey = normalizeSubagentApp(sub?.agent);
  if (agentKey && AGENT_SOURCE_LABELS[agentKey]) return AGENT_SOURCE_LABELS[agentKey];
  if (sub?.parentProgramName) return `${sub.parentProgramName} subagent`;
  if (agentKey) return `${agentKey} subagent`;
  return "Hook subagent";
}

export function cleanUserQueryText(raw) {
  let s = String(raw ?? "");
  s = s.replace(/<timestamp>[\s\S]*?<\/timestamp>/gi, "");
  const queryMatch = s.match(/<user_query>([\s\S]*?)<\/user_query>/i);
  if (queryMatch) s = queryMatch[1];
  return s.replace(/\s+/g, " ").trim();
}

export function summarizeToolInput(name, input) {
  let obj = input;
  if (typeof obj === "string") {
    try {
      const parsed = JSON.parse(obj);
      if (parsed && typeof parsed === "object") obj = parsed;
    } catch {
      const trimmed = obj.replace(/\s+/g, " ").trim();
      return trimmed.length > 120 ? `${trimmed.slice(0, 119)}…` : trimmed;
    }
  }
  if (!obj || typeof obj !== "object") return "";
  for (const field of ["command", "cmd", "description", "file_path", "path", "pattern", "glob_pattern", "url", "query", "toolName", "subagent_type", "prompt"]) {
    if (obj[field]) {
      const val = String(obj[field]).replace(/\s+/g, " ").trim();
      if (field === "toolName" && obj.namespace) return `${obj.namespace}.${val}`;
      return val.length > 120 ? `${val.slice(0, 119)}…` : val;
    }
  }
  if (name === "ReadFile" && obj.path) return String(obj.path);
  return "";
}

function extractTextFromContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((c) => c && typeof c === "object" && (c.type === "text" || c.type === "input_text" || c.type === "output_text") && typeof c.text === "string")
      .map((c) => c.text)
      .join(" ");
  }
  return "";
}

export function parseSubagentTranscript(jsonlText, { maxEntries = 48 } = {}) {
  const lines = String(jsonlText ?? "").split(/\r?\n/).filter((l) => l.trim());
  let prompt = "";
  const entries = [];
  let ended = false;
  let endStatus = null;

  for (const line of lines) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (!rec || typeof rec !== "object") continue;

    // Cursor turn completion & Claude result markers
    if (rec.type === "turn_ended" || rec.type === "result") {
      ended = true;
      endStatus = rec.status ?? (rec.is_error ? "error" : "done");
      continue;
    }

    // Codex rollout / event_msg / response_item lines
    if (rec.type === "event_msg" && rec.payload && typeof rec.payload === "object") {
      const p = rec.payload;
      if (p.type === "task_complete") {
        ended = true;
        endStatus = "done";
      } else if (p.type === "user_message" && !prompt && typeof p.message === "string") {
        prompt = cleanUserQueryText(p.message);
      } else if (p.type === "agent_message" && typeof p.message === "string") {
        const text = p.message.replace(/\s+/g, " ").trim();
        if (text) entries.push({ kind: "text", name: "Reply", detail: text.length > 260 ? `${text.slice(0, 259)}…` : text });
      }
      continue;
    }
    if (rec.type === "response_item" && rec.payload && typeof rec.payload === "object") {
      const p = rec.payload;
      if (p.type === "function_call" || p.type === "custom_tool_call") {
        const name = String(p.name || "tool");
        const detail = summarizeToolInput(name, p.arguments ?? p.input);
        entries.push({ kind: "tool", name, detail });
      } else if (p.type === "message" && p.role === "user" && !prompt) {
        prompt = cleanUserQueryText(extractTextFromContent(p.content));
      } else if (p.type === "message" && p.role === "assistant") {
        const text = extractTextFromContent(p.content).replace(/\s+/g, " ").trim();
        if (text) entries.push({ kind: "text", name: "Reply", detail: text.length > 260 ? `${text.slice(0, 259)}…` : text });
      }
      continue;
    }

    // Cursor (rec.role) & Claude Code (rec.type === "user" | "assistant" + rec.message.content)
    const role = rec.role || rec.message?.role || (rec.type === "user" || rec.type === "assistant" ? rec.type : null);
    const rawContent = rec.message?.content ?? rec.content;

    if (role === "user" && !prompt) {
      const text = extractTextFromContent(rawContent);
      if (text) prompt = cleanUserQueryText(text);
      continue;
    }

    if (role === "assistant") {
      if (typeof rawContent === "string") {
        const text = rawContent.replace(/\s+/g, " ").trim();
        if (text) entries.push({ kind: "text", name: "Reply", detail: text.length > 260 ? `${text.slice(0, 259)}…` : text });
        continue;
      }
      const content = Array.isArray(rawContent) ? rawContent : [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "tool_use") {
          const name = String(block.name || "tool");
          const detail = summarizeToolInput(name, block.input);
          entries.push({ kind: "tool", name, detail });
        } else if (block.type === "text" && typeof block.text === "string") {
          const text = block.text.replace(/\s+/g, " ").trim();
          if (text) entries.push({ kind: "text", name: "Reply", detail: text.length > 260 ? `${text.slice(0, 259)}…` : text });
        }
      }
    }
  }

  return {
    prompt,
    entries: entries.length > maxEntries ? entries.slice(-maxEntries) : entries,
    ended,
    endStatus,
  };
}

export function formatElapsedMs(ms) {
  const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function normalizeHookSubagentStatus(raw) {
  if (raw === "working") return "working";
  if (raw === "error") return "blocked";
  return "done";
}

export function mergeParentSubagents(parent, terminalChildren = [], hookRecords = [], {
  now = Date.now(),
  doneTtlMs = SUBAGENT_DONE_TTL_MS,
  pickSpecies,
  isShiny,
  ballFor = () => null,
  sceneLabels,
  paneByTerminal = {},
  tabs = {},
} = {}) {
  const subs = [];
  const seen = new Set();

  for (const t of terminalChildren) {
    if (!t || t.parent !== parent.address) continue;
    const addr = String(t.address);
    if (seen.has(addr)) continue;
    seen.add(addr);
    const pane = paneByTerminal[addr] ?? null;
    const rollKey = agentRollKey(addr);
    subs.push({
      kind: "terminal",
      agent: t.program?.key || "",
      parentProgramName: parent.program?.name || "",
      address: addr,
      subagentId: addr,
      parent: parent.address,
      rollKey, spaceKey: parent.spaceKey ?? null, ball: ballFor(rollKey),
      pane: pane?.pane ?? null,
      tabSettled: pane ? tabs[pane.tab]?.settled === true : parent.tabSettled === true,
      exited: t.state === "finished",
      status: t.status ?? "idle",
      species: pickSpecies(addr),
      shiny: isShiny(addr, "terminal", rollKey, parent.spaceKey),
      name: t.name || t.program?.name || addr,
      title: t.name || t.title || t.program?.name || addr,
      program: t.program ?? null,
      cwd: t.cwd ?? parent.cwd ?? null,
      labels: sceneLabels ? sceneLabels(t.labels) : {},
      startedAt: null,
      finishedAt: null,
      transcriptPath: null,
      model: "",
      task: "",
      type: t.program?.name || "terminal",
    });
  }

  for (const rec of hookRecords) {
    if (!rec || rec.parentTerminal !== parent.address || !rec.id) continue;
    const status = normalizeHookSubagentStatus(rec.status);
    if (status !== "working" && rec.finishedAt && now - rec.finishedAt > doneTtlMs) continue;
    const subId = String(rec.id);
    if (seen.has(subId)) continue;
    seen.add(subId);
    const typeLabel = String(rec.type || "subagent");
    const task = String(rec.task || "");
    const agent = normalizeSubagentApp(rec.agent || parent.app || parent.program?.key || "");
    const parentProgramName = String(parent.program?.name || "");
    const rollKey = hookRollKey(parent.address, subId);
    subs.push({
      kind: "hook",
      agent,
      parentProgramName,
      address: `${parent.address}:${subId}`,
      subagentId: subId,
      childConversationId: String(rec.childConversationId || ""),
      parent: parent.address,
      rollKey, spaceKey: parent.spaceKey ?? null, ball: ballFor(rollKey),
      pane: null,
      tabSettled: parent.tabSettled === true,
      background: rec.background === true,
      status,
      species: pickSpecies(subId),
      shiny: isShiny(subId, "hook", rollKey, parent.spaceKey),
      name: typeLabel,
      title: task || typeLabel,
      program: { key: agent ? `${agent}-subagent` : "hook-subagent", name: typeLabel },
      cwd: parent.cwd ?? null,
      labels: {},
      startedAt: rec.startedAt ?? null,
      updatedAt: rec.updatedAt ?? null,
      finishedAt: rec.finishedAt ?? null,
      transcriptPath: rec.transcriptPath ?? null,
      model: String(rec.model || ""),
      task,
      type: typeLabel,
    });
  }

  return subs;
}
