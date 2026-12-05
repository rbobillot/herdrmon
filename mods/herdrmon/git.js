// Blazing-fast parallel git & PR/fetch store shared by every Herdrmon role.
// Phase 1 runs `git rev-parse` across up to 10 spaces in parallel (~20-40ms) so worktrees group
// immediately; Phase 2 runs `git status` in parallel for dirty/ahead/behind; GitHub PR badges
// and periodic `git fetch` require explicit opt-in (`shared("herdrmon.net") === true`).

import { checking, exec, machines, panes, shared, spaces, watchFolder, window } from "herdr";
import * as S from "./spaces.js";
import { gitFetchArgs, networkEnabled, retainedCacheKeys } from "./network-policy.js";

const CACHE_KEY = "herdrmon.git.v2";
const LEGACY_CACHE_KEY = "herdrmon.git.v1";
const CACHE_VERSION = 2;
const STATUS_FALLBACK_MS = 60 * 1000;
const FETCH_EVERY_MS = 10 * 60 * 1000;
const RUNNING_TIMEOUT_MS = 90 * 1000;
const NET_TIMEOUT_MS = 5 * 60 * 1000;

export const netEnabled = () => networkEnabled(shared("herdrmon.net"));

async function pool(items, limit, fn) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]);
    }
  };
  // Start workers from plain JS: Array.from(async mapper) crashed Herdr's QuickJS (js_async_function_free).
  const workers = [];
  for (let k = Math.min(limit, items.length); k > 0; k--) workers.push(worker());
  await Promise.all(workers);
}

class GitStore {
  constructor() {
    this.git = {};        // whereKey -> { top, repo, name, linked, branch, ahead, behind, dirty } | null
    this.aliases = {};    // observed [machine,cwd/folder] key -> canonical [machine,checkout root] key
    this.prs = {};        // [repo,branch] -> { branch, at, pr }
    this.checkedAt = {};  // whereKey -> ms (Phase 2 status timestamp)
    this.fetchedAt = {};  // repoKey -> ms
    this.revRetryAt = {}; // whereKey -> ms (backoff on transient probeRev failure)
    this.statusRetryAt = {}; // whereKey -> ms (backoff on transient status failure)
    this.revCheckedAt = {}; // whereKey -> ms, including confirmed non-repositories
    this.watching = new Map(); // commonDir -> { watch }
    this.tokens = new Set(); // active subscriber tokens (never retain init cx)
    this.at = {};         // spaceId -> whereKey
    this.busy = {};       // paneId -> boolean
    this.ready = {};      // machine -> boolean
    this.pendingRev = new Set();
    this.pendingStat = new Set();
    this.branchHint = {}; // whereKey -> branch from spaces()
    this.running = false;
    this.runningSince = 0;
    this.netRunning = false;
    this.netRunningSince = 0;
    this.scanGen = 0;
    this.netGen = 0;
    this.ver = 0;
    this.lastTickAt = 0;
    this.cacheLoaded = false;
    this.loadCache();
  }

  canonicalKey(key) {
    let current = key;
    for (let i = 0; i < 4 && this.aliases[current] && this.aliases[current] !== current; i++) {
      current = this.aliases[current];
    }
    return current;
  }

  recordFor(key) {
    const canonical = this.canonicalKey(key);
    return this.git[canonical] ?? this.git[key] ?? null;
  }

  hasRecord(key) {
    const canonical = this.canonicalKey(key);
    return canonical in this.git || key in this.git;
  }

  prKeyFor(g) {
    return g?.repo && g?.branch ? JSON.stringify([g.repo, g.branch]) : null;
  }

  loadCache() {
    try {
      const raw = typeof localStorage !== "undefined"
        ? (localStorage.getItem(CACHE_KEY) ?? localStorage.getItem(LEGACY_CACHE_KEY))
        : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const git = parsed.version === CACHE_VERSION && parsed.git && typeof parsed.git === "object"
          ? parsed.git
          : parsed;
        for (const [k, v] of Object.entries(git)) {
          if (k === "version" || k === "git" || k === "aliases" || k === "prs") continue;
          const prev = this.git[k];
          if (!(k in this.git) || Number(v?.checkedAt ?? 0) > Number(prev?.checkedAt ?? 0)) {
            this.git[k] = v;
            if (v?.checkedAt) this.checkedAt[k] = v.checkedAt;
          }
        }
        if (parsed.version === CACHE_VERSION) {
          if (parsed.aliases && typeof parsed.aliases === "object" && !Array.isArray(parsed.aliases)) {
            for (const [alias, canonical] of Object.entries(parsed.aliases)) {
              if (!(alias in this.aliases)) this.aliases[alias] = canonical;
            }
          }
          if (parsed.prs && typeof parsed.prs === "object" && !Array.isArray(parsed.prs)) {
            for (const [k, v] of Object.entries(parsed.prs)) {
              const prev = this.prs[k];
              if (!prev || Number(v?.at ?? 0) > Number(prev?.at ?? 0)) this.prs[k] = v;
            }
          }
        }
        this.cacheLoaded = true;
      }
    } catch { /* ignore corrupt cache */ }
  }

  saveCache() {
    try {
      if (typeof localStorage === "undefined") return;
      const liveAliases = new Set(Object.values(this.at));
      const live = new Set([...liveAliases].map((key) => this.canonicalKey(key)));
      const entries = Object.entries(this.git);
      const keep = retainedCacheKeys(entries.map(([key]) => key), live);
      const kept = entries.filter(([key]) => keep.has(key));
      const aliasKeep = retainedCacheKeys(Object.keys(this.aliases), liveAliases);
      const aliases = Object.fromEntries(Object.entries(this.aliases)
        .filter(([alias, canonical]) => aliasKeep.has(alias) && keep.has(this.canonicalKey(canonical))));
      const prKeys = new Set(kept.map(([, g]) => this.prKeyFor(g)).filter(Boolean));
      const prs = Object.fromEntries(Object.entries(this.prs).filter(([key]) => prKeys.has(key)));
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        version: CACHE_VERSION,
        git: Object.fromEntries(kept),
        aliases,
        prs,
      }));
    } catch { /* ignore */ }
  }

  pruneCache(liveKeys) {
    const liveAliases = new Set(liveKeys);
    const liveCanonical = new Set([...liveAliases].map((key) => this.canonicalKey(key)));
    const keep = retainedCacheKeys(Object.keys(this.git), liveCanonical);
    const aliasKeep = retainedCacheKeys(Object.keys(this.aliases), liveAliases);
    const keepMetadata = new Set([...keep, ...liveAliases]);
    let removed = false;
    for (const key of Object.keys(this.git)) {
      if (!keep.has(key)) {
        delete this.git[key];
        removed = true;
      }
    }
    for (const [alias, canonical] of Object.entries(this.aliases)) {
      if (!aliasKeep.has(alias) || !keep.has(this.canonicalKey(canonical))) {
        delete this.aliases[alias];
        removed = true;
      }
    }
    for (const record of [this.checkedAt, this.revRetryAt, this.statusRetryAt, this.revCheckedAt, this.branchHint]) {
      for (const key of Object.keys(record)) {
        if (!keepMetadata.has(key)) {
          delete record[key];
          removed = true;
        }
      }
    }
    const prKeys = new Set(Object.values(this.git).map((g) => this.prKeyFor(g)).filter(Boolean));
    for (const key of Object.keys(this.prs)) {
      if (!prKeys.has(key)) {
        delete this.prs[key];
        removed = true;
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
    this.loadCache();
    const token = { ver: this.ver, savedVer: this.ver };
    this.tokens.add(token);
    const step = (liveCx) => {
      if (!this.tokens.has(token) || checking()) return;
      this.tick(liveCx);
      if (this.ver !== token.savedVer) {
        token.savedVer = this.ver;
        this.saveCache();
      }
      if (this.ver !== token.ver) {
        token.ver = this.ver;
        liveCx.notify();
      }
    };
    if (cx.timer?.after) cx.timer.after(1, step);
    if (cx.timer?.every) cx.timer.every(350, step);
    return () => {
      this.tokens.delete(token);
      if (this.tokens.size === 0) {
        this.running = false;
        this.netRunning = false;
        this.scanGen++;
        this.netGen++;
        this.cancelAllWatches();
      }
    };
  }

  snapshot() {
    if (!this.cacheLoaded && !checking()) this.loadCache();
    const view = { ...this.git };
    for (const alias of Object.keys(this.aliases)) {
      const canonical = this.canonicalKey(alias);
      if (canonical in this.git) view[alias] = this.git[canonical];
    }
    return view;
  }

  prFor(whereKey) {
    if (!netEnabled()) return null;
    const key = this.prKeyFor(this.recordFor(whereKey));
    return key ? this.prs[key]?.pr ?? null : null;
  }

  gitFor(space, paneList) {
    return this.recordFor(S.whereOf(space, paneList));
  }

  tick(cx) {
    if (checking()) return;
    const now = Date.now();
    if (this.lastTickAt && now - this.lastTickAt < 180) return;
    this.lastTickAt = now;
    if (this.running && now - this.runningSince > RUNNING_TIMEOUT_MS) {
      this.running = false;
      this.scanGen++;
    }
    if (this.netRunning && now - this.netRunningSince > NET_TIMEOUT_MS) {
      this.netRunning = false;
      this.netGen++;
    }
    const sp = spaces(), ps = panes();
    let aliasChanged = false;
    const at = {}, keys = new Set();
    for (const s of sp) {
      const k = S.whereOf(s, ps);
      at[s.id] = k;
      const [, cwd] = JSON.parse(k);
      if (cwd) {
        keys.add(k);
        const folderKey = s.folder ? JSON.stringify([s.machine ?? null, s.folder]) : null;
        if (folderKey && !this.revCheckedAt[k]) {
          if (!this.aliases[k] && this.aliases[folderKey]) {
            this.aliases[k] = this.aliases[folderKey];
            aliasChanged = true;
          } else if (!this.aliases[folderKey] && this.aliases[k]) {
            this.aliases[folderKey] = this.aliases[k];
            aliasChanged = true;
          }
        }
        if (s.branch) this.branchHint[k] = s.branch;
      }
    }

    const revDue = new Set(), statDue = new Set();
    for (const k of keys) {
      const canonical = this.canonicalKey(k);
      const g = this.recordFor(k);
      // Cached aliases/nulls remain useful for frame-0 rendering, but every observed cwd must
      // be rev-parsed once per process: it may now be a nested repository or no repo at all.
      const due = S.gitProbeDue({
        hasRecord: this.hasRecord(k),
        record: g,
        revCheckedAt: this.revCheckedAt[k] ?? 0,
        statusCheckedAt: this.checkedAt[canonical] ?? g?.checkedAt ?? 0,
        revRetryAt: this.revRetryAt[k] ?? 0,
        statusRetryAt: this.statusRetryAt[k] ?? 0,
        now,
        fallbackMs: STATUS_FALLBACK_MS,
      });
      if (due.revDue) revDue.add(k);
      else if (due.statusDue) statDue.add(k);
    }
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && keys.has(k)) {
        delete this.revRetryAt[k];
        revDue.add(k);
        statDue.add(k);
      }
    }
    this.at = at;
    if (this.pruneCache(keys) || aliasChanged) {
      this.saveCache();
      this.pruneWatches();
      if (aliasChanged) this.ver++;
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
        const canonical = this.canonicalKey(k);
        const g = this.recordFor(k);
        if (g
          && now - (this.checkedAt[canonical] ?? g.checkedAt ?? 0) > STATUS_FALLBACK_MS
          && (this.statusRetryAt[k] ?? 0) <= now) statDue.add(k);
      }
    }

    if (revDue.size || statDue.size || (!this.running && (this.pendingRev.size || this.pendingStat.size))) {
      this.schedule(revDue, statDue, cx);
    } else if (netEnabled() && window()?.visible !== false) {
      this.scheduleNet(cx);
    }
  }

  sameRepoKeys(key, keys) {
    const repo = this.recordFor(key)?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.recordFor(k)?.repo === repo) : [])];
  }

  schedule(revKeys, statKeys, cx) {
    for (const k of revKeys) this.pendingRev.add(k);
    for (const k of statKeys) this.pendingStat.add(k);
    if ((this.running && Date.now() - this.runningSince < RUNNING_TIMEOUT_MS) || !cx?.spawn) return;
    this.running = true;
    this.runningSince = Date.now();
    const gen = ++this.scanGen;
    cx.spawn(async (scx) => {
      const flush = (targetCx) => {
        this.ver++;
        this.saveCache();
        try { targetCx?.notify?.(); } catch {}
      };
      try {
        while (this.scanGen === gen && this.tokens.size > 0 && (this.pendingRev.size || this.pendingStat.size)) {
          // Phase 1: ultra-fast parallel rev-parse (local first, streaming notify) -> groups worktrees right away.
          while (this.scanGen === gen && this.tokens.size > 0 && this.pendingRev.size) {
            let pendingNotify = false;
            const batch = [...this.pendingRev].sort((a, b) => (JSON.parse(a)[0] ? 1 : 0) - (JSON.parse(b)[0] ? 1 : 0));
            this.pendingRev.clear();
            let dirty = false;
            const bump = () => {
              if (!dirty || pendingNotify || !scx?.timer?.after) return;
              pendingNotify = true;
              scx.timer.after(60, (tcx) => {
                pendingNotify = false;
                if (this.scanGen === gen && dirty) {
                  dirty = false;
                  flush(tcx);
                }
              });
            };
            await pool(batch, 10, async (k) => {
              if (this.scanGen !== gen) return;
              const rev = await this.probeRev(k, scx);
              if (rev.changed) { dirty = true; bump(); }
              if (rev.ok && this.recordFor(k)) this.pendingStat.add(k);
            });
            if (dirty && this.scanGen === gen) {
              dirty = false;
              flush(scx);
            }
          }
          // Phase 2: parallel status for dirty / ahead / behind (also streamed so slow/remote repos never stall UI).
          while (this.scanGen === gen && this.tokens.size > 0 && this.pendingStat.size) {
            let pendingNotify = false;
            const batch = [...this.pendingStat].sort((a, b) => (JSON.parse(a)[0] ? 1 : 0) - (JSON.parse(b)[0] ? 1 : 0));
            this.pendingStat.clear();
            let changed = false;
            const bump = () => {
              if (!changed || pendingNotify || !scx?.timer?.after) return;
              pendingNotify = true;
              scx.timer.after(60, (tcx) => {
                pendingNotify = false;
                if (this.scanGen === gen && changed) {
                  changed = false;
                  flush(tcx);
                }
              });
            };
            await pool(batch, 6, async (k) => {
              if (this.scanGen !== gen) return;
              if (await this.probeStatus(k)) {
                changed = true;
                this.runningSince = Date.now();
                bump();
              }
            });
            if (changed && this.scanGen === gen) {
              changed = false;
              flush(scx);
            }
          }
        }
        if (this.scanGen === gen) this.pruneWatches();
      } finally {
        if (this.scanGen === gen) {
          this.running = false;
        }
        if (this.tokens.size > 0 && netEnabled() && window()?.visible !== false) {
          this.scheduleNet(scx);
        }
      }
    });
  }

  scheduleNet(cx) {
    const now = Date.now();
    if ((this.netRunning && now - this.netRunningSince < NET_TIMEOUT_MS) || !cx?.spawn) return;
    const needsPr = Object.entries(this.git).some(([, g]) => {
      const [on] = g ? JSON.parse(g.repo) : [null];
      if (!g || on || S.isTrunk(g.branch)) return false;
      const seen = this.prs[this.prKeyFor(g)];
      return !seen || now - seen.at >= S.prTtl(seen.pr);
    });
    const needsFetch = Object.values(this.git).some((g) => g && !JSON.parse(g.repo)[0] && now - (this.fetchedAt[g.repo] ?? 0) >= FETCH_EVERY_MS);
    if (!needsPr && !needsFetch) return;
    this.netRunning = true;
    this.netRunningSince = now;
    const gen = ++this.netGen;
    cx.spawn(async (scx) => {
      try { await this.runNet(scx); } finally {
        if (this.netGen === gen) {
          this.netRunning = false;
        }
      }
    });
  }

  async probeRev(key, cx) {
    const [on, cwd] = JSON.parse(key);
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"], { cwd, on, timeout: 4000 });
      if (r.code !== 0) {
        const changed = Object.prototype.hasOwnProperty.call(this.aliases, key)
          || !this.hasRecord(key) || this.recordFor(key) !== null;
        if (/not a git repository/i.test(r.stderr)) {
          delete this.aliases[key];
          this.git[key] = null;
          this.revCheckedAt[key] = Date.now();
          delete this.revRetryAt[key];
          return { ok: true, changed };
        }
        this.revRetryAt[key] = Date.now() + 15000;
        return { ok: false, changed: false };
      }
      delete this.revRetryAt[key];
      const parsed = S.parseRevParse(r.stdout, this.branchHint[key]);
      if (!parsed) {
        this.revRetryAt[key] = Date.now() + 15000;
        return { ok: false, changed: false };
      }
      this.revCheckedAt[key] = Date.now();
      const repo = JSON.stringify([on, parsed.common]);
      const canonical = JSON.stringify([on, parsed.top]);
      const prev = this.recordFor(key);
      const next = {
        name: parsed.name,
        top: parsed.top,
        repo,
        linked: parsed.linked,
        branch: prev?.branch ?? parsed.branch ?? null,
        upstream: prev?.upstream ?? null,
        ahead: prev?.ahead ?? 0,
        behind: prev?.behind ?? 0,
        dirty: prev?.dirty ?? 0,
        staged: prev?.staged ?? 0,
        modified: prev?.modified ?? 0,
        untracked: prev?.untracked ?? 0,
        conflicts: prev?.conflicts ?? 0,
        checkedAt: prev?.checkedAt ?? 0,
      };
      const same = prev && prev.repo === next.repo && prev.top === next.top && prev.linked === next.linked && prev.branch === next.branch;
      this.aliases[key] = canonical;
      this.git[canonical] = next;
      if (key !== canonical) delete this.git[key];
      if (this.checkedAt[key]) {
        this.checkedAt[canonical] = this.checkedAt[key];
        delete this.checkedAt[key];
      }
      if (!on) this.watch(parsed.common, cx);
      return { ok: true, changed: !same || key !== canonical };
    } catch {
      this.revRetryAt[key] = Date.now() + 15000;
      return { ok: false, changed: false };
    }
  }

  async probeStatus(key) {
    if ((this.statusRetryAt[key] ?? 0) > Date.now()) return false;
    const [on, cwd] = JSON.parse(key);
    const canonical = this.canonicalKey(key);
    const cur = this.recordFor(key);
    if (!cur) return false;
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on, timeout: 6000 });
      if (r.code !== 0) {
        this.statusRetryAt[key] = Date.now() + 15000;
        return false;
      }
      const st = S.parseStatus(r.stdout);
      const branch = st.branch || cur.branch;
      const checkedAt = Date.now();
      delete this.statusRetryAt[key];
      this.checkedAt[canonical] = checkedAt;
      this.git[canonical] = {
        ...cur,
        ...st,
        branch,
        checkedAt,
      };
      return true;
    } catch {
      this.statusRetryAt[key] = Date.now() + 15000;
      return false;
    }
  }

  watch(commonDir, cx) {
    if (this.watching.has(commonDir) || !cx?.spawn) return;
    const pending = watchFolder(commonDir);
    const entry = { watch: pending };
    this.watching.set(commonDir, entry);
    cx.spawn(async (scx) => {
      let current = pending;
      try {
        while (this.watching.get(commonDir) === entry && this.tokens.size > 0) {
          await current;
          if (this.watching.get(commonDir) !== entry || this.tokens.size === 0) break;
          const mine = JSON.stringify([null, commonDir]);
          const hits = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (hits.length) this.schedule(new Set(), new Set(hits), scx);
          current = watchFolder(commonDir);
          entry.watch = current;
        }
      } catch { /* ignore watch errors */ }
      if (this.watching.get(commonDir) === entry) {
        this.watching.delete(commonDir);
      }
    });
  }

  pruneWatches() {
    const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, d]) => d));
    for (const [d, entry] of this.watching.entries()) {
      if (!used.has(d)) {
        this.watching.delete(d);
        try { entry?.watch?.cancel?.(); } catch {}
      }
    }
  }

  cancelAllWatches() {
    for (const [d, entry] of this.watching.entries()) {
      this.watching.delete(d);
      try { entry?.watch?.cancel?.(); } catch {}
    }
  }

  async runNet(cx) {
    if (!netEnabled()) return;
    const now = Date.now();
    // 1. PRs via gh (parallel pool of 4, local repos with non-trunk branches).
    const due = new Map();
    for (const [k, g] of Object.entries(this.git)) {
      const [on] = g ? JSON.parse(g.repo) : [null];
      if (!g || on || S.isTrunk(g.branch)) continue;
      const prKey = this.prKeyFor(g);
      const seen = this.prs[prKey];
      if (!seen || now - seen.at >= S.prTtl(seen.pr)) due.set(prKey, [k, g]);
    }
    const prKeys = [...due.entries()];
    if (prKeys.length) {
      let changed = false;
      await pool(prKeys, 4, async ([prKey, [k, g]]) => {
        if (!netEnabled() || this.tokens.size === 0) return;
        const [, cwd] = JSON.parse(k);
        const seen = this.prs[prKey];
        const view = ["pr", "view", "--json", S.PR_FIELDS];
        const r = await exec("gh", view, { cwd, timeout: 10000 }).catch(() => null);
        const pr = r?.code === 0 ? S.parsePr(r.stdout) : S.noPr(r?.stderr) ? null : seen?.pr ?? null;
        if (JSON.stringify(seen?.pr ?? null) !== JSON.stringify(pr)) changed = true;
        this.prs[prKey] = { branch: g.branch, at: Date.now(), pr };
      });
      this.saveCache();
      if (changed) {
        this.ver++;
        try { cx?.notify?.(); } catch {}
      }
    }

    // 2. Periodic git fetch (quiet, non-interactive, while window active and repo not busy).
    if (window()?.active && this.tokens.size > 0) {
      const ps = panes();
      const busy = new Set(spaces().filter((s) => s.status === "working").map((s) => this.recordFor(S.whereOf(s, ps))?.repo).filter(Boolean));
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
          if (!netEnabled() || this.tokens.size === 0) return;
          await exec("git", gitFetchArgs(), { cwd: g.top, timeout: 45000 }).catch(() => null);
        });
      }
    }
  }
}

export const gitStore = new GitStore();
