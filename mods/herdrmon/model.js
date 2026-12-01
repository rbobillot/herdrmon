// Who is who: Herdr's spaces, agents, shells and sub-agents, cast as Hoenn's towns, trainers and
// Pokémon. Every role reads the same cast, so the party, the overworld and the pane headers agree.
//
//   space      → a town (the first space seen gets the first free town, and keeps it)
//   agent      → a trainer with a partner Pokémon; the partner's species comes from the program
//                and evolves with the agent's level (one level per finished task, from Lv. 5)
//   sub-agent  → another Pokémon of that trainer, sent out of its ball
//   shell      → a townsperson, dressed for what runs in it (a hiker builds, a scientist tests…)

import { agents, machines, panes, spaces, terminals, shared, setShared } from "herdr";
import { hash, pick } from "./kit.js";
import { assignTowns, whereOf } from "./spaces.js";

export const START_LEVEL = 5;

// What a card says first: the tab's name if someone named it, else the pane's, else the terminal's
// title (agents set it to their task) without its leading spinner or symbol, else the folder.
const label = (tab, paneName, title, cwd) => {
  if (tab?.named) return tab.name;
  const t = String(title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return paneName || t || (cwd ? cwd.split("/").filter(Boolean).pop() : "") || `Tab ${tab?.index ?? ""}`;
};
export const levels = () => shared("herdrmon.levels") ?? {};

/** The species a partner line has reached at `lv`: ["torchic", 16, "combusken", 36, "blaziken"]. */
export function speciesAt(line, lv) {
  let s = line[0];
  for (let i = 1; i + 1 < line.length; i += 2) if (lv >= line[i]) s = line[i + 1];
  return s;
}

export const lineOf = (X, program, app) =>
  X.partners[program?.key] ?? X.partners[String(app ?? "").replace(/-code$/, "")] ?? X.partners.agent;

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
    const line = lineOf(X, a.program, a.app), level = lv[a.address] ?? START_LEVEL;
    people.push({
      kind: "agent", address: a.address, pane: a.pane, space: a.space, tab: a.tab, tabName: label(tabs[a.tab], a.pane_name, a.title, cwd[a.pane]),
      status: a.status, focused: a.focused, name: a.pane_name ?? a.program?.name ?? "Agent", program: a.program,
      trainer: pick(X.trainers, a.address), line, level, species: speciesAt(line, level), subs: [],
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
    const line = lineOf(X, program, null);
    return {
      kind, address: `demo${i}`, pane: `p${i}`, space: "demo", tab: `t${i}`, tabName: tab, status, focused: i === 0, name: program.name, program,
      trainer: kind === "agent" ? X.trainers[i % X.trainers.length] : jobOf(X, program) ?? X.townsfolk[i % X.townsfolk.length],
      line, level, species: speciesAt(line, level), subs: subs.map((s, j) => ({ address: `demo${i}-${j}`, status: s, species: X.party[(i * 7 + j * 5) % X.party.length], name: "" })),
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
