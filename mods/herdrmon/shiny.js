// Deterministic shiny rolls and FNV-1a string hashing (pure JS so node --test can import it directly).

export const SHINY_ODDS = 128;

export function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const pick = (list, key) => list[hash(key) % list.length];

/** Deterministic 1-in-`odds` shiny roll for `key` (`odds <= 0` disables shinies, `odds === 1` forces all shiny). */
export function isShiny(key, odds = SHINY_ODDS) {
  const n = Math.floor(Number(odds));
  if (!Number.isFinite(n) || n <= 0) return false;
  if (n === 1) return true;
  return (hash(`shiny:${key}`) % n) === 0;
}
