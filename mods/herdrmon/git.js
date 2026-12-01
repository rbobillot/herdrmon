// Blazing-fast parallel git & optional PR/fetch store shared by every Herdrmon role.
// Phase 1 runs `git rev-parse` across up to 10 spaces in parallel (~20-40ms) so worktrees group
// immediately; Phase 2 runs `git status` in parallel for dirty/ahead/behind; optional network
// (gh PRs + git fetch) stays off by default (`shared("herdrmon.net") === true` enables it).

import { checking, exec, machines, panes, shared, spaces, watchFolder, window } from "herdr";
import * as S from "./spaces.js";

const CACHE_KEY = "herdrmon.git.v1";
const QUIET = ["GIT_TERMINAL_PROMPT=0", "GIT_SSH_COMMAND=ssh -o BatchMode=yes"];
const STATUS_FALLBACK_MS = 60 * 1000;
const FETCH_EVERY_MS = 10 * 60 * 1000;

export const netEnabled = () => shared("herdrmon.net") === true;

async function pool(items, limit, fn) {
  let i = 0;
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]);
    }
  }));
}

class GitStore {
  constructor() {
    this.git = {};        // whereKey -> { top, repo, name, linked, branch, ahead, behind, dirty } | null
    this.prs = {};        // whereKey -> { branch, at, pr }
    this.checkedAt = {};  // whereKey -> ms (Phase 2 status timestamp)
    this.fetchedAt = {};  // repoKey -> ms
    this.watching = new Set();
    this.subs = new Set();
    this.at = {};         // spaceId -> whereKey
    this.busy = {};       // paneId -> boolean
    this.ready = {};      // machine -> boolean
    this.pendingRev = new Set();
    this.pendingStat = new Set();
    this.branchHint = {}; // whereKey -> branch from spaces()
    this.direnv = undefined;
    this.started = false;
    this.loadCache();
  }

  loadCache() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CACHE_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) this.git = parsed;
    } catch { /* ignore corrupt cache */ }
  }

  saveCache() {
    try {
      if (typeof localStorage === "undefined") return;
      const entries = Object.entries(this.git).slice(-150);
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* ignore */ }
  }

  subscribe(cx) {
    if (!cx) return () => {};
    this.subs.add(cx);
    this.ensureStarted();
    this.tick();
    return () => this.subs.delete(cx);
  }

  notify() {
    for (const cx of [...this.subs]) {
      try { cx.notify(); } catch { this.subs.delete(cx); }
    }
  }

  ensureStarted() {
    if (this.started || checking()) return;
    this.started = true;
    // Fast watch tick: detects new spaces, cwd changes, or finished commands immediately.
    const cx = [...this.subs][0];
    if (cx?.timer) cx.timer.every(350, () => this.tick());
  }

  snapshot() { return this.git; }

  prFor(whereKey) { return netEnabled() ? this.prs[whereKey]?.pr ?? null : null; }

  gitFor(space, paneList) {
    return this.git[S.whereOf(space, paneList)] ?? null;
  }

  tick() {
    if (checking()) return;
    const now = Date.now(), sp = spaces(), ps = panes();
    const at = {}, keys = new Set();
    for (const s of sp) {
      const k = S.whereOf(s, ps);
      at[s.id] = k;
      const [, cwd] = JSON.parse(k);
      if (cwd) {
        keys.add(k);
        if (s.branch) this.branchHint[k] = s.branch;
      }
    }

    const revDue = new Set(), statDue = new Set();
    for (const k of keys) {
      if (!(k in this.git)) revDue.add(k);
      else if (this.git[k] && !(k in this.checkedAt)) statDue.add(k);
    }
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && keys.has(k)) {
        revDue.add(k);
        statDue.add(k);
      }
    }
    this.at = at;

    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        const k = at[spaceOf[p.tab].id];
        if (k) this.sameRepoKeys(k, keys).forEach((x) => statDue.add(x));
      }
    }
    this.busy = busy;

    for (const m of machines()) {
      const r = m.layout === "ready";
      if (r && this.ready[m.name] === false) {
        for (const k of keys) if (JSON.parse(k)[0] === m.name) { revDue.add(k); statDue.add(k); }
      }
      this.ready[m.name] = r;
    }

    if (window()?.visible !== false) {
      for (const k of keys) {
        if (this.git[k] && now - (this.checkedAt[k] ?? 0) > STATUS_FALLBACK_MS) statDue.add(k);
      }
    }

    if (revDue.size || statDue.size) this.schedule(revDue, statDue);
    else if (netEnabled()) this.scheduleNet();
  }

  sameRepoKeys(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  schedule(revKeys, statKeys) {
    for (const k of revKeys) this.pendingRev.add(k);
    for (const k of statKeys) this.pendingStat.add(k);
    if (this.running) return;
    const cx = [...this.subs][0];
    if (!cx?.spawn) return;
    this.running = true;
    cx.spawn(async () => {
      try {
        while (this.pendingRev.size || this.pendingStat.size) {
          // Phase 1: ultra-fast parallel rev-parse -> groups worktrees right away.
          while (this.pendingRev.size) {
            const batch = [...this.pendingRev];
            this.pendingRev.clear();
            let changed = false;
            await pool(batch, 10, async (k) => {
              if (await this.probeRev(k)) changed = true;
              if (this.git[k]) this.pendingStat.add(k);
            });
            if (changed) { this.saveCache(); this.notify(); }
          }
          // Phase 2: parallel status for dirty / ahead / behind.
          while (this.pendingStat.size) {
            const batch = [...this.pendingStat];
            this.pendingStat.clear();
            let changed = false;
            await pool(batch, 6, async (k) => {
              if (await this.probeStatus(k)) changed = true;
            });
            if (changed) { this.saveCache(); this.notify(); }
          }
        }
        this.pruneWatches();
        if (netEnabled()) await this.runNet();
      } finally {
        this.running = false;
      }
    });
  }

  scheduleNet() {
    if (this.running || this.netRunning) return;
    const now = Date.now();
    const needsPr = Object.entries(this.git).some(([k, g]) => {
      const [on] = JSON.parse(k);
      if (!g || on || S.isTrunk(g.branch)) return false;
      const seen = this.prs[k];
      return !seen || seen.branch !== g.branch || now - seen.at >= S.prTtl(seen.pr);
    });
    const needsFetch = Object.values(this.git).some((g) => g && !JSON.parse(g.repo)[0] && now - (this.fetchedAt[g.repo] ?? 0) >= FETCH_EVERY_MS);
    if (!needsPr && !needsFetch) return;
    const cx = [...this.subs][0];
    if (!cx?.spawn) return;
    this.netRunning = true;
    cx.spawn(async () => {
      try { await this.runNet(); } finally { this.netRunning = false; }
    });
  }

  async probeRev(key) {
    const [on, cwd] = JSON.parse(key);
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"], { cwd, on, timeout: 4000 });
      if (r.code !== 0) {
        const had = this.git[key] !== null;
        if (/not a git repository/i.test(r.stderr)) this.git[key] = null;
        return had && this.git[key] === null;
      }
      const parsed = S.parseRevParse(r.stdout, this.branchHint[key]);
      if (!parsed) return false;
      const repo = JSON.stringify([on, parsed.common]);
      const prev = this.git[key];
      const next = {
        name: parsed.name,
        top: parsed.top,
        repo,
        linked: parsed.linked,
        branch: prev?.branch ?? parsed.branch ?? null,
        ahead: prev?.ahead ?? 0,
        behind: prev?.behind ?? 0,
        dirty: prev?.dirty ?? 0,
      };
      const same = prev && prev.repo === next.repo && prev.top === next.top && prev.linked === next.linked && prev.branch === next.branch;
      this.git[key] = next;
      if (!on) this.watch(parsed.common);
      return !same;
    } catch {
      return false;
    }
  }

  async probeStatus(key) {
    const [on, cwd] = JSON.parse(key);
    const cur = this.git[key];
    if (!cur) return false;
    this.checkedAt[key] = Date.now();
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on, timeout: 6000 });
      if (r.code !== 0) return false;
      const st = S.parseStatus(r.stdout);
      const branch = st.branch || cur.branch;
      const same = cur.branch === branch && cur.ahead === st.ahead && cur.behind === st.behind && cur.dirty === st.dirty;
      if (!same) this.git[key] = { ...cur, branch, ahead: st.ahead, behind: st.behind, dirty: st.dirty };
      return !same;
    } catch {
      return false;
    }
  }

  watch(commonDir) {
    if (this.watching.has(commonDir)) return;
    const cx = [...this.subs][0];
    if (!cx?.spawn) return;
    this.watching.add(commonDir);
    cx.spawn(async () => {
      try {
        while (this.watching.has(commonDir)) {
          await watchFolder(commonDir);
          if (!this.watching.has(commonDir)) break;
          const mine = JSON.stringify([null, commonDir]);
          const hits = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (hits.length) this.schedule(new Set(), new Set(hits));
        }
      } catch {
        this.watching.delete(commonDir);
      }
    });
  }

  pruneWatches() {
    const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, d]) => d));
    for (const d of this.watching) if (!used.has(d)) this.watching.delete(d);
  }

  async runNet() {
    if (!netEnabled()) return;
    const now = Date.now();
    // 1. PRs via gh (parallel pool of 4, local repos with non-trunk branches).
    const prKeys = Object.entries(this.git).filter(([k, g]) => {
      const [on] = JSON.parse(k);
      if (!g || on || S.isTrunk(g.branch)) return false;
      const seen = this.prs[k];
      return !seen || seen.branch !== g.branch || now - seen.at >= S.prTtl(seen.pr);
    });
    if (prKeys.length) {
      if (this.direnv === undefined) {
        this.direnv = (await exec("/bin/sh", ["-c", "command -v direnv"]).catch(() => null))?.code === 0;
      }
      let changed = false;
      await pool(prKeys, 4, async ([k, g]) => {
        const [, cwd] = JSON.parse(k);
        const seen = this.prs[k];
        this.prs[k] = { branch: g.branch, at: Date.now(), pr: seen?.branch === g.branch ? seen.pr : null };
        const view = ["pr", "view", "--json", S.PR_FIELDS];
        let r = this.direnv ? await exec("direnv", ["exec", cwd, "gh", ...view], { cwd, timeout: 10000 }).catch(() => null) : null;
        if (!r || (r.code !== 0 && !S.noPr(r.stderr))) r = await exec("gh", view, { cwd, timeout: 10000 }).catch(() => null);
        const pr = r && r.code === 0 ? S.parsePr(r.stdout) : null;
        if (JSON.stringify(this.prs[k].pr) !== JSON.stringify(pr)) changed = true;
        this.prs[k].pr = pr;
      });
      if (changed) this.notify();
    }

    // 2. Periodic git fetch (quiet, non-interactive, while window active and repo not busy).
    if (window()?.active) {
      const ps = panes();
      const busy = new Set(spaces().filter((s) => s.status === "working").map((s) => this.git[S.whereOf(s, ps)]?.repo).filter(Boolean));
      const seen = new Set();
      const toFetch = [];
      for (const g of Object.values(this.git)) {
        if (!g || seen.has(g.repo)) continue;
        seen.add(g.repo);
        if (JSON.parse(g.repo)[0] || busy.has(g.repo) || now - (this.fetchedAt[g.repo] ?? 0) < FETCH_EVERY_MS) continue;
        this.fetchedAt[g.repo] = now;
        toFetch.push(g);
      }
      if (toFetch.length) {
        await pool(toFetch, 3, async (g) => {
          await exec("env", [...QUIET, "git", "fetch", "--quiet"], { cwd: g.top, timeout: 45000 }).catch(() => null);
        });
      }
    }
  }
}

export const gitStore = new GitStore();
