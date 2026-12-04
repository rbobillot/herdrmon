// Gen 3 shiny evaluation, legacy shiny migration, and stable FNV-1a selection.

export const SHINY_ODDS = 128;

export function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const pick = (list, key) => list[hash(key) % list.length];

/** Legacy 1-in-`odds` address hash. New appearances use isShinyPid. */
export function isShiny(key, odds = SHINY_ODDS) {
  const n = Math.floor(Number(odds));
  if (!Number.isFinite(n) || n <= 0) return false;
  if (n === 1) return true;
  return (hash(`shiny:${key}`) % n) === 0;
}

export function shinyOddsOf(raw) {
  if (raw == null) return SHINY_ODDS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : SHINY_ODDS;
}

export function shinyThreshold(odds) {
  const n = Number(odds);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 1) return 65536;
  return Math.max(1, Math.min(65536, Math.round(65536 / n)));
}

export function isShinyPid(pid, tid, sid, odds = SHINY_ODDS) {
  const value = (tid ^ sid ^ (pid >>> 16) ^ (pid & 0xFFFF)) & 0xFFFF;
  return value < shinyThreshold(odds);
}

export const trainerId = (spaceKey) => hash(`tid:${spaceKey}`) & 0xFFFF;

export function trainerIds(spaceKey, salt) {
  return {
    tid: trainerId(spaceKey),
    sid: hash(`sid:${salt}:${spaceKey}`) >>> 16,
  };
}
