// Who is who: Herdr's spaces, agents, shells and sub-agents, cast as Hoenn's towns, trainers and
// Pokémon. Every role reads the same cast, so the party, the overworld and the pane headers agree.
//
//   space      → a town (the first space seen gets the first free town, and keeps it)
//   agent      → a trainer with a partner Pokémon; the partner's species comes from the program
//                (or user override in shared "herdrmon.partners") and evolves with the agent's level
//   sub-agent  → another Pokémon of that trainer, sent out of its ball
//   shell      → a townsperson, dressed for what runs in it (a hiker builds, a scientist tests…)

import { agents, machines, panes, spaces, terminals, shared, setShared } from "herdr";
import { hash, pick } from "./kit.js";
import { assignTowns, whereOf } from "./spaces.js";
import { monLabel } from "./editions/pokedex.js";

export const START_LEVEL = 5;

// What a card says first: the tab's name if someone named it, else the pane's, else the terminal's
// title (agents set it to their task) without its leading spinner or symbol, else the folder.
const label = (tab, paneName, title, cwd) => {
  if (tab?.named) return tab.name;
  const t = String(title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return paneName || t || (cwd ? cwd.split("/").filter(Boolean).pop() : "") || `Tab ${tab?.index ?? ""}`;
};
export const levels = () => shared("herdrmon.levels") ?? {};
export const customPartners = () => {
  const v = shared("herdrmon.partners");
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
};

/** The species a partner line has reached at `lv`: ["torchic", 16, "combusken", 36, "blaziken"]. */
export function speciesAt(line, lv) {
  if (!Array.isArray(line) || !line.length) return "kecleon";
  let s = line[0];
  for (let i = 1; i + 1 < line.length; i += 2) if (lv >= line[i]) s = line[i + 1];
  return s;
}

export function partnerKeyOf(X, program, app) {
  const ov = customPartners();
  const k = program?.key;
  const a = String(app ?? "").replace(/-code$/, "");
  if (k && (ov[k] || X.partners[k])) return k;
  if (a && (ov[a] || X.partners[a])) return a;
  return "agent";
}

export function partnerOf(X, program, app, level = START_LEVEL) {
  const partnerKey = partnerKeyOf(X, program, app);
  const ov = customPartners()[partnerKey];
  if (ov?.kind === "custom" && ov.file) {
    const customName = ov.name || "custom";
    return { partnerKey, customFile: ov.file, customName, line: null, species: customName, displaySpecies: customName, customized: true };
  }
  if (ov?.kind === "mon" && ov.species && X.art?.mons?.[ov.species]) {
    const line = ov.evolve && X.evolutions?.[ov.species] ? X.evolutions[ov.species] : [ov.species];
    const species = speciesAt(line, level);
    return { partnerKey, customFile: null, customName: null, line, species, displaySpecies: monLabel(species), customized: true };
  }
  const line = X.partners[partnerKey] ?? X.partners.agent;
  const species = speciesAt(line, level);
  return { partnerKey, customFile: null, customName: null, line, species, displaySpecies: monLabel(species), customized: false };
}

export const lineOf = (X, program, app) => {
  const p = partnerOf(X, program, app, START_LEVEL);
  return p.line ?? [p.species];
};

const jobOf = (X, program) => {
  const k = String(program?.key ?? ""), n = String(program?.name ?? "").toLowerCase();
  for (const [re, who] of X.jobs) if (re.test(k) || re.test(n)) return who;
  return null;
};

/** The town of every space: kept in shared state so it never moves, assigned in order of appearance.
 *  Linked worktrees inherit their main repo's town (with a Route sub-name); closed spaces free theirs. */
export function towns(X, list = spaces(), gitByWhere = null, paneList = null) {
  const ps = paneList ?? (gitByWhere ? panes() : []);
  const gitOf = gitByWhere ? (s) => gitByWhere[whereOf(s, ps)] ?? null : () => null;
  const prune = list.length > 0 && machines().every((m) => m.layout !== "loading");
  const res = assignTowns(X.towns, list, shared("herdrmon.towns") ?? {}, gitOf, { prune });
  if (res.changed) setShared("herdrmon.towns", res.known);
  return res.towns;
}

/** Everyone, for one space or all of them. */
export function cast(X, { space = null, demo = false } = {}) {
  if (demo) return demoCast(X);
  const lv = levels(), tabSpace = {}, tabs = {}, all = spaces(), cwd = {};
  for (const s of all) for (const t of s.tabs) { tabSpace[t.id] = s; tabs[t.id] = t; }
  for (const p of panes()) cwd[p.pane] = p.cwd;
  const people = [];

  for (const a of agents()) {
    if (space && a.space !== space) continue;
    const level = lv[a.address] ?? START_LEVEL;
    const partner = partnerOf(X, a.program, a.app, level);
    people.push({
      kind: "agent", address: a.address, pane: a.pane, space: a.space, tab: a.tab, tabName: label(tabs[a.tab], a.pane_name, a.title, cwd[a.pane]),
      status: a.status, focused: a.focused, name: a.pane_name ?? a.program?.name ?? "Agent", program: a.program,
      trainer: pick(X.trainers, a.address), level, ...partner, subs: [],
    });
  }
  const byAddress = Object.fromEntries(people.map((p) => [p.address, p]));
  for (const t of terminals()) {
    const parent = t.parent && byAddress[t.parent];
    if (!parent) continue;
    parent.subs.push({ address: t.address, status: t.status ?? "idle", species: pick(X.party, t.address), name: t.name ?? "" });
  }
  for (const p of panes()) {
    if (!p.terminal || p.status) continue; // agents are above; mod panes have no one
    const s = tabSpace[p.tab];
    if (space && s?.id !== space) continue;
    const busy = p.program && !p.program.shell;
    people.push({
      kind: "shell", address: p.terminal, pane: p.pane, space: s?.id, tab: p.tab, tabName: label(tabs[p.tab], null, p.program?.shell ? "" : p.title, p.cwd),
      status: busy ? "working" : "idle", focused: p.focused, name: p.name ?? p.program?.name ?? "shell", program: p.program,
      trainer: (busy && jobOf(X, p.program)) || pick(X.townsfolk, p.terminal), subs: [],
    });
  }
  return people;
}

/** The weather over the whole region, from every agent at once. */
export function weather(list) {
  const working = list.filter((p) => p.kind === "agent" && p.status === "working").length;
  const blocked = list.filter((p) => p.kind === "agent" && p.status === "blocked").length;
  if (blocked >= 2) return { kind: "rain", working, blocked, text: "It started to rain heavily!" };
  if (working >= 3) return { kind: "drought", working, blocked, text: "The sunlight is extremely harsh!" };
  return { kind: "clear", working, blocked, text: "" };
}

// ---- demo (screenshots): a fixed cast in every state, nobody's real projects ---------------------

export const demoTown = (X) => X.towns.find((t) => t.key === "petalburg") ?? X.towns[0];

function demoCast(X) {
  const row = (i, kind, key, status, tab, level, subs = []) => {
    const program = { key, name: { claude: "Claude Code", codex: "Codex", gemini: "Gemini", opencode: "OpenCode", shell: "zsh", cargo: "cargo", nvim: "Neovim" }[key] ?? key, shell: key === "shell" };
    const line = X.partners[key] ?? X.partners.agent;
    const species = speciesAt(line, level);
    return {
      kind, address: `demo${i}`, pane: `p${i}`, space: "demo", tab: `t${i}`, tabName: tab, status, focused: i === 0, name: program.name, program,
      trainer: kind === "agent" ? X.trainers[i % X.trainers.length] : jobOf(X, program) ?? X.townsfolk[i % X.townsfolk.length],
      partnerKey: key, customFile: null, customName: null, line, level, species, displaySpecies: monLabel(species),
      subs: subs.map((s, j) => ({ address: `demo${i}-${j}`, status: s, species: X.party[(i * 7 + j * 5) % X.party.length], name: "" })),
    };
  };
  return [
    row(0, "agent", "claude", "working", "fix login", 17, ["working", "working", "idle"]),
    row(1, "agent", "codex", "blocked", "migrate db", 12),
    row(2, "agent", "gemini", "done", "write docs", 36),
    row(3, "agent", "opencode", "idle", "triage", 8),
    row(4, "shell", "cargo", "working", "build", 0),
    row(5, "shell", "shell", "idle", "scratch", 0),
  ];
}

export function demoSpaces(X) {
  const town = (key) => X.towns.find((t) => t.key === key) ?? X.towns[0];
  const entries = [
    // Active repo with 3 worktrees + pass / pending / merged PRs
    { id: "d-hm", name: "herdrmon", folder: "/demo/herdrmon", active: true, status: "working", tabs: [1, 2, 3, 4], town: "petalburg",
      g: { repo: "/demo/herdrmon", top: "/demo/herdrmon", name: "herdrmon", branch: "main", linked: false, ahead: 0, behind: 0, dirty: 2 } },
    { id: "d-hm-w1", name: "feat/starters", folder: "/demo/wt/herdrmon/starters", active: false, status: "working", tabs: [1, 2], town: "petalburg",
      g: { repo: "/demo/herdrmon", top: "/demo/wt/herdrmon/starters", name: "herdrmon", branch: "feat/starters", linked: true, ahead: 2, behind: 0, dirty: 1 },
      pr: { number: 22, title: "Gen 1-3 starters & sprite picker", state: "open", checks: "pass", review: "approved" } },
    { id: "d-hm-w2", name: "feat/sprites-ui", folder: "/demo/wt/herdrmon/sprites", active: false, status: "blocked", tabs: [1], town: "petalburg",
      g: { repo: "/demo/herdrmon", top: "/demo/wt/herdrmon/sprites", name: "herdrmon", branch: "feat/sprites-ui", linked: true, ahead: 1, behind: 0, dirty: 0 },
      pr: { number: 23, title: "Custom sprite uploads", state: "open", checks: "pending", review: "required" } },
    { id: "d-hm-w3", name: "fix/alert-bubble", folder: "/demo/wt/herdrmon/bubble", active: false, status: "done", tabs: [1], town: "petalburg",
      g: { repo: "/demo/herdrmon", top: "/demo/wt/herdrmon/bubble", name: "herdrmon", branch: "fix/alert-bubble", linked: true, ahead: 0, behind: 0, dirty: 0 },
      pr: { number: 21, title: "Move ! bubble above Pokemon", state: "merged", checks: null, review: null } },

    // Repo with 1 worktree
    { id: "d-pb", name: "pokeball-cli", folder: "/demo/pokeball-cli", active: false, status: "idle", tabs: [1, 2], town: "slateport",
      g: { repo: "/demo/pokeball-cli", top: "/demo/pokeball-cli", name: "pokeball-cli", branch: "main", linked: false, ahead: 0, behind: 0, dirty: 0 } },
    { id: "d-pb-w1", name: "fix/colors", folder: "/demo/wt/pokeball/colors", active: false, status: "idle", tabs: [1], town: "slateport",
      g: { repo: "/demo/pokeball-cli", top: "/demo/wt/pokeball/colors", name: "pokeball-cli", branch: "fix/colors", linked: true, ahead: 0, behind: 1, dirty: 0 },
      pr: { number: 9, title: "Palette fix", state: "open", checks: "pass", review: null } },

    // Repo with 4 worktrees + fail / open / draft / pass PRs
    { id: "d-es", name: "emerald-synth", folder: "/demo/emerald-synth", active: false, status: "working", tabs: [1], town: "rustboro",
      g: { repo: "/demo/emerald-synth", top: "/demo/emerald-synth", name: "emerald-synth", branch: "main", linked: false, ahead: 0, behind: 0, dirty: 0 } },
    { id: "d-es-w1", name: "feat/soundfont", folder: "/demo/wt/synth/sf", active: false, status: "working", tabs: [1, 2], town: "rustboro",
      g: { repo: "/demo/emerald-synth", top: "/demo/wt/synth/sf", name: "emerald-synth", branch: "feat/soundfont", linked: true, ahead: 3, behind: 0, dirty: 2 },
      pr: { number: 14, title: "GBA square wave channel", state: "open", checks: "fail", review: "changes" } },
    { id: "d-es-w2", name: "fix/loop-click", folder: "/demo/wt/synth/loop", active: false, status: "idle", tabs: [1], town: "rustboro",
      g: { repo: "/demo/emerald-synth", top: "/demo/wt/synth/loop", name: "emerald-synth", branch: "fix/loop-click", linked: true, ahead: 0, behind: 0, dirty: 0 },
      pr: { number: 15, title: "Seamless track loop", state: "open", checks: null, review: null } },
    { id: "d-es-w3", name: "feat/midi-export", folder: "/demo/wt/synth/midi", active: false, status: "idle", tabs: [1], town: "rustboro",
      g: { repo: "/demo/emerald-synth", top: "/demo/wt/synth/midi", name: "emerald-synth", branch: "feat/midi-export", linked: true, ahead: 1, behind: 0, dirty: 1 },
      pr: { number: 16, title: "WIP MIDI export", state: "draft", checks: null, review: null } },
    { id: "d-es-w4", name: "docs/tracks", folder: "/demo/wt/synth/docs", active: false, status: "done", tabs: [1], town: "rustboro",
      g: { repo: "/demo/emerald-synth", top: "/demo/wt/synth/docs", name: "emerald-synth", branch: "docs/tracks", linked: true, ahead: 0, behind: 0, dirty: 0 } },

    // Simple space (no worktrees)
    { id: "d-hd", name: "hoenn-docs", folder: "/demo/hoenn-docs", active: false, status: "idle", tabs: [1], town: "littleroot",
      g: { repo: "/demo/hoenn-docs", top: "/demo/hoenn-docs", name: "hoenn-docs", branch: "main", linked: false, ahead: 0, behind: 0, dirty: 0 } },
  ];

  const all = entries.map((e) => ({ id: e.id, name: e.name, folder: e.folder, active: e.active, status: e.status, tabs: e.tabs.map((i) => ({ id: `${e.id}-t${i}` })) }));
  const map = {};
  const git = {};
  const prs = {};
  for (const e of entries) {
    const t = town(e.town);
    map[e.id] = e.g.linked ? { ...t, sub: e.name } : t;
    git[e.folder] = e.g;
    if (e.pr) prs[e.folder] = e.pr;
  }
  return { all, map, git, prFor: (where) => prs[where] ?? null };
}
