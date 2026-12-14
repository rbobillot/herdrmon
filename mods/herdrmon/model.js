// Who is who: Herdr's spaces, agents, shells and sub-agents, cast as Hoenn's towns, trainers and
// Pokémon. Every role reads the same cast, so the party, the overworld and the pane headers agree.
//
//   space      → a town (the first space seen gets the first free town, and keeps it)
//   agent      → a trainer with a partner Pokémon; the partner's species comes from the program
//                (or user override in shared "herdrmon.partners") and evolves with the agent's level
//   sub-agent  → another Pokémon of that trainer, sent out of its ball
//   shell      → a townsperson, dressed for what runs in it (a hiker builds, a scientist tests…)

import { agents, checking, machines, panes, spaces, terminals, shared, setShared } from "herdr";
import { animPref, pick } from "./kit.js";
import { shinyOddsOf } from "./shiny.js";
import { ROLLS_KEY, agentRollKey, ballOf, readRolls, shinyOf, spaceKeyOf } from "./rolls.js";
import { assignTowns, whereOf } from "./spaces.js";
import { monLabel } from "./editions/pokedex.js";
import { demoCacheKey, demoSceneCast } from "./demo-scenes.js";
import { createBlockedSeenTracker } from "./blocked-seen.js";
import { mergeParentSubagents } from "./subagents-model.js";
import { subagentsStore } from "./subagents.js";
import {
  EVOLVING_KEY, EVERSTONE_KEY, evolutionEntries, everstoneEntries, evolutionDisplay, evolutionExpiry,
  evolutionIsActive, evolutionToken, evolutionVisualSpecies, everstoneFor, firstStages, randomLine, speciesAt,
} from "./evolution.js";

export { speciesAt };

export const START_LEVEL = 5;
const blockedSeen = createBlockedSeenTracker();
export const ackBlockedAgent = (agent) => blockedSeen.ack(agent);
export const effectiveSpaces = (spaceList = spaces()) => blockedSeen.effectiveSpaces(spaceList, agents());
export const shinyOdds = () => shinyOddsOf(shared("herdrmon.shinyOdds"));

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

export function partnerKeyOf(X, program, app, ov = customPartners()) {
  const k = program?.key;
  const a = String(app ?? "").replace(/-code$/, "");
  if (k && (ov[k] || X.partners[k])) return k;
  if (a && (ov[a] || X.partners[a])) return a;
  return "agent";
}

const firstStagesOf = new WeakMap();

/** `address` (a terminal) is needed only for the "random" choice; without it the default line is used. */
export function partnerOf(X, program, app, level = START_LEVEL, ov = customPartners(), address = null) {
  const partnerKey = partnerKeyOf(X, program, app, ov);
  const entry = ov[partnerKey];
  if (entry?.kind === "random" && address) {
    if (!firstStagesOf.has(X)) firstStagesOf.set(X, firstStages(X.evolutions, Object.keys(X.art?.mons ?? {})));
    const line = randomLine(X.evolutions, firstStagesOf.get(X), address);
    if (line) {
      const species = speciesAt(line, level);
      return { partnerKey, customFile: null, customName: null, line, species, displaySpecies: monLabel(species), customized: true };
    }
  }
  if (entry?.kind === "custom" && entry.file) {
    const customName = entry.name || "custom";
    return { partnerKey, customFile: entry.file, customName, line: null, species: customName, displaySpecies: customName, customized: true };
  }
  if (entry?.kind === "mon" && entry.species && X.art?.mons?.[entry.species]) {
    const line = entry.evolve && X.evolutions?.[entry.species] ? X.evolutions[entry.species] : [entry.species];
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

const cleanTitle = (s) => String(s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
const sceneLabels = (raw) => {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith("herdrmon.") && typeof value === "string") out[key] = value.slice(0, 128);
  }
  return out;
};

export function tabMeta(t, i, list = [], ps = []) {
  const people = list.filter((p) => p.tab === t.id);
  const tabPanes = ps.filter((p) => p.tab === t.id);
  const paneTitle = cleanTitle(tabPanes[0]?.title) || tabPanes[0]?.name || (tabPanes[0]?.cwd ? tabPanes[0].cwd.split("/").filter(Boolean).pop() : "");
  const title = (t.named && t.name) ? t.name : (people[0]?.tabName || paneTitle || t.name || `Tab ${i + 1}`);
  const hasAgent = people.some((p) => p.kind === "agent");
  const hasShell = people.some((p) => p.kind === "shell");
  const icon = hasAgent ? "icons/agent.svg" : hasShell ? "icons/shell.svg" : "mods/herdrmon/icons/folder.svg";

  const rank = { blocked: 3, working: 2, done: 1, idle: 0 };
  let status = null, best = -1;
  for (const p of people) {
    const r = rank[p.status] ?? -1;
    if (r > best) { status = p.status; best = r; }
  }

  const shortIds = [...new Set([
    ...people.map((p) => p.address).filter(Boolean),
    ...tabPanes.map((p) => p.terminal).filter(Boolean),
  ])];
  const paneIds = [...new Set([
    ...people.map((p) => p.pane).filter(Boolean),
    ...tabPanes.map((p) => p.pane).filter(Boolean),
  ])];
  const running = people.length
    ? people.map((p) => p.kind === "agent"
      ? `${p.program?.name ?? "Agent"} · ${String(p.displaySpecies ?? p.species).toUpperCase()}${p.shiny ? " ★" : ""} Lv ${p.level} (${p.status})`
      : `${p.program?.name ?? "shell"} (${p.ko ? `${String(p.ko.displaySpecies ?? p.ko.species).toUpperCase()} KO` : p.status})`)
    : tabPanes.map((p) => p.program?.name || p.mod || p.title || "pane");
  const cwd = tabPanes.find((p) => p.cwd)?.cwd;
  const shortId = shortIds[0] || t.id;
  const idLine = [
    shortIds.length ? shortIds.join(", ") : null,
    paneIds.length ? `${paneIds.length === 1 ? "pane" : "panes"} ${paneIds.join(", ")}` : `tab ${t.id}`,
  ].filter(Boolean).join(" · ");
  const tooltip = [title, running.length ? running.join(" · ") : null, idLine, cwd || null].filter(Boolean).join("\n");

  return { title, icon, status, shortId, running: running.join(" · "), tooltip };
}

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

const _demoCastCache = {};
const _demoSpacesCache = {};
const interruptedEvolutions = new Map();

function stoppedPartner(partner, entry, level) {
  const stone = everstoneFor(entry, partner, level);
  return stone ? { ...partner, species: stone.species, displaySpecies: monLabel(stone.species), evolveStopped: true } : partner;
}

function displayPartner(partner, entry, stone, level, now) {
  const stopped = stoppedPartner(partner, stone, level);
  if (!entry || interruptedEvolutions.has(evolutionToken(entry))) return stopped;
  const evoDisplay = evolutionDisplay(entry, partner, level, now);
  if (!evoDisplay || (evoDisplay.phase === "cancelled") !== !!stopped.evolveStopped) return stopped;
  const visualSpecies = evolutionVisualSpecies(evoDisplay);
  return { ...stopped, visualSpecies, displaySpecies: monLabel(visualSpecies), evoDisplay, evolving: evolutionIsActive(evoDisplay.phase) };
}

/** Everyone, for one space or all of them. */
export function cast(X, { space = null, demo = false, demoScene = null, spaceList, terminalList, rolls, now } = {}) {
  if (demo) {
    const key = demoCacheKey(X.key, demoScene);
    return (_demoCastCache[key] ??= demoSceneCast(demoCast(X), demoScene));
  }
  const lv = levels(), ov = customPartners(), odds = shinyOdds(), tabSpace = {}, tabs = {}, paneById = {}, termByAddr = {};
  const spaceById = new Map();
  for (const s of spaceList ?? spaces()) {
    if (s.id != null && s.id !== "") spaceById.set(s.id, s);
    for (const t of s.tabs) { tabSpace[t.id] = s; tabs[t.id] = t; }
  }
  const ps = panes(), ts = terminalList ?? terminals(), allAgents = agents();
  blockedSeen.sync(allAgents);
  for (const p of ps) paneById[p.pane] = p;
  for (const t of ts) termByAddr[t.address] = t;
  // agents() requires a status report. A newly opened agent can already be
  // the foreground program before its first turn. Don't infer this from an
  // old launch argv or a terminal title after control returns to a shell.
  const agentAddrs = new Set(allAgents.map((a) => a.address));
  const starting = [];
  for (const p of ps) {
    if (!p.terminal || agentAddrs.has(p.terminal)) continue;
    const t = termByAddr[p.terminal];
    if (!t || t.state === "finished" || t.labels?.["revive.agent"] || !p.program || p.program.shell) continue;
    if (!p.program.agent && !(t.foreground?.argv?.length && Object.hasOwn(X.partners, p.program.key))) continue;
    agentAddrs.add(p.terminal);
    starting.push({ ...p, address: p.terminal, space: tabSpace[p.tab]?.id, pane_name: p.name, status: "idle" });
  }
  const rollState = rolls ?? readRolls(shared(ROLLS_KEY));
  now ??= Date.now();
  const live = !checking(), animated = live && animPref();
  const stones = live ? everstoneEntries(shared(EVERSTONE_KEY)) : {};
  const evolving = live ? evolutionEntries(shared(EVOLVING_KEY)) : {};
  for (const [token, expiry] of interruptedEvolutions) if (now >= expiry) interruptedEvolutions.delete(token);
  if (live && !animated) {
    for (const entry of Object.values(evolving)) {
      if (now < evolutionExpiry(entry)) interruptedEvolutions.set(evolutionToken(entry), evolutionExpiry(entry));
    }
  }
  const people = [];

  for (const a of [...allAgents, ...starting]) {
    if (space && a.space !== space) continue;
    const level = lv[a.address] ?? START_LEVEL;
    const partner = displayPartner(partnerOf(X, a.program, a.app, level, ov, a.address), animated ? evolving[a.address] : null, stones[a.address], level, now);
    const pane = paneById[a.pane];
    const terminal = termByAddr[a.address];
    const rollKey = agentRollKey(a.address), spaceKey = spaceKeyOf(spaceById.get(a.space));
    people.push({
      kind: "agent", address: a.address, pane: a.pane, space: a.space, tab: a.tab,
      tabSettled: tabs[a.tab]?.settled === true, exited: terminal?.state === "finished",
      rollKey, spaceKey, ball: ballOf(rollState, rollKey),
      tabNamed: Boolean(tabs[a.tab]?.named), tabName: label(tabs[a.tab], a.pane_name, a.title, pane?.cwd),
      paneName: a.pane_name ?? pane?.name ?? null, title: a.title || pane?.title || "", cwd: pane?.cwd ?? null,
      status: blockedSeen.effectiveAgentStatus(a), rawStatus: a.status, focused: a.focused,
      name: a.pane_name ?? a.program?.name ?? "Agent", program: a.program, app: a.app ?? null,
      labels: sceneLabels(terminal?.labels), parent: null,
      trainer: pick(X.trainers, a.address), level, ...partner, shiny: !partner.customFile && shinyOf(rollState, rollKey, odds), subs: [],
    });
  }
  const paneByTerminal = Object.fromEntries(ps.filter((p) => p.terminal).map((p) => [p.terminal, p]));
  for (const parent of people) {
    parent.subs = mergeParentSubagents(parent, ts, subagentsStore.forTerminal(parent.address), {
      now,
      pickSpecies: (id) => pick(X.party, id),
      isShiny: (_id, _kind, rollKey) => shinyOf(rollState, rollKey, odds),
      ballFor: (rollKey) => ballOf(rollState, rollKey),
      sceneLabels,
      paneByTerminal,
      tabs,
    });
  }
  for (const p of ps) {
    if (!p.terminal || p.status || agentAddrs.has(p.terminal)) continue;
    const s = tabSpace[p.tab];
    if (space && s?.id !== space) continue;
    const busy = p.program && !p.program.shell;
    const term = termByAddr[p.terminal];
    const shellBin = term?.agent || (Array.isArray(term?.argv) && term.argv[0] ? String(term.argv[0]).split("/").pop() : null) || null;
    const reviveAgent = !p.program?.agent ? (term?.labels?.["revive.agent"] || null) : null;
    // Exiting or suspending an agent can both return to a live shell. Only a
    // core revive marker identifies a fainted partner rather than a recall.
    const koLevel = lv[p.terminal] ?? START_LEVEL;
    const koPartner = reviveAgent
      ? partnerOf(X, { key: reviveAgent }, reviveAgent, koLevel, ov)
      : null;
    const rollKey = koPartner ? agentRollKey(p.terminal) : null;
    const ko = koPartner ? {
      ...stoppedPartner(koPartner, stones[p.terminal], koLevel),
      level: koLevel,
      rollKey, ball: ballOf(rollState, rollKey),
      shiny: !koPartner.customFile && shinyOf(rollState, rollKey, odds),
      crashedAt: Number(term?.labels?.["revive.at"]) || null,
    } : null;
    people.push({
      kind: "shell", address: p.terminal, pane: p.pane, space: s?.id, tab: p.tab,
      rollKey, spaceKey: spaceKeyOf(s),
      tabNamed: Boolean(tabs[p.tab]?.named), tabName: label(tabs[p.tab], p.name, p.program?.shell ? "" : p.title, p.cwd),
      paneName: p.name ?? null, title: p.title ?? "", cwd: p.cwd ?? null, shellBin,
      status: busy ? "working" : "idle", focused: p.focused, name: p.name ?? p.program?.name ?? "shell", program: p.program,
      labels: sceneLabels(term?.labels), parent: null,
      trainer: (busy && jobOf(X, p.program)) || pick(X.townsfolk, p.terminal), subs: [], ko,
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
    const program = { key, name: { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", shell: "zsh", cargo: "cargo", nvim: "Neovim" }[key] ?? key, shell: key === "shell" };
    const line = X.partners[key] ?? X.partners.agent;
    const species = speciesAt(line, level);
    return {
      kind, address: `demo${i}`, pane: `p${i}`, space: "demo", tab: `t${i}`, tabNamed: true, tabName: tab,
      paneName: null, title: tab, cwd: "/demo/herdrmon", shellBin: "zsh",
      status, focused: i === 0, name: program.name, program,
      labels: {}, parent: null,
      trainer: kind === "agent" ? X.trainers[i % X.trainers.length] : jobOf(X, program) ?? X.townsfolk[i % X.townsfolk.length],
      partnerKey: key, customFile: null, customName: null, line, level, species, displaySpecies: monLabel(species), shiny: kind === "agent" && i === 3,
      subs: subs.map((s, j) => ({ address: `demo${i}-${j}`, parent: `demo${i}`, status: s, species: X.party[(i * 7 + j * 5) % X.party.length], shiny: false, name: "", title: "", labels: {} })),
    };
  };
  return [
    row(0, "agent", "claude", "working", "fix login", 17, ["working", "working", "idle"]),
    { ...row(1, "agent", "codex", "blocked", "migrate db", 12), demoTerrain: "water" },
    { ...row(2, "agent", "antigravity", "done", "write docs", 36), demoTerrain: "water" },
    row(3, "agent", "opencode", "idle", "triage", 8),
    row(4, "shell", "cargo", "working", "build", 0),
    { ...row(5, "shell", "shell", "idle", "scratch", 0), demoTerrain: "water" },
  ];
}

export function demoSpaces(X) {
  if (_demoSpacesCache[X.key]) return _demoSpacesCache[X.key];
  const town = (key) => X.towns.find((t) => t.key === key) ?? X.towns[0];
  const entries = [
    // Active repo with 3 worktrees + pass / pending / merged PRs
    { id: "d-hm", name: "herdrmon", folder: "/demo/herdrmon", active: true, status: "working",
      tabs: [
        { id: "t0", name: "fix login", active: true },
        { id: "t1", name: "migrate db" },
        { id: "t2", name: "write docs" },
        { id: "t3", name: "triage" },
        { id: "t4", name: "build" },
        { id: "t5", name: "scratch" },
      ],
      town: "petalburg",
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
      g: { repo: "/demo/emerald-synth", top: "/demo/wt/synth/docs", name: "emerald-synth", branch: "docs/tracks", linked: true, ahead: 0, behind: 0, dirty: 0 },
      pr: { number: 11, title: "Old draft docs", state: "closed", checks: null, review: null } },

    // Simple space (no worktrees)
    { id: "d-hd", name: "hoenn-docs", folder: "/demo/hoenn-docs", active: false, status: "idle", tabs: [1], town: "littleroot",
      g: { repo: "/demo/hoenn-docs", top: "/demo/hoenn-docs", name: "hoenn-docs", branch: "main", linked: false, ahead: 0, behind: 0, dirty: 0 } },
  ];

  const all = entries.map((e) => ({
    id: e.id, name: e.name, folder: e.folder, active: e.active, status: e.status,
    tabs: e.tabs.map((i) => (typeof i === "object" ? i : { id: `${e.id}-t${i}` })),
  }));
  const map = {};
  const git = {};
  const prs = {};
  for (const e of entries) {
    const t = town(e.town);
    map[e.id] = e.g.linked ? { ...t, sub: e.name } : t;
    git[e.folder] = e.g;
    if (e.pr) prs[e.folder] = e.pr;
  }
  return (_demoSpacesCache[X.key] = { all, map, git, prFor: (where) => prs[where] ?? null });
}
