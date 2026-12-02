// Blazing-fast parallel git & PR/fetch store shared by every Herdrmon role.
// Phase 1 runs `git rev-parse` across up to 10 spaces in parallel (~20-40ms) so worktrees group
// immediately; Phase 2 runs `git status` in parallel for dirty/ahead/behind; GitHub PR badges
// and periodic `git fetch` require explicit opt-in (`shared("herdrmon.net") === true`).

import { checking, exec, machines, panes, shared, spaces, watchFolder, window } from "herdr";
import * as S from "./spaces.js";
import { gitFetchArgs, networkEnabled, retainedCacheKeys } from "./network-policy.js";

const CACHE_KEY = "herdrmon.git.v1";
const STATUS_FALLBACK_MS = 60 * 1000;
const FETCH_EVERY_MS = 10 * 60 * 1000;

export const netEnabled = () => networkEnabled(shared("herdrmon.net"));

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
    this.revRetryAt = {}; // whereKey -> ms (backoff on transient probeRev failure)
    this.watching = new Map(); // commonDir -> owner cx
    this.subs = new Set();
    this.at = {};         // spaceId -> whereKey
    this.busy = {};       // paneId -> boolean
    this.ready = {};      // machine -> boolean
    this.pendingRev = new Set();
    this.pendingStat = new Set();
    this.branchHint = {}; // whereKey -> branch from spaces()
    this.started = false;
    this.running = false;
    this.netRunning = false;
    this.timerCx = null;
    this.runCx = null;
    this.netCx = null;
    this.scanGen = 0;
    this.netGen = 0;
    this.notifyPending = false;
    this.cacheLoaded = false;
    this.loadCache();
  }

  loadCache() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CACHE_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (!(k in this.git)) this.git[k] = v;
        }
        this.cacheLoaded = true;
      }
    } catch { /* ignore corrupt cache */ }
  }

  saveCache() {
    try {
      if (typeof localStorage === "undefined") return;
      const live = new Set(Object.values(this.at));
      const entries = Object.entries(this.git);
      const keep = retainedCacheKeys(entries.map(([key]) => key), live);
      const kept = entries.filter(([key]) => keep.has(key));
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(kept)));
    } catch { /* ignore */ }
  }

  pruneCache(liveKeys) {
    const keep = retainedCacheKeys(Object.keys(this.git), liveKeys);
    const keepMetadata = new Set([...keep, ...liveKeys]);
    let removed = false;
    for (const key of Object.keys(this.git)) {
      if (!keep.has(key)) {
        delete this.git[key];
        removed = true;
      }
    }
    for (const record of [this.prs, this.checkedAt, this.revRetryAt, this.branchHint]) {
      for (const key of Object.keys(record)) {
        if (!keepMetadata.has(key)) {
          delete record[key];
          removed = true;
        }
      }
    }
    for (const key of this.pendingRev) if (!keepMetadata.has(key)) removed = this.pendingRev.delete(key) || removed;
    for (const key of this.pendingStat) if (!keepMetadata.has(key)) removed = this.pendingStat.delete(key) || removed;

    const repos = new Set([...keep].map((key) => this.git[key]?.repo).filter(Boolean));
    for (const repo of Object.keys(this.fetchedAt)) {
      if (!repos.has(repo)) {
        delete this.fetchedAt[repo];
        removed = true;
      }
    }
    return removed;
  }

  subscribe(cx) {
    if (!cx) return () => {};
    if (!this.cacheLoaded) this.loadCache();
    this.subs.add(cx);
    this.ensureStarted();
    this.tick();
    return () => {
      this.subs.delete(cx);
      for (const [dir, owner] of this.watching) {
        if (owner === cx) this.watching.delete(dir);
      }
      if (this.timerCx === cx) {
        this.timerCx = null;
        this.started = false;
      }
      if (this.runCx === cx) {
        this.runCx = null;
        this.running = false;
        this.scanGen++;
      }
      if (this.netCx === cx) {
        this.netCx = null;
        this.netRunning = false;
        this.netGen++;
      }
      if (this.subs.size > 0) {
        if (!this.started) this.ensureStarted();
        if (!this.running && (this.pendingRev.size || this.pendingStat.size)) {
          this.schedule(new Set(), new Set());
        }
        for (const g of Object.values(this.git)) {
          if (!g) continue;
          const [on, common] = JSON.parse(g.repo);
          if (!on) this.watch(common);
        }
      }
    };
  }

  notify() {
    for (const cx of [...this.subs]) {
      try { cx.notify(); } catch { this.subs.delete(cx); }
    }
  }

  ensureStarted() {
    if (checking()) return;
    if (this.started && this.timerCx && this.subs.has(this.timerCx)) return;
    const cx = [...this.subs][0];
    if (!cx?.timer) return;
    this.started = true;
    this.timerCx = cx;
    // Fast watch tick: detects new spaces, cwd changes, or finished commands immediately.
    cx.timer.every(350, () => {
      if (this.timerCx !== cx || !this.subs.has(cx)) return;
      this.tick();
    });
  }

  snapshot() {
    if (!this.cacheLoaded && !checking()) this.loadCache();
    return this.git;
  }

  prFor(whereKey) { return netEnabled() ? this.prs[whereKey]?.pr ?? null : null; }

  gitFor(space, paneList) {
    return this.git[S.whereOf(space, paneList)] ?? null;
  }

  tick() {
    if (checking()) return;
    if (this.running && (!this.runCx || !this.subs.has(this.runCx))) {
      this.running = false;
      this.runCx = null;
    }
    if (this.netRunning && (!this.netCx || !this.subs.has(this.netCx))) {
      this.netRunning = false;
      this.netCx = null;
    }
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
      if (!(k in this.git)) {
        if ((this.revRetryAt[k] ?? 0) <= now) revDue.add(k);
      } else if (this.git[k] && !(k in this.checkedAt)) {
        statDue.add(k);
      }
    }
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && keys.has(k)) {
        delete this.revRetryAt[k];
        revDue.add(k);
        statDue.add(k);
      }
    }
    this.at = at;
    if (this.pruneCache(keys)) {
      this.saveCache();
      this.pruneWatches();
    }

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
        for (const k of keys) if (JSON.parse(k)[0] === m.name) { delete this.revRetryAt[k]; revDue.add(k); statDue.add(k); }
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
    if (this.running && this.runCx && this.subs.has(this.runCx)) return;
    const cx = [...this.subs][0];
    if (!cx?.spawn) return;
    this.running = true;
    this.runCx = cx;
    const gen = ++this.scanGen;
    cx.spawn(async () => {
      try {
        while (this.scanGen === gen && (this.pendingRev.size || this.pendingStat.size)) {
          // Phase 1: ultra-fast parallel rev-parse (local first, streaming notify) -> groups worktrees right away.
          while (this.scanGen === gen && this.pendingRev.size) {
            this.notifyPending = false;
            const batch = [...this.pendingRev].sort((a, b) => (JSON.parse(a)[0] ? 1 : 0) - (JSON.parse(b)[0] ? 1 : 0));
            this.pendingRev.clear();
            let dirty = false;
            const bump = () => {
              if (!dirty || this.notifyPending) return;
              const host = [...this.subs][0];
              if (!host?.timer?.after) return;
              this.notifyPending = true;
              host.timer.after(50, () => {
                this.notifyPending = false;
                if (this.scanGen === gen && dirty) {
                  dirty = false;
                  this.saveCache();
                  this.notify();
                }
              });
            };
            await pool(batch, 10, async (k) => {
              if (this.scanGen !== gen) return;
              if (await this.probeRev(k)) { dirty = true; bump(); }
              if (this.git[k]) this.pendingStat.add(k);
            });
            if (dirty && this.scanGen === gen) {
              dirty = false;
              this.saveCache();
              this.notify();
            }
          }
          // Phase 2: parallel status for dirty / ahead / behind.
          while (this.scanGen === gen && this.pendingStat.size) {
            const batch = [...this.pendingStat].sort((a, b) => (JSON.parse(a)[0] ? 1 : 0) - (JSON.parse(b)[0] ? 1 : 0));
            this.pendingStat.clear();
            let changed = false;
            await pool(batch, 6, async (k) => {
              if (this.scanGen !== gen) return;
              if (await this.probeStatus(k)) changed = true;
            });
            if (changed && this.scanGen === gen) { this.saveCache(); this.notify(); }
          }
        }
        if (this.scanGen === gen) {
          this.pruneWatches();
          if (netEnabled()) await this.runNet();
        }
      } finally {
        if (this.scanGen === gen) {
          this.notifyPending = false;
          this.running = false;
          this.runCx = null;
        }
      }
    });
  }

  scheduleNet() {
    if (this.running || (this.netRunning && this.netCx && this.subs.has(this.netCx))) return;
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
    this.netCx = cx;
    const gen = ++this.netGen;
    cx.spawn(async () => {
      try { await this.runNet(); } finally {
        if (this.netGen === gen) {
          this.netRunning = false;
          this.netCx = null;
        }
      }
    });
  }

  async probeRev(key) {
    const [on, cwd] = JSON.parse(key);
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"], { cwd, on, timeout: 4000 });
      if (r.code !== 0) {
        const had = this.git[key] !== null;
        if (/not a git repository/i.test(r.stderr)) {
          this.git[key] = null;
          delete this.revRetryAt[key];
          return had && this.git[key] === null;
        }
        this.revRetryAt[key] = Date.now() + 15000;
        return false;
      }
      delete this.revRetryAt[key];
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
      this.revRetryAt[key] = Date.now() + 15000;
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
    this.watching.set(commonDir, cx);
    cx.spawn(async () => {
      try {
        while (this.watching.get(commonDir) === cx && this.subs.has(cx)) {
          await watchFolder(commonDir);
          if (this.watching.get(commonDir) !== cx || !this.subs.has(cx)) break;
          const mine = JSON.stringify([null, commonDir]);
          const hits = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (hits.length) this.schedule(new Set(), new Set(hits));
        }
      } catch {
        if (this.watching.get(commonDir) === cx) this.watching.delete(commonDir);
      }
    });
  }

  pruneWatches() {
    const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, d]) => d));
    for (const d of this.watching.keys()) if (!used.has(d)) this.watching.delete(d);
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
      let changed = false;
      await pool(prKeys, 4, async ([k, g]) => {
        if (!netEnabled()) return;
        const [, cwd] = JSON.parse(k);
        const seen = this.prs[k];
        this.prs[k] = { branch: g.branch, at: Date.now(), pr: seen?.branch === g.branch ? seen.pr : null };
        const view = ["pr", "view", "--json", S.PR_FIELDS];
        const r = await exec("gh", view, { cwd, timeout: 10000 }).catch(() => null);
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
          if (!netEnabled()) return;
          await exec("git", gitFetchArgs(), { cwd: g.top, timeout: 45000 }).catch(() => null);
        });
      }
    }
  }
}

export const gitStore = new GitStore();
