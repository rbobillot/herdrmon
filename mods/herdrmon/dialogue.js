// Pure dialogue layout, input and lifecycle policy. All host calls live in World.
export const LINES_PER_PAGE = 2;
export const DEFAULT_CHOICES = Object.freeze([
  Object.freeze({ id: "reply", label: "REPLY" }),
  Object.freeze({ id: "open-panes", label: "OPEN PANES" }),
]);
export const GREETING_TEXT = "Hello! What can I do for you?";
export const GREET_MS = 6000;
export const GREET_PENDING_MS = 6000;
export const GREET_MAX_KNOWN = 512;
export const GREET_WATCH_MAX = 14; // Covers the 6 s welcome at 250 ms, then 450 ms per read.
const TALK_INTENT_MS = 6000;

export function machineOfAddress(address) {
  const slash = address.indexOf("/");
  return slash < 0 ? "" : address.slice(0, slash);
}

export function readyMachinesOf(spaces, machines) {
  const ready = new Set(machines.filter((m) => m.name && m.layout === "ready").map((m) => m.name));
  if (spaces.length > 0 || machines.every((m) => m.layout !== "loading")) ready.add("");
  return ready;
}

const uniqueAddresses = (value) => [...new Set(Array.isArray(value)
  ? value.filter((address) => typeof address === "string" && address.length > 0) : [])];

export function normalizeGreeted(value) {
  return {
    v: 1,
    known: uniqueAddresses(value?.v === 1 ? value.known : null),
    greeted: uniqueAddresses(value?.v === 1 ? value.greeted : null),
  };
}

export function rememberGreeted(value, { known = [], greeted = [], live = new Set(), ready = new Set() } = {}) {
  const current = normalizeGreeted(value);
  const all = uniqueAddresses([...current.known, ...known, ...greeted]);
  const stale = all.filter((address) => !live.has(address) && ready.has(machineOfAddress(address)));
  const evict = new Set(stale.slice(0, Math.max(0, stale.length - GREET_MAX_KNOWN)));
  const next = {
    v: 1,
    known: evict.size ? all.filter((address) => !evict.has(address)) : all,
    // Tombstones for actual greetings survive known-address eviction for the whole session.
    greeted: uniqueAddresses([...current.greeted, ...greeted]),
  };
  const same = (a, b) => Array.isArray(b) && a.length === b.length && a.every((address, i) => address === b[i]);
  return value?.v === 1 && same(next.known, value.known) && same(next.greeted, value.greeted) ? value : next;
}

export function diffGreetingNewcomers(regionList, { known, greeted }, baselined) {
  const seen = new Set([...known, ...greeted]);
  return regionList.filter((p) => p.kind === "shell" && p.address && !seen.has(p.address)
    && baselined.has(machineOfAddress(p.address)));
}

export function pickGreeting(newcomers, spaceId) {
  if (spaceId == null) return null;
  const local = newcomers.filter((p) => p.space === spaceId);
  return local.find((p) => p.focused) ?? local.at(-1) ?? null;
}

export function greetingDisposition(pending, {
  now, spaceId, mapKey, visible, frame, actor, ready, hasDialogue, hasTalkIntent,
  focusedAddress, anim, playerMode, flyingIn,
}) {
  if (!pending || !visible || frame || !ready || hasDialogue || hasTalkIntent
    || spaceId !== pending.spaceId || mapKey !== pending.mapKey || actor?.space !== spaceId
    || now - pending.at >= GREET_PENDING_MS || greetingTargetStale(actor)
    || greetingFocusLost({ greeting: true, greetFrom: pending.greetFrom, target: actor }, focusedAddress)) return "drop";
  return anim && (playerMode !== "idle" || flyingIn) ? "wait" : "open";
}

export function makeGreetingSpec(target, now, greetFrom, returnFocusTarget) {
  return {
    text: GREETING_TEXT, choices: DEFAULT_CHOICES, target, greeting: true, engaged: false,
    allowInSplit: true, focusAddress: undefined, greetFrom, returnFocusTarget, expiresAt: now + GREET_MS,
  };
}

export function greetingFocusLost(dialogue, focusedAddress) {
  return !!(dialogue?.greeting && focusedAddress && focusedAddress !== dialogue.greetFrom
    && focusedAddress !== dialogue.target?.address);
}

export const greetingTargetStale = (p) => p?.kind !== "shell" || p.status === "working";

export function promptSignature(text) {
  return String(text ?? "").split(/\r\n?|\n/).map((line) => line.trimEnd()).filter(Boolean).slice(-4).join("\n");
}

export function dialogueCols(width, charPx, inset = 64) {
  return Math.max(1, Math.floor((width - inset) / Math.max(1, charPx)) || 1);
}

// QuickJS need not ship Intl.Segmenter. Preserve code points, combining marks, emoji modifiers,
// joined emoji and flag pairs when long words have to break.
function glyphs(word) {
  const out = [];
  let joined = false, regional = false;
  for (const cp of Array.from(word)) {
    const isRegional = /^[\u{1f1e6}-\u{1f1ff}]$/u.test(cp);
    if (out.length && (joined || cp === "\u200d" || (regional && isRegional)
      || /^[\p{M}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]$/u.test(cp))) {
      out[out.length - 1] += cp;
    } else {
      out.push(cp);
    }
    joined = cp === "\u200d";
    regional = isRegional && !regional;
  }
  return out;
}

function lineRecords(text, cols) {
  const width = Math.max(1, Math.floor(cols) || 1);
  const lines = [];
  let base = 0;
  for (const para of String(text ?? "").trim().split(/\r\n?|\n/)) {
    let line = "", size = 0, start = base;
    const flush = () => { lines.push({ text: line, start }); line = ""; size = 0; };
    for (const match of para.matchAll(/\S+/gu)) {
      const units = glyphs(match[0]);
      if (size && size + 1 + units.length > width) flush();
      if (size) { line += " "; size++; }
      let offset = base + match.index;
      for (const unit of units) {
        if (size === width) flush();
        if (!size) start = offset;
        line += unit;
        size++;
        offset += unit.length;
      }
    }
    flush();
    base += para.length + 1;
  }
  return lines;
}

export const wrapText = (text, cols) => lineRecords(text, cols).map((line) => line.text);

export function paginate(lines, perPage = LINES_PER_PAGE) {
  const size = Math.max(1, Math.floor(perPage) || 1);
  const pages = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages.length ? pages : [[]];
}

export const isQuestionPrompt = (text) => /\?|\(\s*(?:y\s*\/\s*n|yes\s*\/\s*no)\s*\)|\[\s*y\s*\/\s*n\s*\]/i.test(String(text ?? ""));

function shellRunning(p) {
  return p?.status === "working" || (!!p?.shellRun && !p.shellRun.finished);
}

export function emoteFor(p, hidden = true) {
  if (!p) return null;
  if (p.kind === "shell") {
    if (shellRunning(p)) return "dots";
    if (p.shellOutcome?.kind === "failure") return "exclamation";
    if (p.shellOutcome?.kind === "success") return "check";
    return null;
  }
  // An acknowledged prompt stays readable, but does not restore the blocked status alert.
  if (p.status === "blocked") return hidden && isQuestionPrompt(p.speech) ? "question" : "exclamation";
  if (p.status === "done") return "heart";
  if (p.status === "idle") return "zzz";
  return hidden && p.status === "working" && p.speech?.trim() ? "dots" : null;
}

export function hasSomethingToSay(p) {
  return !!p && (p.kind === "shell" || p.rawStatus === "blocked" || p.status === "blocked" || !!p.speech?.trim());
}

export function dialogueTextFor(p) {
  if (!p) return "";
  const ready = `${p.progName || (p.kind === "shell" ? "Shell" : "Agent")} is ready.`;
  if (p.kind !== "shell") {
    return p.speech?.trim() || (p.rawStatus === "blocked" || p.status === "blocked" ? "Waiting for your command…" : ready);
  }
  const sr = p.shellRun;
  let status = "";
  if (sr?.finished) status = sr.exitCode === 0 ? "✓ exit 0" : sr.exitCode != null ? `✕ exit ${sr.exitCode}` : "Done";
  else if (shellRunning(p)) status = "Running command…";
  else if (p.shellOutcome) status = "Done";
  return [sr?.cmd && `$ ${sr.cmd}`, status, sr?.output?.trim()].filter(Boolean).join("\n") || ready;
}

function layout(text, cols) {
  const records = paginate(lineRecords(text, cols));
  return {
    pages: records.map((page) => page.map((line) => line.text)),
    starts: records.map((page) => page[0].start),
  };
}

export function makeDialogue({ text, choices = [], cols, ...state }) {
  return { ...state, text: String(text ?? ""), choices, cols, ...layout(text, cols), page: 0, cursor: 0, anchor: 0 };
}

export function advanceDialogue(dialogue) {
  if (dialogue.page >= dialogue.pages.length - 1) return dialogue;
  const page = dialogue.page + 1;
  return { ...dialogue, page, anchor: dialogue.starts[page] };
}

export function reflowDialogue(dialogue, cols) {
  if (dialogue.cols === cols) return dialogue;
  const next = layout(dialogue.text, cols);
  // Keep the text being read in view, even across a narrow -> wide -> narrow resize.
  let page = 0;
  while (page + 1 < next.starts.length && next.starts[page + 1] <= dialogue.anchor) page++;
  return { ...dialogue, ...next, cols, page };
}

export const normKey = (key) => String(key ?? "").toLowerCase();

export function dialogueKey(e) {
  const mods = e?.modifiers;
  if (mods?.control || mods?.platform || mods?.alt) return null;
  const k = normKey(e?.key);
  if (k === "up" || k === "down") return k;
  if (e?.is_held) return null;
  if (k === "enter" || k === "space" || k === "a") return "confirm";
  if (k === "escape" || k === "b") return "cancel";
  return null;
}

export function resolveTalkIntent(intent, { now, spaceId, mapKey, split, frame, actorPresent, focusedAddress, targetAddress, facing }) {
  if (!intent || split || frame || !actorPresent || spaceId !== intent.spaceId || mapKey !== intent.mapKey
    || now - intent.at >= TALK_INTENT_MS) return "clear";
  if (focusedAddress !== intent.address && (intent.selected || focusedAddress !== intent.fromAddress)) return "clear";
  return focusedAddress === intent.address && targetAddress === intent.address && facing ? "open" : "wait";
}

export function shouldAutoClose(dialogue, { now, spaceId, mapKey, split, frame, actorPresent, focusedAddress }) {
  return !!dialogue && (frame || (split && !dialogue.allowInSplit)
    || (dialogue.spaceId !== undefined && dialogue.spaceId !== spaceId)
    || (dialogue.mapKey !== undefined && dialogue.mapKey !== mapKey)
    || (dialogue.focusAddress !== undefined && dialogue.focusAddress !== focusedAddress)
    || (dialogue.target && !actorPresent)
    || (dialogue.expiresAt != null && now >= dialogue.expiresAt));
}

export function resumeMessages(msgs, openedAt, closedAt) {
  return msgs.map((m) => {
    const overlap = closedAt - Math.max(openedAt, m.from);
    return !m.demo && m.until > openedAt && overlap > 0
      ? { ...m, from: m.from + overlap, until: m.until + overlap }
      : m;
  });
}

export const queuePush = (queue, entry) => [...queue, entry];
export const queueNext = (queue) => ({ entry: queue[0] ?? null, queue: queue.length ? queue.slice(1) : queue });
