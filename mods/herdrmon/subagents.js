// Live hook/plugin subagent store (backed by ~/.config/herdr-app/herdrmon-subagents/)
// plus shared interaction helpers for both hc run sub-agents and in-process subagents
// across Cursor, Claude Code, Codex, OpenCode, and custom agent hooks.

import { appHome, checking, exec, openOverlay, panes, readTextFile, run, terminals, watchFolder, window, hc } from "herdr";
import { blockShown, setPaneMode } from "./kit.js";
import { parseTalkRecord, resolveTalkRecords, TALK_TTL_MS } from "./interactions.js";
import { isHookSubagent, parseSubagentTranscript, SUBAGENT_DONE_TTL_MS, subagentSourceLabel } from "./subagents-model.js";

const RECONCILE_SILENT_MS = 20000;
const TICK_MS = 2000;
const windows = () => window()?.platform === "windows";
const hookFiles = (action, ...paths) => exec("node", [`${appHome()}/mods/herdrmon/hook-files.cjs`, action, ...paths]);

export class SubagentsStore {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.byParent = new Map(); // parentTerminal -> Map<subagentId, record>
    this.allByKey = new Map(); // `${parentTerminal}:${id}` -> record (keeps recent records for open inspectors)
    this.dismissed = new Set(); // `${parentTerminal}:${id}:${startedAt}`
    this.tokens = new Set(); // active subscriber tokens (never retain init cx)
    this.ver = 0;
    this.lastDigest = "";
    this.watches = new Map();
    this.watchGen = 0;
    this.watchOwner = null;
    this.scanning = false;
    this.scanQueued = false;
    this.lastTickAt = 0;
    this.lastPollAt = 0;
    this.dirReady = null;
    this.talkRecords = new Map();
    this.talkExpiry = null;
  }

  dir() {
    return `${appHome()}/herdrmon-subagents`;
  }

  talkDir() { return `${appHome()}/herdrmon-talk`; }

  subscribe(cx) {
    if (!cx || checking()) return () => {};
    const token = { ver: this.ver };
    this.tokens.add(token);
    if (!this.watchOwner) this.startWatch(cx, token);
    const step = (liveCx) => {
      if (!this.tokens.has(token) || checking()) return;
      token.notify = () => liveCx.notify();
      token.resume = () => this.tick(liveCx, token);
      this.tick(liveCx, token);
      this.publish();
    };
    if (cx.timer?.after) {
      token.initial = cx.timer.after(1, (liveCx) => {
        if (!this.tokens.has(token) || checking()) return;
        this.scheduleScan(liveCx, token);
        step(liveCx);
      });
    } else {
      this.scheduleScan(cx, token);
    }
    token.poll = cx.timer?.every?.(350, step);
    return () => {
      if (!this.tokens.delete(token)) return;
      token.initial?.cancel?.();
      token.poll?.cancel?.();
      const ownerClosed = this.watchOwner === token || this.tokens.size === 0;
      const expiryOwnerClosed = this.talkExpiry?.owner === token;
      if (ownerClosed) this.stopWatch();
      if (ownerClosed || expiryOwnerClosed) {
        this.clearTalkExpiry();
        this.tokens.values().next().value?.resume?.();
      }
    };
  }

  publish() {
    for (const token of this.tokens) if (token.notify && token.ver !== this.ver) {
      try { token.notify(); token.ver = this.ver; } catch { /* closing subscriber */ }
    }
  }

  tick(liveCx, token) {
    if (this.tokens.size === 0 || checking()) return;
    const now = this.now();
    this.syncTalkExpiry(liveCx, token, now);
    // Restart folder watch if it exited after an error, and periodically rescan as a fallback.
    if (!this.watchOwner || (this.watchOwner === token && this.watches.size < 2 && now - this.lastPollAt >= TICK_MS)) {
      this.lastPollAt = now;
      this.startWatch(liveCx, token);
      this.scheduleScan(liveCx, token);
    } else if (now - this.lastPollAt >= 4000) {
      this.lastPollAt = now;
      this.scheduleScan(liveCx, token);
    }

    if (now - this.lastTickAt < TICK_MS) return;
    this.lastTickAt = now;

    let hasActive = false;
    let hasExpired = false;
    for (const map of this.byParent.values()) {
      for (const rec of map.values()) {
        if (rec.status === "working") hasActive = true;
        else if (rec.finishedAt && now - rec.finishedAt > SUBAGENT_DONE_TTL_MS) hasExpired = true;
      }
    }
    if (hasActive) this.reconcileTranscripts();
    if (hasActive || hasExpired) this.ver++;
  }

  async ensureDir() {
    const pending = this.dirReady ??= (windows() ? hookFiles("mkdir", this.dir(), this.talkDir())
      : exec("mkdir", ["-p", this.dir(), this.talkDir()]))
      .then((r) => r?.code === 0, () => false);
    const ready = await pending;
    if (!ready && this.dirReady === pending) this.dirReady = null;
    return ready;
  }

  startWatch(cx, token) {
    if (checking() || !cx?.spawn || (this.watchOwner && this.watchOwner !== token)) return;
    this.watchOwner = token;
    const gen = this.watchGen;
    for (const dir of [this.dir(), this.talkDir()]) {
      if (this.watches.has(dir)) continue;
      const watch = { handle: null };
      this.watches.set(dir, watch);
      cx.spawn(async (liveCx) => {
        const active = () => this.watchGen === gen && this.tokens.has(token) && !checking();
        try {
          if (!await this.ensureDir() || !active()) return;
          while (active()) {
            watch.handle = watchFolder(dir);
            const changed = await watch.handle;
            watch.handle = null;
            if (!active() || !changed?.length) break;
            this.scheduleScan(liveCx, token);
          }
        } catch { /* retry via tick */ }
        finally {
          if (this.watches.get(dir) === watch) this.watches.delete(dir);
        }
      });
    }
  }

  stopWatch() {
    this.clearTalkExpiry();
    this.watchOwner = null;
    this.watchGen++;
    for (const watch of this.watches.values()) {
      try { watch.handle?.cancel?.(); } catch { /* ignore */ }
    }
    this.watches.clear();
  }

  scheduleScan(cx, token) {
    if (checking() || !this.tokens.size) return;
    if (this.scanning) {
      this.scanQueued = true;
      return;
    }
    this.scan(cx, token);
  }

  talk(now = this.now(), terms, paneList) {
    if (checking() || !this.talkRecords.size) return [];
    return resolveTalkRecords([...this.talkRecords.values()], terms ?? terminals(), paneList ?? panes(), now);
  }

  clearTalkExpiry() {
    this.talkExpiry?.timer?.cancel?.();
    this.talkExpiry = null;
  }

  syncTalkExpiry(cx, token, now) {
    if (checking() || !this.tokens.has(token)) return;
    let at = Infinity, expired = false;
    for (const [file, rec] of this.talkRecords) {
      const due = rec.at + TALK_TTL_MS;
      if (due <= now) { this.talkRecords.delete(file); expired = true; }
      else at = Math.min(at, due);
    }
    if (expired) { this.ver++; this.publish(); }
    if (this.talkExpiry?.at === at || (!this.talkExpiry && !Number.isFinite(at))) return;
    this.clearTalkExpiry();
    if (!Number.isFinite(at) || !cx?.timer?.after) return;
    const expiry = { at, owner: token };
    this.talkExpiry = expiry;
    expiry.timer = cx.timer.after(Math.max(1, at - now), (liveCx) => {
      if (this.talkExpiry !== expiry) return;
      this.talkExpiry = null;
      this.syncTalkExpiry(liveCx, token, this.now());
    });
  }

  async jsonFiles(dir) {
    if (windows()) {
      const res = await hookFiles("list", dir);
      return res?.code === 0 ? JSON.parse(res.stdout) : null;
    }
    const res = await exec("find", [dir, "-maxdepth", "2", "-type", "f", "-name", "*.json"]);
    return res?.code === 0 ? String(res.stdout ?? "").split(/\r?\n/).filter(Boolean) : null;
  }

  async scanTalk() {
    const files = await this.jsonFiles(this.talkDir());
    if (!files) return;
    const rows = await Promise.all(files.map(async (file) =>
      [file, await readTextFile(file).catch(() => null)]));
    if (!this.tokens.size) return;
    const now = this.now(), next = new Map();
    for (const [file, text] of rows) {
      let raw;
      try { raw = JSON.parse(text); } catch { continue; }
      const rec = parseTalkRecord(raw, now);
      if (rec) next.set(file, rec);
    }
    const same = next.size === this.talkRecords.size && [...next].every(([file, rec]) => {
      const old = this.talkRecords.get(file);
      return old && old.from === rec.from && old.to === rec.to && old.at === rec.at;
    });
    this.talkRecords = next;
    if (!same) this.ver++;
  }

  digestOf(map) {
    const rows = [];
    for (const [parent, pMap] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      for (const [id, rec] of [...pMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        rows.push(`${parent}:${id}:${rec.status}:${rec.background === true}:${rec.updatedAt ?? 0}:${rec.finishedAt ?? 0}:${rec.childConversationId ?? ""}:${rec.transcriptPath ?? ""}:${rec.task ?? ""}:${rec.model ?? ""}`);
      }
    }
    return rows.join("|");
  }

  async scan(cx, token) {
    if (this.scanning || checking()) return;
    this.scanning = true;
    try {
      const ok = await this.ensureDir();
      if (ok) await Promise.all([this.scanTalk().then(() => {
        this.syncTalkExpiry(cx, token, this.now());
        this.publish();
      }), this.scanSubs()]);
    } catch { /* periodic scans recover from transient filesystem failures */ }
    finally {
      this.scanning = false;
      this.syncTalkExpiry(cx, token, this.now());
      this.publish();
      if (this.scanQueued) {
        this.scanQueued = false;
        this.scheduleScan(cx, token);
      }
    }
  }

  async scanSubs() {
    const files = await this.jsonFiles(this.dir());
    if (!files || !this.tokens.size) return;
    const liveTerms = new Set(
      terminals()
        .filter((t) => t?.state === "live")
        .map((t) => String(t.address)),
    );

    const nextByParent = new Map();
    await Promise.all(files.map(async (file) => {
      const text = await readTextFile(file).catch(() => null);
      if (!text) return;
      let rec;
      try { rec = JSON.parse(text); } catch { return; }
      if (!rec || !rec.id || !rec.parentTerminal) return;
      const parent = String(rec.parentTerminal);
      if (liveTerms.size > 0 && !liveTerms.has(parent)) return;
      const dKey = `${parent}:${rec.id}:${rec.startedAt ?? ""}`;
      if (this.dismissed.has(dKey)) return;

      const key = `${parent}:${rec.id}`;
      this.allByKey.set(key, rec);
      let pMap = nextByParent.get(parent);
      if (!pMap) {
        pMap = new Map();
        nextByParent.set(parent, pMap);
      }
      pMap.set(String(rec.id), rec);
    }));

    this.byParent = nextByParent;
    const digest = this.digestOf(nextByParent);
    if (digest !== this.lastDigest) {
      this.lastDigest = digest;
      this.ver++;
    }
  }

  async reconcileTranscripts() {
    const now = this.now();
    const candidates = [];
    for (const map of this.byParent.values()) {
      for (const rec of map.values()) {
        if (rec.status !== "working" || !rec.transcriptPath) continue;
        if (now - (rec.updatedAt || rec.startedAt || 0) < RECONCILE_SILENT_MS) continue;
        candidates.push(rec);
      }
    }
    if (!candidates.length) return;
    let changed = false;
    await Promise.all(candidates.map(async (rec) => {
      const text = await readTextFile(rec.transcriptPath).catch(() => null);
      if (!text) return;
      const parsed = parseSubagentTranscript(text, { maxEntries: 4 });
      if (parsed.ended) {
        rec.status = parsed.endStatus === "error" ? "error" : "done";
        rec.finishedAt = now;
        rec.updatedAt = now;
        changed = true;
      }
    }));
    if (changed) {
      this.lastDigest = this.digestOf(this.byParent);
      this.ver++;
    }
  }

  forTerminal(parentAddr) {
    if (!parentAddr || checking()) return [];
    const map = this.byParent.get(String(parentAddr));
    return map ? [...map.values()] : [];
  }

  find(parentAddr, subId) {
    if (!parentAddr || !subId) return null;
    const key = `${parentAddr}:${subId}`;
    return this.byParent.get(String(parentAddr))?.get(String(subId)) ?? this.allByKey.get(key) ?? null;
  }

  async dismiss(parentAddr, subId) {
    if (!parentAddr || !subId) return;
    const rec = this.find(parentAddr, subId);
    if (rec) this.dismissed.add(`${parentAddr}:${subId}:${rec.startedAt ?? ""}`);
    this.byParent.get(String(parentAddr))?.delete(String(subId));
    this.lastDigest = this.digestOf(this.byParent);
    this.ver++;
    const file = `${this.dir()}/${parentAddr}/${subId}.json`;
    try { await (windows() ? hookFiles("remove", file) : exec("rm", ["-f", file])); } catch { /* ignore */ }
  }
}

export const subagentsStore = new SubagentsStore();

export function shortSubId(sub) {
  const conv = String(sub?.childConversationId || "");
  if (isHookSubagent(sub) && conv) return conv.length > 8 ? conv.slice(0, 6) : conv;
  const id = String(sub?.subagentId || sub?.address || "").replace(/^\d+_tool_|^tool_/, "");
  return isHookSubagent(sub) && id.length > 8 ? id.slice(0, 6) : id;
}

export function openSubagentInspector(sub, { edition = "emerald", anchor = null } = {}) {
  if (!sub) return;
  const at = anchor
    ? { x: Math.max(12, Math.round(anchor.x)), y: Math.max(12, Math.round(anchor.y + anchor.height + 6)) }
    : undefined;
  openOverlay({
    mod: "herdrmon",
    kind: "window",
    key: `subagent:${sub.parent}:${sub.subagentId}`,
    width: 520,
    height: 420,
    ...(at ? { at } : {}),
    props: {
      role: "subagent",
      edition,
      kind: sub.kind,
      agent: sub.agent || "",
      parentProgramName: sub.parentProgramName || "",
      parent: sub.parent,
      subagentId: sub.subagentId,
      address: sub.address,
      rollKey: sub.rollKey ?? null,
      spaceKey: sub.spaceKey ?? null,
      name: sub.name,
      title: sub.title,
      status: sub.status,
      species: sub.species,
      model: sub.model || "",
      task: sub.task || "",
      transcriptPath: sub.transcriptPath || null,
      startedAt: sub.startedAt ?? null,
    },
  });
}

export function openSubagentPane(sub, { edition = "emerald", place = "right" } = {}) {
  if (!sub) return;
  if (!checking() && !blockShown("middle")) setPaneMode("split");
  if (sub.kind === "terminal") {
    const existingPane = sub.pane || panes().find((pn) => pn.terminal === sub.address)?.pane;
    if (existingPane) {
      run("pane.focus", { pane: existingPane });
    } else {
      run("terminal.keep", { terminal: sub.address, place });
    }
    return;
  }
  const parentPane = panes().find((pn) => pn.terminal === sub.parent)?.pane ?? null;
  run("pane.split", {
    direction: place === "down" ? "down" : "right",
    ...(parentPane ? { pane: parentPane } : {}),
    mod: "herdrmon",
    props: {
      role: "subagent",
      edition,
      kind: "hook",
      agent: sub.agent || "",
      parentProgramName: sub.parentProgramName || "",
      parent: sub.parent,
      subagentId: sub.subagentId,
      address: sub.address,
      rollKey: sub.rollKey ?? null,
      spaceKey: sub.spaceKey ?? null,
      name: sub.name,
      title: sub.title,
      status: sub.status,
      species: sub.species,
      model: sub.model || "",
      task: sub.task || "",
      transcriptPath: sub.transcriptPath || null,
      startedAt: sub.startedAt ?? null,
      inPane: true,
    },
  });
}

export function dialogWithSubagent(sub, { edition = "emerald", anchor = null, demo = false } = {}) {
  if (!sub) return;
  const isHook = isHookSubagent(sub);
  const targetAddr = isHook ? sub.parent : sub.address;
  const shortId = shortSubId(sub);
  const sourceLabel = subagentSourceLabel(sub);
  const parentLabel = sub.parentProgramName ? `${sub.parentProgramName} parent` : "Parent agent";
  const title = isHook
    ? `Parent (${sub.parent}) ← ${sub.name} (${shortId})`
    : `${sub.name || sub.address}`;
  const at = anchor
    ? { x: Math.max(12, Math.round(anchor.x)), y: Math.max(12, Math.round(anchor.y + anchor.height + 6)) }
    : undefined;
  openOverlay({
    mod: "herdrmon",
    kind: "popup",
    width: 420,
    height: isHook ? 236 : 186,
    ...(at ? { at } : {}),
    props: {
      role: "reply",
      demo,
      edition,
      address: targetAddr,
      kind: "agent",
      status: sub.status,
      title,
      species: sub.species,
      level: 5,
      progName: isHook ? parentLabel : (sub.program?.name || "Sub-agent"),
      lastSaid: sub.task || "",
      subagentNote: isHook
        ? `${sourceLabel} (${shortId}) shares the parent terminal. Message sends to ${sub.parent}.`
        : "",
    },
  });
}

export async function stopSubagent(sub, { kill = false } = {}) {
  if (!sub) return false;
  const isHook = isHookSubagent(sub);
  const target = isHook ? sub.parent : sub.address;
  const cmd = isHook ? "interrupt" : (kill ? "kill" : "interrupt");
  try {
    const r = await hc([cmd, target]);
    return r?.code === 0;
  } catch {
    return false;
  }
}
