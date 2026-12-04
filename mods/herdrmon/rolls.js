// Shared roll-state operations; storage and RNG advancement belong to Bar.
import { ballOfEntry } from "./balls.js";
import { hash, isShiny, isShinyPid, pick, shinyOddsOf, shinyThreshold, trainerIds } from "./shiny.js";

export const ROLLS_KEY = "herdrmon.rolls";
export const RNG_REPORT_KEY = "herdrmon.rngReport";
export const ROLLS_CAP = 512;

const record = (v) => v && typeof v === "object" && !Array.isArray(v);
const uint32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xFFFFFFFF;
export const agentRollKey = (address) => address ? `a:${address}` : null;
export const hookRollKey = (parent, subId) => parent && subId ? `h:${parent}:${subId}` : null;

export function spaceKeyOf(s) {
  if (!s) return null;
  if (s.id != null && s.id !== "") return String(s.id);
  const suffix = s.folder ? `f:${s.folder}` : s.name ? `n:${s.name}` : s.index != null ? `i:${s.index}` : null;
  return suffix ? `m:${s.machine || "local"}:${suffix}` : null;
}

export function readRolls(raw) {
  if (!record(raw) || (raw.version != null && raw.version !== 1)) raw = {};
  return {
    version: 1,
    salt: uint32(raw.salt) ? raw.salt : null,
    migrated: raw.migrated === true,
    entries: record(raw.entries) ? raw.entries : {},
    wild: {
      minute: Number.isSafeInteger(raw.wild?.minute) ? raw.wild.minute : null,
      by: record(raw.wild?.by) ? raw.wild.by : {},
    },
  };
}

/** Add previously unseen entries and keep any salt and migration already written. */
export function mergeRolls(cur, update = {}) {
  const salt = cur.salt ?? (uint32(update.salt) ? update.salt : null);
  const migrated = cur.migrated || update.migrated === true;
  let entries = cur.entries;
  for (const [k, entry] of Object.entries(update.entries ?? {})) {
    if (Object.hasOwn(entries, k)) continue;
    if (entries === cur.entries) entries = { ...entries };
    entries[k] = entry;
  }
  const wild = update.wild ?? cur.wild;
  return salt === cur.salt && migrated === cur.migrated && entries === cur.entries && wild === cur.wild
    ? cur : { ...cur, salt, migrated, entries, wild };
}

export function collectRollCandidates(people) {
  const live = new Map(), wild = new Map();
  const add = (map, key, space) => {
    if (key && !map.get(key)) map.set(key, space ?? null);
  };
  for (const p of people) {
    if (p.kind !== "agent" && !p.ko) continue;
    const key = p.rollKey ?? agentRollKey(p.address);
    add(live, key, p.spaceKey);
    if (p.kind !== "agent") continue;
    if (p.status === "working" || p.subs?.some((sub) => sub.status === "working")) add(wild, key, p.spaceKey);
    for (const sub of p.subs ?? []) {
      add(live, sub.rollKey, sub.spaceKey);
      if (sub.status === "working") add(wild, sub.rollKey, sub.spaceKey);
    }
  }
  return { live, wild };
}

export function legacyEntries(cur, live, levels, rawOdds, at) {
  // The old Number(null) default was zero: there are no old shiny hashes to save
  // unless the user explicitly configured the odds.
  if (cur.migrated || rawOdds == null) return {};
  const odds = shinyOddsOf(rawOdds);
  const entries = {};
  const add = (key, space = null) => {
    if (Object.hasOwn(cur.entries, key)) return;
    entries[key] = { legacy: true, shiny: isShiny(key.slice(2), odds), ...(space ? { space } : {}), at };
  };
  for (const [key, space] of live) if (key.startsWith("a:")) add(key, space);
  for (const address of Object.keys(levels ?? {})) {
    const key = agentRollKey(address);
    if (key && !Object.hasOwn(entries, key)) add(key);
  }
  return entries;
}

function machineOfRoll(key, entry) {
  const space = typeof entry?.space === "string" ? entry.space : null;
  if (space?.startsWith("m:")) {
    const machine = /^m:(.*?):[fni]:/.exec(space)?.[1];
    if (machine) return machine === "local" ? null : machine;
  }
  // Unresolved legacy entries still have a Herdr-qualified terminal address.
  const id = space ?? (key.startsWith("h:") ? key.slice(2).split(":")[0] : key.slice(2));
  const slash = id.indexOf("/");
  return slash < 0 ? null : id.slice(0, slash);
}

export function pruneRolls(cur, liveKeys, unavailable = new Set(), cap = ROLLS_CAP) {
  const keys = Object.keys(cur.entries);
  if (keys.length <= cap) return cur;
  const stale = keys.filter((key) => !liveKeys.has(key) && !unavailable.has(machineOfRoll(key, cur.entries[key])));
  if (!stale.length) return cur;
  stale.sort((a, b) => (cur.entries[a]?.at ?? 0) - (cur.entries[b]?.at ?? 0));
  const entries = { ...cur.entries };
  for (const key of stale.slice(0, keys.length - cap)) delete entries[key];
  return { ...cur, entries };
}

export function reconcileWild(cur, working, minute, draw) {
  // Never replay the old minute if the clock jumps backward.
  minute = Math.max(cur.minute ?? minute, minute);
  const carried = minute === cur.minute ? cur.by : {};
  let by = carried;
  for (const [key, space] of working) {
    if (!space || Object.hasOwn(carried, key)) continue;
    if (by === carried) by = { ...carried };
    by[key] = draw(space);
  }
  return by === carried ? cur : { minute, by };
}

export function shinyOfPid(pid, space, salt, odds) {
  if (!uint32(pid) || !space || salt == null) return false;
  const { tid, sid } = trainerIds(space, salt);
  return isShinyPid(pid, tid, sid, odds);
}

export function shinyOf(rolls, key, odds) {
  const entry = rolls.entries[key];
  if (!entry || !shinyThreshold(odds)) return false;
  if (entry.legacy === true) return entry.shiny === true;
  return shinyOfPid(entry.pid, entry.space, rolls.salt, odds);
}

export const ballOf = (rolls, key) => ballOfEntry(key, rolls.entries[key]);

export const encounterPoolAt = (land, map, target) => target?.terrain === "water" ? map?.waterWild : land;

export function wildEncounter(pool, rolls, person, odds, demo = false) {
  const land = Array.isArray(pool), slots = !land && pool?.slots;
  if (!(land ? pool.length : slots?.length)) return null;
  const speciesAt = (draw16) => {
    if (land) return pool[draw16 % pool.length];
    let remaining = draw16 % 100;
    for (const { species, rate } of slots) {
      remaining -= rate;
      if (remaining < 0) return species;
    }
    return null;
  };
  if (demo) {
    const key = `${person.address}:0`;
    const species = land ? pick(pool, key) : speciesAt(hash(key));
    return land || species ? { species, shiny: false } : null;
  }
  const entry = rolls.wild.by[person.rollKey];
  if (!entry || !Number.isInteger(entry.draw16) || entry.draw16 < 0 || entry.draw16 > 0xFFFF) return null;
  const species = speciesAt(entry.draw16);
  return land || species ? { species, shiny: shinyOfPid(entry.pid, entry.spaceKey, rolls.salt, odds) } : null;
}

export const formatTrainerId = (tid) => `ID No. ${tid != null ? String(tid).padStart(5, "0") : "—"}`;
export const formatRngPosition = ({ frame, seed }) => `Frame ${frame} · Seed 0x${seed.toString(16).toUpperCase().padStart(8, "0")}`;
export const formatRngReport = (report) => `${formatTrainerId(report.tid)} · ${formatRngPosition(report)}`;
