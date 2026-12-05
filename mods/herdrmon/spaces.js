// Pure spaces, worktree grouping, git parsing, PR/Gym status and Hoenn town-map helpers.
// Zero Herdr or GPUI imports so everything runs under `node --test`.

export const HOENN_MAP = Object.freeze({
  cols: 16,
  rows: 10,
  // Land cells [x, y, w, h] approximating Hoenn's mainland & islands.
  land: [
    [0, 1, 5, 4], [1, 5, 3, 4], [4, 3, 6, 4], [5, 7, 3, 2],
    [7, 0, 5, 3], [9, 3, 3, 3], [1, 9, 2, 1], [10, 7, 3, 2], [13, 4, 2, 2],
  ],
  // Route segments [x1, y1, x2, y2] connecting the 12 towns + Sootopolis crater island.
  routes: [
    [3, 8, 3, 6], [3, 6, 1, 6], [1, 6, 0, 4], [1, 6, 1, 9],
    [1, 9, 6, 7], [6, 7, 6, 4], [6, 4, 4, 4], [4, 4, 4, 2],
    [4, 2, 2, 1], [2, 1, 0, 4], [6, 4, 8, 1], [6, 7, 11, 7],
    [11, 7, 13, 7], [13, 7, 13, 5],
  ],
  towns: {
    littleroot: { x: 3, y: 8, short: "LITTLEROOT" },
    oldale: { x: 3, y: 6, short: "OLDALE" },
    petalburg: { x: 1, y: 6, short: "PETALBURG" },
    rustboro: { x: 0, y: 4, short: "RUSTBORO" },
    dewford: { x: 1, y: 9, short: "DEWFORD" },
    slateport: { x: 6, y: 7, short: "SLATEPORT" },
    mauville: { x: 6, y: 4, short: "MAUVILLE" },
    verdanturf: { x: 4, y: 4, short: "VERDANTURF" },
    fallarbor: { x: 2, y: 1, short: "FALLARBOR" },
    lavaridge: { x: 4, y: 2, short: "LAVARIDGE" },
    fortree: { x: 8, y: 1, short: "FORTREE" },
    pacifidlog: { x: 11, y: 7, short: "PACIFIDLOG" },
  },
  destinations: {
    sootopolis: { key: "sootopolis", locationKey: "legends", x: 13, y: 5, short: "SOOTOPOLIS", name: "SOOTOPOLIS CITY" },
  },
});

/**
 * Fly map list: rows grouped under their town, in sorted-block order. A ghost row (a repo whose
 * main checkout isn't open) belongs to the town of the worktree it stands in for.
 */
export function flyTownGroups(blocks, townOf, { activeId = null } = {}) {
  const groups = new Map();
  for (const r of blocks.flat()) {
    const town = townOf(r.ghost ? r.first : r.w.id);
    if (!town) continue;
    if (!groups.has(town.key)) groups.set(town.key, { town, rows: [] });
    groups.get(town.key).rows.push(r);
  }
  return [...groups.values()].map((g) => ({ ...g, target: townTarget(g.rows, activeId) }));
}

/** Where a click on a town lands: the shown space, else an open main checkout, else any open
 * space, else the first row (a ghost, which Fly opens as a new space). */
export function townTarget(rows, activeId = null) {
  const open = rows.filter((r) => !r.ghost);
  return open.find((r) => r.w.id === activeId) ?? open.find((r) => !r.tree) ?? open[0] ?? rows[0] ?? null;
}

export function flyDestinations({ query = "", townFilter = null, legendsActive = false, visitingSootopolis = false } = {}) {
  const dest = HOENN_MAP.destinations.sootopolis;
  if (townFilter && townFilter !== dest.key) return [];
  const q = String(query ?? "").trim().toLowerCase();
  const terms = [dest.key, dest.short.toLowerCase(), dest.name.toLowerCase(), "legends", "hoenn", "crater", "ambient"];
  if (q && !terms.some((t) => t.includes(q))) return [];
  return [{
    kind: "destination",
    key: dest.key,
    locationKey: dest.locationKey,
    x: dest.x,
    y: dest.y,
    short: dest.short,
    name: dest.name,
    subtitle: legendsActive
      ? "Legends arbitration active"
      : visitingSootopolis
        ? "Currently visiting · clear skies"
        : "Hoenn crater city · clear skies",
    active: Boolean(visitingSootopolis || legendsActive),
    legendsActive: Boolean(legendsActive),
  }];
}

export const PALETTE = Object.freeze([
  "#58a8f8", "#58d080", "#f8b838", "#f07098", "#a888f8",
  "#f87858", "#48c8a8", "#70c8f8", "#d088f0", "#d8b848",
]);

export function hashStr(s) {
  let h = 2166136261;
  for (const c of String(s ?? "")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const repoColor = (key) => PALETTE[hashStr(key) % PALETTE.length];

/** Where a space currently points: its first terminal's live cwd, else s.folder. */
export function place(s, ps = []) {
  const tabs = new Set((s?.tabs ?? []).map((t) => t.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s?.folder || "";
}

export const whereOf = (s, ps = []) => JSON.stringify([s?.machine ?? null, place(s, ps)]);

const base = (p) => String(p ?? "").replace(/\/+$/, "").split("/").pop() || "";

/** Parse `git rev-parse --show-toplevel --path-format=absolute --git-common-dir`. */
export function parseRevParse(stdout, fallbackBranch = null) {
  const lines = String(stdout ?? "").trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const [top, common] = lines;
  const cleanTop = top.replace(/\/+$/, "");
  const cleanCommon = common.replace(/\/+$/, "");
  const name = cleanCommon.endsWith("/.git") ? base(cleanCommon.slice(0, -5)) : base(cleanCommon).replace(/\.git$/, "");
  const linked = cleanCommon !== `${cleanTop}/.git`;
  return { top: cleanTop, common: cleanCommon, name, linked, branch: lines[2] || fallbackBranch || null };
}

/** Parse `git status --porcelain=v2 --branch`. */
export function parseStatus(stdout) {
  let branch = null, upstream = null, ahead = 0, behind = 0;
  let dirty = 0, staged = 0, modified = 0, untracked = 0, conflicts = 0;
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (line.startsWith("# branch.head ")) branch = line.slice(14).trim();
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18).trim();
    else if (line.startsWith("# branch.ab ")) {
      const [a, b] = line.slice(12).trim().split(/\s+/);
      ahead = Math.abs(parseInt(a, 10)) || 0;
      behind = Math.abs(parseInt(b, 10)) || 0;
    } else if (/^[12] /.test(line)) {
      const xy = line.slice(2, 4);
      if (xy[0] && xy[0] !== ".") staged++;
      if (xy[1] && xy[1] !== ".") modified++;
      dirty++;
    } else if (line.startsWith("u ")) {
      conflicts++;
      dirty++;
    } else if (line.startsWith("? ")) {
      untracked++;
      dirty++;
    }
  }
  return { branch, upstream, ahead, behind, dirty, staged, modified, untracked, conflicts, clean: dirty === 0 };
}

export function mainTop(repoKey) {
  try {
    const dir = JSON.parse(repoKey)[1];
    return typeof dir === "string" && dir.endsWith("/.git") ? dir.slice(0, -5) : null;
  } catch {
    return null;
  }
}

export const memberKey = (r) => r?.g?.repo ?? JSON.stringify([r?.w?.machine ?? null, r?.w?.folder ?? r?.w?.id]);

/** Deterministic Hoenn route label for a linked worktree. */
export function routeName(space) {
  const n = 101 + (hashStr(space?.id || space?.folder || space?.name) % 34);
  return `Route ${n}`;
}

/**
 * Group spaces so linked worktrees sit beneath their main checkout (or a stand-in ghost row
 * when 2+ linked worktrees share a repo whose main checkout isn't open).
 */
export function nestSpaces(list) {
  const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
  const count = {};
  for (const r of list) if (r.g?.linked && !mains.has(r.g.repo)) count[r.g.repo] = (count[r.g.repo] ?? 0) + 1;
  const under = (r) => Boolean(r.g?.linked) && (mains.has(r.g.repo) || count[r.g.repo] > 1);
  const kids = (repo) => list
    .filter((k) => under(k) && k.g.repo === repo)
    .map((k, n, all) => ({ ...k, tree: n === all.length - 1 ? "└─" : "├─", route: routeName(k.w) }));

  const out = [];
  const placed = new Set();
  for (const r of list) {
    if (under(r)) {
      if (mains.has(r.g.repo) || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const top = mainTop(r.g.repo);
      out.push({
        ghost: true,
        i: r.i,
        tree: null,
        w: { id: `ghost:${r.g.repo}`, name: r.g.name, folder: top, machine: r.w.machine ?? null, status: null, tabs: [] },
        g: { ...r.g, linked: false, branch: null, ahead: 0, behind: 0, dirty: 0, top },
        first: r.w.id,
      });
      out.push(...kids(r.g.repo));
      continue;
    }
    out.push({ ...r, tree: null });
    if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
    placed.add(r.g.repo);
    out.push(...kids(r.g.repo));
  }
  return out;
}

export function toBlocks(rows) {
  const blocks = [];
  for (const r of rows) {
    if (r.tree && blocks.length) blocks[blocks.length - 1].push(r);
    else blocks.push([r]);
  }
  return blocks;
}

const STATUS_RANK = { blocked: 3, done: 2, working: 1, idle: 0 };

export function topStatus(rows) {
  let best = null, rank = -1;
  for (const r of rows) {
    const s = r?.w?.status;
    if (s && (STATUS_RANK[s] ?? -1) > rank) { best = s; rank = STATUS_RANK[s]; }
  }
  return best;
}

export const SPACE_SORTS = Object.freeze([
  { key: "manual", label: "Manual" },
  { key: "recent", label: "Recent" },
  { key: "name", label: "Name" },
  { key: "status", label: "Status" },
]);

export const pinKeyOf = (r) => (r?.ghost ? memberKey(r) : (r?.w?.id ?? null));

export const SANCTUARY_SPACE = "Pokemons";

export const isSanctuarySpace = (r) => Boolean(!r?.ghost && r?.w?.named && r?.w?.name === SANCTUARY_SPACE && !r?.w?.machine);

export const sanctuarySpace = (spaceList) => (spaceList ?? []).find((s) => s.named && s.name === SANCTUARY_SPACE && !s.machine) ?? null;

/**
 * Sort repo blocks (and worktree children inside each block) keeping the dedicated "Pokemons"
 * sanctuary space first, followed by pinned spaces.
 */
export function sortBlocks(blocks, { sort = "manual", pinned = [], recent = {}, activeId = null } = {}) {
  const pinnedSet = pinned instanceof Set ? pinned : new Set(pinned ?? []);
  const isPinned = (r) => pinnedSet.has(r?.w?.id) || (Boolean(r?.ghost) && pinnedSet.has(memberKey(r)));
  const rowRecent = (r) => {
    if (r?.w?.active || (activeId && r?.w?.id === activeId)) return Number.MAX_SAFE_INTEGER;
    let tabMax = 0;
    for (const t of r?.w?.tabs ?? []) if ((t?.changed_at ?? 0) > tabMax) tabMax = t.changed_at;
    return Math.max(recent?.[r?.w?.id] ?? 0, tabMax);
  };
  const rowStatus = (r) => STATUS_RANK[r?.w?.status] ?? -1;
  const rowName = (r) => String(r?.w?.name ?? "").toLowerCase();
  const cmp = (a, b) => {
    if (sort === "recent") return (rowRecent(b) - rowRecent(a)) || ((a.i ?? 0) - (b.i ?? 0));
    if (sort === "name") return rowName(a).localeCompare(rowName(b)) || ((a.i ?? 0) - (b.i ?? 0));
    if (sort === "status") return (rowStatus(b) - rowStatus(a)) || (rowRecent(b) - rowRecent(a)) || ((a.i ?? 0) - (b.i ?? 0));
    return (a.i ?? 0) - (b.i ?? 0);
  };

  const withSortedKids = blocks.map((b) => {
    if (b.length <= 1) return b;
    const [head, ...kids] = b;
    const nextKids = [...kids]
      .sort((a, b2) => (Number(isPinned(b2)) - Number(isPinned(a))) || cmp(a, b2))
      .map((k, idx, arr) => ({ ...k, tree: idx === arr.length - 1 ? "└─" : "├─" }));
    return [head, ...nextKids];
  });

  const blockSanctuary = (b) => b.some(isSanctuarySpace);
  const blockPinned = (b) => b.some(isPinned);
  const blockRecent = (b) => Math.max(...b.map(rowRecent));
  const blockStatus = (b) => Math.max(...b.map(rowStatus));
  const blockOrder = (b) => b[0]?.i ?? 0;

  return withSortedKids.sort((a, b) => {
    const s = Number(blockSanctuary(b)) - Number(blockSanctuary(a));
    if (s) return s;
    const p = Number(blockPinned(b)) - Number(blockPinned(a));
    if (p) return p;
    if (sort === "recent") return (blockRecent(b) - blockRecent(a)) || (blockOrder(a) - blockOrder(b));
    if (sort === "name") return rowName(a[0]).localeCompare(rowName(b[0])) || (blockOrder(a) - blockOrder(b));
    if (sort === "status") return (blockStatus(b) - blockStatus(a)) || (blockRecent(b) - blockRecent(a)) || (blockOrder(a) - blockOrder(b));
    return blockOrder(a) - blockOrder(b);
  });
}

export function collapseRows(rows, shutSet) {
  const shut = shutSet instanceof Set ? shutSet : new Set(shutSet ?? []);
  const out = [];
  for (const block of toBlocks(rows)) {
    const [top, ...kids] = block;
    if (!kids.length || !shut.has(memberKey(top))) {
      out.push({ ...top, kids: kids.length }, ...kids);
    } else {
      out.push({
        ...top,
        kids: kids.length,
        shut: true,
        hidden: kids.length,
        hiddenStatus: topStatus(block),
        holdsActive: kids.some((k) => k.w.active),
      });
    }
  }
  return out;
}

export const isTrunk = (branch) => !branch || ["main", "master", "trunk", "develop", "dev", "(detached)", "HEAD"].includes(branch);

/**
 * Unusual git details only: omit trunk branch names and repo/branch duplicates of the space name.
 */
export function placeText({ name, repo, branch, tree }) {
  const raw = branch && branch !== "HEAD" ? branch : "";
  const same = (a) => String(a ?? "").toLowerCase() === String(name ?? "").toLowerCase();
  const b = !raw || same(raw) || isTrunk(raw) ? "" : raw;
  const r = tree || same(repo) ? "" : repo;
  const full = [r, b].filter(Boolean).join(" · ");
  const tipParts = [repo, raw || (branch === "HEAD" ? "detached" : "")].filter(Boolean);
  return { tail: full, tip: tipParts.join(" · ") || null };
}

const ageText = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
};

export function gitProbeDue({
  hasRecord = false,
  record = null,
  revCheckedAt = 0,
  statusCheckedAt = 0,
  revRetryAt = 0,
  statusRetryAt = 0,
  now = Date.now(),
  fallbackMs = 60 * 1000,
  allowStaleStatus = false,
} = {}) {
  const revDue = now >= revRetryAt
    && (!revCheckedAt || !hasRecord || (record === null && now - revCheckedAt > fallbackMs));
  const statusDue = !revDue && !!record && now >= statusRetryAt
    && (!statusCheckedAt || (allowStaleStatus && now - statusCheckedAt > fallbackMs));
  return { revDue, statusDue };
}

export function gitState(g, { known = true, now = Date.now(), staleAfter = 90 * 1000 } = {}) {
  if (!known || !g || !g.checkedAt) return null;
  const stale = now - g.checkedAt > staleAfter;
  const staged = g.staged ?? 0;
  const modified = g.modified ?? 0;
  const untracked = g.untracked ?? 0;
  const conflicts = g.conflicts ?? 0;
  const ahead = g.ahead ?? 0;
  const behind = g.behind ?? 0;
  const statusLine = conflicts > 0
    ? `Conflicts ${conflicts} · Staged ${staged} · Modified ${modified} · Untracked ${untracked}`
    : (g.dirty ?? 0) > 0
      ? (staged || modified || untracked
          ? `Staged ${staged} · Modified ${modified} · Untracked ${untracked}`
          : `${g.dirty} uncommitted change${g.dirty === 1 ? "" : "s"}`)
      : "Working tree clean";
  const details = [
    g.top ? `Repository: ${g.top}` : null,
    g.branch ? `Branch: ${g.branch}` : null,
    statusLine,
    g.upstream
      ? `Upstream: ${g.upstream} · Ahead ${ahead} · Behind ${behind}`
      : (ahead || behind ? `Ahead ${ahead} · Behind ${behind}` : "Up to date"),
    `Checked ${ageText(now - g.checkedAt)}${stale ? " (refreshing…)" : ""}`,
  ].filter(Boolean);
  const detail = details.join("\n");
  const sync = `${ahead > 0 ? ` ↑${ahead}` : ""}${behind > 0 ? ` ↓${behind}` : ""}`;
  if (conflicts > 0) {
    return { kind: "conflict", glyph: "!", text: `!${conflicts}${sync}`, detail, stale, ahead, behind };
  }
  if ((g.dirty ?? 0) > 0) {
    return { kind: "dirty", glyph: "●", text: `●${g.dirty}${sync}`, detail, stale, ahead, behind };
  }
  if (ahead > 0 || behind > 0) {
    return {
      kind: "diverged",
      glyph: ahead > 0 && behind > 0 ? "↕" : ahead > 0 ? "↑" : "↓",
      text: sync.trim(),
      detail,
      stale,
      ahead,
      behind,
    };
  }
  return { kind: "clean", glyph: "✓", text: "✓", detail, stale, ahead, behind };
}

// ---- PR / Gym challenges -----------------------------------------------------------------------

export const PR_FIELDS = "number,title,state,isDraft,url,statusCheckRollup,reviewDecision";
const CHECK_FAIL = new Set(["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);

export function noPr(stderr) {
  return /no (open )?pull requests? found/i.test(String(stderr ?? ""));
}

export function rollup(list) {
  if (!Array.isArray(list) || !list.length) return null;
  let pending = false;
  for (const c of list) {
    const word = c?.conclusion || c?.state || "";
    if (CHECK_FAIL.has(word)) return "fail";
    if ((c?.status && c.status !== "COMPLETED") || word === "PENDING" || word === "EXPECTED") pending = true;
  }
  return pending ? "pending" : "pass";
}

export function review(decision) {
  return decision === "APPROVED" ? "approved" : decision === "CHANGES_REQUESTED" ? "changes" : decision === "REVIEW_REQUIRED" ? "required" : null;
}

export function parsePr(json) {
  try {
    const p = typeof json === "string" ? JSON.parse(json) : json;
    if (!p || !Number.isInteger(p.number)) return null;
    const state = p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : p.isDraft ? "draft" : "open";
    const live = state === "open" || state === "draft";
    return {
      number: p.number,
      title: typeof p.title === "string" ? p.title : "",
      state,
      url: typeof p.url === "string" && /^https:\/\//.test(p.url) ? p.url : null,
      checks: live ? rollup(p.statusCheckRollup) : null,
      review: live ? review(p.reviewDecision) : null,
    };
  } catch {
    return null;
  }
}

export function gymBadge(pr) {
  if (!pr) return null;
  if (pr.state === "merged") return { text: `★#${pr.number}`, tone: "merged", label: "Badge earned (merged)" };
  if (pr.state === "closed") return { text: `#${pr.number}`, tone: "closed", label: "Closed" };
  const glyph = pr.checks === "fail" ? "✕" : pr.checks === "pending" ? "⚔" : "";
  if (pr.state === "draft") return { text: `${glyph}#${pr.number}`, tone: "draft", label: "Draft PR" };
  if (pr.checks === "fail") return { text: `✕#${pr.number}`, tone: "fail", label: "Gym battle lost (checks failing)" };
  if (pr.checks === "pending") return { text: `⚔#${pr.number}`, tone: "pending", label: "Gym battle (checks running)" };
  if (pr.checks === "pass") return { text: `✓#${pr.number}`, tone: "pass", label: "Gym cleared (checks passing)" };
  return { text: `#${pr.number}`, tone: "open", label: "Challenging Gym (open PR)" };
}

export function prTip(pr) {
  if (!pr) return null;
  const g = gymBadge(pr);
  const bits = [`PR #${pr.number}${pr.title ? `: ${pr.title}` : ""}`, g?.label];
  if (pr.review) bits.push({ approved: "approved", changes: "changes requested", required: "review required" }[pr.review]);
  return bits.filter(Boolean).join(" · ");
}

export const prTtl = (pr) => (pr?.checks === "pending" ? 90 * 1000 : 5 * 60 * 1000);

// ---- Filtering & town assignment ---------------------------------------------------------------

export function filterBlocks(blocks, query, townOf, prOf) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return blocks;
  const match = (r) => {
    const t = townOf?.(r.w);
    const pr = prOf?.(r);
    return [r.w.name, r.g?.name, r.g?.branch, r.w.branch, t?.name, r.route, pr ? `#${pr.number} ${pr.title}` : ""]
      .some((v) => v && String(v).toLowerCase().includes(q));
  };
  const out = [];
  for (const b of blocks) {
    if (match(b[0])) { out.push(b); continue; }
    const kids = b.slice(1).filter(match);
    if (kids.length) out.push([b[0], ...kids]);
  }
  return out;
}

/**
 * Assign a Hoenn town to every space, keeping existing assignments stable when spaces close
 * and mapping linked worktrees onto their parent repo's town.
 */
export function assignTowns(townList, spaceList, saved = {}, gitOf = () => null, { prune = false } = {}) {
  const known = { ...(saved ?? {}) };
  let changed = false;

  if (prune && spaceList.length) {
    const live = new Set(spaceList.map((s) => s.id));
    for (const id of Object.keys(known)) {
      if (!live.has(id)) { delete known[id]; changed = true; }
    }
  }

  // First pass: non-linked spaces (main checkouts & standalone spaces) keep or claim free towns.
  const repoTownIdx = {};
  for (const s of spaceList) {
    const g = gitOf(s);
    if (g?.linked) continue;
    if (known[s.id] == null || known[s.id] >= townList.length) {
      const used = new Set(Object.values(known));
      const free = townList.findIndex((_, i) => !used.has(i));
      known[s.id] = free >= 0 ? free : hashStr(s.id) % townList.length;
      changed = true;
    }
    if (g?.repo && repoTownIdx[g.repo] == null) repoTownIdx[g.repo] = known[s.id];
  }

  // Second pass: linked worktrees inherit their repo's town (or claim one if repo has no main open).
  const out = {};
  for (const s of spaceList) {
    const g = gitOf(s);
    if (g?.linked) {
      let idx = repoTownIdx[g.repo];
      if (idx == null) {
        if (known[s.id] != null && known[s.id] < townList.length) {
          idx = known[s.id];
        } else {
          const used = new Set(Object.values(known));
          const free = townList.findIndex((_, i) => !used.has(i));
          idx = free >= 0 ? free : hashStr(g.repo) % townList.length;
        }
        repoTownIdx[g.repo] = idx;
      }
      if (known[s.id] !== idx) { known[s.id] = idx; changed = true; }
      out[s.id] = { ...townList[idx], sub: routeName(s), linked: true };
    } else {
      out[s.id] = townList[known[s.id]];
    }
  }
  return { known, changed, towns: out };
}

/**
 * Decides whether clicking a SPACES row should focus it, toggle its worktree dropdown, or ignore a
 * double-click follow-up when single-click already toggled the focused parent.
 */
export function resolveSpaceClick({
  id,
  ghost = false,
  collapsible = false,
  shut = false,
  isFocused = false,
  clickCount = 1,
  nowMs = 0,
  lastSingleToggle = null,
} = {}) {
  if (ghost) return { action: "toggle", recordSingleToggle: false };
  const canToggle = Boolean(collapsible || shut);
  const isDouble = Number(clickCount) >= 2;
  if (isDouble) {
    const recentlySingleToggled = Boolean(
      lastSingleToggle && lastSingleToggle.id === id && (nowMs - lastSingleToggle.at) < 600,
    );
    return {
      action: canToggle && !recentlySingleToggled ? "toggle" : "none",
      recordSingleToggle: false,
    };
  }
  if (isFocused && canToggle) return { action: "toggle", recordSingleToggle: true };
  return { action: "select", recordSingleToggle: false };
}
