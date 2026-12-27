// Host-free evolution rules. Callers supply the clock and own all persistence and rendering.
import { BRANCH_EVOLUTIONS, monLabel } from "./editions/pokedex.js";
import { pick } from "./shiny.js";

export const START_LEVEL = 5;
export const LEVELS_KEY = "herdrmon.levels";
export const EVOLVING_KEY = "herdrmon.evolving";
export const EVERSTONE_KEY = "herdrmon.everstone";
export const EVO_DEMO_KEY = "herdrmon.evolutionDemo";
export const EVO_LEAD_MS = 5000;
export const EVO_WHITEN_AT = 950;
export const EVO_MORPH_AT = 1780;
export const EVO_HOLDS = Object.freeze([
  ...Array(3).fill(260), ...Array(3).fill(180), ...Array(4).fill(110), ...Array(6).fill(60), ...Array(10).fill(40),
]);
export const EVO_FLASH_AT = EVO_MORPH_AT + EVO_HOLDS.reduce((sum, hold) => sum + hold, 0);
export const EVO_REVEAL_AT = 4520;
export const EVO_BURST_END = 5020;
export const EVO_TOTAL_MS = 6500;
export const EVO_CANCEL_MS = 2200;
const FRAME_MS = 40;
const clamp = (n) => Math.min(1, Math.max(0, n));

export function speciesAt(line, level) {
  if (!Array.isArray(line) || !line.length) return "kecleon";
  let species = line[0];
  for (let i = 1; i + 1 < line.length; i += 2) if (level >= line[i]) species = line[i + 1];
  return species;
}

/** Species that start an evolution line, or stand alone: the pool for the Sprites "Random" choice. */
export function firstStages(evolutions, species) {
  const later = new Set([...BRANCH_EVOLUTIONS,
    ...Object.values(evolutions ?? {}).flatMap((line) => line.filter((_, i) => i > 0 && i % 2 === 0))]);
  return species.filter((s) => !later.has(s));
}

/** One first-stage line from `bases`, fixed per terminal address so a session keeps its Pokémon. */
export function randomLine(evolutions, bases, address) {
  if (!bases.length || !address) return null;
  const base = pick(bases, `partner:${address}`);
  return evolutions?.[base] ?? [base];
}

export const evolutionLineKey = (line) => JSON.stringify(line);
const record = (value) => value && typeof value === "object" && !Array.isArray(value);
const entriesOf = (value) => value?.version === 1 && record(value.entries) ? value.entries : {};
const validKey = (value) => typeof value === "string" && value.length > 0;
const hasIdentity = (entry) => record(entry) && validKey(entry.partnerKey) && validKey(entry.lineKey);
const isEverstone = (entry) => hasIdentity(entry) && validKey(entry.species) && entry.evolve === false && Number.isFinite(entry.at);
const isEvolution = (entry) => hasIdentity(entry) && validKey(entry.from) && validKey(entry.to) && entry.from !== entry.to
  && Number.isInteger(entry.fromLevel) && Number.isFinite(entry.at)
  && (entry.cancelledAt == null || (Number.isFinite(entry.cancelledAt) && entry.cancelledAt >= entry.at && entry.cancelledAt < entry.at + EVO_REVEAL_AT));
export const evolutionEntries = (value) => Object.fromEntries(Object.entries(entriesOf(value)).filter(([, entry]) => isEvolution(entry)));
export const everstoneEntries = (value) => Object.fromEntries(Object.entries(entriesOf(value)).filter(([, entry]) => isEverstone(entry)));
export const evolutionState = (entries) => Object.keys(entries).length ? { version: 1, entries } : null;

const sameLine = (entry, partner) => !!entry && !partner?.customFile && Array.isArray(partner?.line)
  && entry.partnerKey === partner.partnerKey && entry.lineKey === evolutionLineKey(partner.line);

export function everstoneFor(entry, partner, level) {
  return isEverstone(entry) && sameLine(entry, partner) && partner.line.includes(entry.species)
    && partner.species === speciesAt(partner.line, level) ? entry : null;
}

export function detectEvolution(partner, fromLevel, level, now) {
  if (partner?.customFile || partner?.evolveStopped || !Array.isArray(partner?.line)
    || !validKey(partner.partnerKey) || !Number.isInteger(fromLevel) || level <= fromLevel) return null;
  const { line, partnerKey } = partner;
  const from = speciesAt(line, fromLevel), to = speciesAt(line, level);
  return from === to ? null : { from, to, fromLevel, partnerKey, lineKey: evolutionLineKey(line), at: now + EVO_LEAD_MS };
}

/**
 * One level for each agent in `people` that finished a task since the last call. `seen` (address → last
 * raw status) belongs to the caller and is updated here. `levels` and `evolving` are the stored values;
 * each comes back only when it must be written, and `evolving` must be written first.
 */
export function awardLevels(people, seen, { levels, evolving, animated, now }) {
  const next = { ...levels }, existing = evolutionEntries(evolving);
  const entries = Object.fromEntries(Object.entries(existing).filter(([, entry]) => animated && now < evolutionExpiry(entry)));
  let leveled = false, evoChanged = Object.keys(entries).length !== Object.keys(existing).length;
  for (const p of people) {
    if (p.kind !== "agent") { delete seen[p.address]; continue; }
    const was = seen[p.address], raw = p.rawStatus ?? p.status;
    seen[p.address] = raw;
    if (was !== "working" || (raw !== "done" && raw !== "idle")) continue;
    const before = next[p.address] ?? START_LEVEL, after = before + 1;
    next[p.address] = after;
    leveled = true;
    const evolution = animated ? detectEvolution(p, before, after, now) : null;
    if (evolution) { entries[p.address] = evolution; evoChanged = true; }
  }
  return { ...(evoChanged ? { evolving: evolutionState(entries) } : {}), ...(leveled ? { levels: next } : {}) };
}

export const evolutionExpiry = (entry) => entry.cancelledAt == null ? entry.at + EVO_TOTAL_MS : entry.cancelledAt + EVO_CANCEL_MS;
export const evolutionToken = (entry) => JSON.stringify([entry.at, entry.partnerKey, entry.lineKey, entry.fromLevel, entry.from, entry.to]);

export function evolutionPhase(ms) {
  if (ms < 0) return "lead";
  if (ms < EVO_WHITEN_AT) return "intro";
  if (ms < EVO_MORPH_AT) return "whiten";
  if (ms < EVO_FLASH_AT) return "morph";
  if (ms < EVO_REVEAL_AT) return "flash";
  if (ms < EVO_TOTAL_MS) return "reveal";
  return "done";
}

export function evolutionDisplay(entry, partner, level, now) {
  if (!isEvolution(entry) || !sameLine(entry, partner) || entry.fromLevel >= level
    || entry.from !== speciesAt(partner.line, entry.fromLevel) || entry.to !== speciesAt(partner.line, level)
    || now < (entry.cancelledAt ?? entry.at - EVO_LEAD_MS) || now >= evolutionExpiry(entry)) return null;
  const elapsed = now - entry.at;
  const phase = entry.cancelledAt == null ? evolutionPhase(elapsed) : "cancelled";
  return { ...entry, token: evolutionToken(entry), elapsed, phase };
}

export const evolutionIsActive = (phase) => phase === "intro" || phase === "whiten" || phase === "morph" || phase === "flash";
export const evolutionIsStationary = (display) => !!display && (evolutionIsActive(display.phase) || display.phase === "reveal");
export const evolutionVisualSpecies = (display) => display.phase === "reveal" || display.phase === "done" ? display.to : display.from;

export function cancelEvolution(entry, now) {
  if (!isEvolution(entry) || entry.cancelledAt != null || !evolutionIsActive(evolutionPhase(now - entry.at))) return null;
  return {
    evolution: { ...entry, cancelledAt: now },
    everstone: { species: entry.from, partnerKey: entry.partnerKey, lineKey: entry.lineKey, evolve: false, at: now },
  };
}

const SIXTH_TURN = Math.PI / 3;
function orbit(ms, burst = false) {
  const u = burst ? clamp((ms - EVO_REVEAL_AT) / (EVO_BURST_END - EVO_REVEAL_AT))
    : clamp((ms - EVO_WHITEN_AT) / (EVO_FLASH_AT - EVO_WHITEN_AT));
  const radius = burst ? 4 + 19 * u : 15 - 9 * u;
  const angle = burst ? 0.3 : 2 * Math.PI * (u + 4 * u * u);
  return Array.from({ length: 6 }, (_, index) => {
    const theta = angle + index * SIXTH_TURN;
    return {
      dx: Math.cos(theta) * radius,
      dy: Math.sin(theta) * radius * (burst ? 0.75 : 0.52) - (burst ? 5 * u : 8 * Math.sin(Math.PI * u)),
      size: (index % 2 ? 2 : 3) + (burst ? 2 * (1 - u) : u),
      opacity: burst ? 1 - u : (0.25 + 0.75 * clamp(u * 8)) * (0.75 + 0.25 * Math.sin(theta)),
    };
  });
}

export function evolutionFrame(ms) {
  const phase = evolutionPhase(ms);
  let sprite = phase === "reveal" || phase === "done" || phase === "flash" ? "to" : "from";
  let white = 0, flash = 0, particles = [], nextAt = null;
  if (phase === "lead") nextAt = 0;
  if (phase === "intro") nextAt = EVO_WHITEN_AT;
  if (phase === "whiten") {
    white = clamp((ms - EVO_WHITEN_AT) / 260);
    particles = orbit(ms);
    nextAt = Math.min(ms + FRAME_MS, EVO_MORPH_AT);
  }
  if (phase === "morph") {
    let end = EVO_MORPH_AT;
    for (const [i, hold] of EVO_HOLDS.entries()) {
      end += hold;
      if (ms < end) { sprite = i % 2 ? "to" : "from"; break; }
    }
    white = 1;
    particles = orbit(ms);
    nextAt = Math.min(ms + FRAME_MS, end);
  }
  if (phase === "flash") {
    white = 1;
    flash = 1 - 0.5 * (EVO_REVEAL_AT - ms) / (EVO_REVEAL_AT - EVO_FLASH_AT);
    nextAt = Math.min(ms + FRAME_MS, EVO_REVEAL_AT);
  }
  if (phase === "reveal") {
    particles = ms < EVO_BURST_END ? orbit(ms, true) : [];
    nextAt = ms < EVO_BURST_END ? Math.min(ms + FRAME_MS, EVO_BURST_END) : EVO_TOTAL_MS;
  }
  return { phase, sprite, white, flash, particles, nextAt };
}

export function evolutionDeadline(entry, now, coarse = false) {
  if (now >= evolutionExpiry(entry)) return null;
  if (entry.cancelledAt != null) return coarse ? null : evolutionExpiry(entry);
  if (coarse) return entry.at + [EVO_FLASH_AT, EVO_REVEAL_AT, EVO_TOTAL_MS].find((offset) => entry.at + offset > now);
  const nextAt = evolutionFrame(now - entry.at).nextAt;
  return nextAt == null ? null : entry.at + nextAt;
}

export function evolutionWake(people, now, coarse = false) {
  let deadline = Infinity;
  const tokens = [];
  for (const { address, evoDisplay } of people) {
    if (!evoDisplay) continue;
    const due = evolutionDeadline(evoDisplay, now, coarse);
    if (due == null) continue;
    deadline = Math.min(deadline, due);
    tokens.push([address, evoDisplay.token, evoDisplay.cancelledAt ?? null]);
  }
  return tokens.length ? { wakeToken: JSON.stringify(tokens.sort()), deadline, nextDelay: Math.max(1, Math.ceil(deadline - now)) } : null;
}

const name = (species) => monLabel(species).toUpperCase();
const joinNames = (names) => names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;

// Each same-tick group shares a start. Stagger reveals in readable windows; larger groups put
// multiple congratulations in each window instead of flashing one species for a few frames.
export function evolutionNotice(people, now) {
  const visible = people.filter(({ evoDisplay: e }) => e && e.at <= now && now < evolutionExpiry(e))
    .sort((a, b) => a.evoDisplay.at - b.evoDisplay.at || String(a.address).localeCompare(String(b.address)));
  const stopped = visible.filter((p) => p.evoDisplay.cancelledAt != null);
  const running = visible.filter((p) => p.evoDisplay.cancelledAt == null);
  const active = running.filter((p) => now < p.evoDisplay.at + EVO_REVEAL_AT);
  const reveal = running.filter((p) => now >= p.evoDisplay.at + EVO_REVEAL_AT);
  const lines = [...new Set(stopped.map((p) => `Huh? ${name(p.evoDisplay.from)} stopped evolving!`))];
  let until = Math.min(...stopped.map((p) => evolutionExpiry(p.evoDisplay)));
  if (reveal.length) {
    const at = reveal[0].evoDisplay.at, group = reveal.filter((p) => p.evoDisplay.at === at);
    const announcements = [...new Set(group.map(({ evoDisplay: { from, to } }) =>
      `Congratulations! Your ${name(from)} evolved into ${name(to)}!`))];
    const slots = Math.min(announcements.length, 2), start = at + EVO_REVEAL_AT;
    const window = (EVO_TOTAL_MS - EVO_REVEAL_AT) / slots;
    const index = Math.min(slots - 1, Math.floor((now - start) / window));
    lines.push(...announcements.filter((_text, i) => i % slots === index));
    until = Math.min(until, Math.ceil(start + window * (index + 1)));
  } else if (active.length && !stopped.length) {
    const { at } = active[0].evoDisplay;
    const group = active.filter((p) => p.evoDisplay.at === at);
    lines.push(`What? ${joinNames(group.map((p) => name(p.evoDisplay.from)))} ${group.length === 1 ? "is" : "are"} evolving!`);
    until = at + EVO_REVEAL_AT;
  }
  return lines.length ? { text: lines.join("\n"), active, until } : null;
}

export function evoNextDelay(people, now) {
  const wake = evolutionWake(people, now);
  const notice = evolutionNotice(people, now);
  const deadline = Math.min(wake?.deadline ?? Infinity, notice?.until ?? Infinity);
  return Number.isFinite(deadline) ? Math.max(1, Math.ceil(deadline - now)) : null;
}
