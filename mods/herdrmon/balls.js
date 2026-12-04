// Host-free Poké Ball selection, appearance tracking and keyframes.
import { machineOfAddress } from "./dialogue.js";
import { fieldPresentation } from "./field.js";
import { SURF_PARTNER_SCALE, SURF_RISE, surfPartnerOffset } from "./interactions.js";
import { hash } from "./shiny.js";

export const BALL_WEIGHTS = Object.freeze({
  poke: 32768, great: 14336, ultra: 8192,
  premier: 2048, net: 2048, dive: 2048,
  nest: 1024, repeat: 1024, timer: 1024, luxury: 1008, master: 16,
});
const buckets = Object.entries(BALL_WEIGHTS);
export const BALL_IN_MS = 500;
export const BALL_OUT_MS = 500;
export const BALL_WAIT_MS = 320;

export function ballFromDraw16(draw16) {
  for (const [ball, weight] of buckets) {
    if (draw16 < weight) return ball;
    draw16 -= weight;
  }
  return "poke";
}

export function ballOfEntry(rollKey, entry) {
  if (!entry || !rollKey) return null;
  if (Object.hasOwn(BALL_WEIGHTS, entry.ball)) return entry.ball;
  // Old entries need neither migration nor another RNG draw. Ignore the shiny flag and odds.
  return ballFromDraw16(hash(`ball:${rollKey}:${entry.pid ?? 0}`) >>> 16);
}

export const monBallId = (address) => `mon:${address}`;
export const koBallId = (address) => `ko:${address}`;
export const subBallId = (parent, address) => `sub:${parent}:${address}`;

export function ballSpotOf(spot, who, defaultScale = 2) {
  if (!spot || fieldPresentation(who, spot) !== "surf") return spot;
  const scale = spot.scale ?? defaultScale;
  const front = surfPartnerOffset(spot.face ?? "left", scale);
  return { ...spot, scale: SURF_PARTNER_SCALE * scale, waterScale: scale,
    offsetX: (spot.offsetX ?? 0) + front.x,
    offsetY: (spot.offsetY ?? 0) + front.y - (SURF_RISE + 16 * (1 - SURF_PARTNER_SCALE)) * scale };
}

// Keep placement separate from membership; a filter, full pasture, or scene
// can leave a live actor without a sprite. An override map supplies scene spots.
export function ballActorsOf(people, spots, { overrides, decorate = (_id, spot) => spot } = {}) {
  const actors = [];
  const add = (id, kind, address, who, spot, owner, root, index) => {
    spot = overrides ? overrides.get(id) : spot && decorate(id, spot, who, owner, root, index);
    actors.push({ id, kind, address, who, rollKey: who.rollKey ?? (kind === "ko" ? owner.rollKey : null),
      ball: who.ball ?? null, terminal: kind !== "sub" || who.kind === "terminal", spot: ballSpotOf(spot, who) ?? null });
  };
  for (const person of people) {
    const root = spots[person.address];
    if (person.kind === "agent") {
      add(monBallId(person.address), "mon", person.address, person, root, person, root);
      (person.subs ?? []).forEach((sub, i) =>
        add(subBallId(person.address, sub.address), "sub", sub.address, sub, root?.subSpots?.[i], person, root, i));
    } else if (person.ko) {
      add(koBallId(person.address), "ko", person.address, person.ko, root?.koSpot, person, root);
    }
  }
  return actors;
}

export function createBallState() {
  return { scope: null, surface: null, ready: new Set(), prev: new Map(), pending: new Map(), fx: new Map() };
}

const terminalKey = (actor) => actor.terminal ? actor.address : null;
const fallback = (actor) => ballOfEntry(actor.rollKey ?? actor.id, { pid: 0 });
const transfer = (actor, before) => actor && before && actor.id !== before.id
  && (actor.kind !== before.kind || actor.kind === "sub");
export const ballIsArriving = (state, id) => state.pending.has(id) || state.fx.get(id)?.kind === "in";

export function ballTickDelay(state, now, frameMs) {
  let delay = frameMs;
  for (const since of state.pending.values()) {
    const remaining = since + BALL_WAIT_MS - now;
    if (remaining > 0) delay = Math.min(delay, remaining);
  }
  return delay;
}

export function trackBallActors(previous, { enabled, scope, surface, actors, ready, now }) {
  if (!enabled) return createBallState();
  if (previous.scope !== scope) previous = createBallState();
  const sameSurface = previous.surface === surface;
  const fx = new Map(), pending = new Map(), prev = new Map(), current = new Map(), terminals = new Map();
  const beforeTerminals = new Map();
  const returning = new Map();
  const continuous = (actor) => ready.has(actor.machine) && previous.ready.has(actor.machine);

  for (const actor of actors) {
    const machine = machineOfAddress(actor.address);
    const terminal = terminalKey(actor);
    const next = { ...actor, machine };
    const other = terminal && terminals.get(terminal);
    // During a transient keep handoff, prefer the representation actually drawn.
    if (other) {
      const placed = !!next.spot, otherPlaced = !!other.spot;
      if (placed === otherPlaced ? !previous.prev.has(next.id) : otherPlaced) continue;
      current.delete(other.id);
    }
    if (terminal) terminals.set(terminal, next);
    current.set(actor.id, next);
  }
  for (const actor of previous.prev.values()) {
    const key = terminalKey(actor);
    if (key) beforeTerminals.set(key, actor);
  }
  for (const [id, effect] of previous.fx) {
    if (!sameSurface || !continuous(effect.actor)) continue;
    const live = current.get(id);
    if (effect.kind === "out") {
      const reappeared = live ?? terminals.get(terminalKey(effect.actor));
      if (now - effect.at >= BALL_OUT_MS) continue;
      if (reappeared) returning.set(reappeared.id, effect);
      else fx.set(id, effect);
    } else if (live?.spot && now - effect.at < BALL_IN_MS) {
      fx.set(id, { ...effect, actor: live, spot: live.spot });
    }
  }
  for (const actor of current.values()) {
    const { id, spot } = actor;
    const old = previous.prev.get(id);
    const ghost = returning.get(id);
    const related = beforeTerminals.get(terminalKey(actor)) ?? ghost?.actor;
    const handoff = transfer(actor, related) ? related : null;
    let ball = old?.ball ?? handoff?.ball ?? ghost?.ball ?? actor.ball;
    const start = () => {
      ball ??= fallback(actor);
      fx.set(id, { kind: "in", actor, spot, ball, at: now });
    };
    // Machine reconnects and new scopes are baselines. Only revival visibly
    // sends out across representations; fainting and terminal.keep hand off silently.
    const waiting = sameSurface ? previous.pending.get(id) : null;
    if (continuous(actor) && spot && actor.kind !== "ko") {
      if (waiting != null || (!old && (!handoff || (handoff.kind === "ko" && actor.kind === "mon")))) {
        const since = waiting ?? now;
        if (ball != null || now - since >= BALL_WAIT_MS) start();
        else pending.set(id, since);
      }
    }
    const visible = !!spot && !pending.has(id);
    // Once shown, retain this exact ball even if a slower Bar later fills the roll.
    prev.set(id, { ...actor, ball: ball ?? (visible ? fallback(actor) : null), visible });
  }
  for (const actor of previous.prev.values()) {
    const { id, spot } = actor;
    if (!sameSurface || !continuous(actor) || current.has(id) || !actor.visible || !spot
      || transfer(terminals.get(terminalKey(actor)), actor)) continue;
    fx.set(id, { kind: "out", actor, spot, ball: actor.ball, at: now });
  }
  return { scope, surface, ready: new Set(ready), prev, pending, fx };
}

/** Phase values in game pixels; the renderer supplies ground position and pixel scale. */
export function ballFxFrame(kind, ms) {
  const t = Math.max(0, ms);
  const f = { ball: null, opacity: 1, x: 0, y: 0, flash: 0, beam: 0, white: 0, size: 1, sprite: 0 };
  if (kind === "in") {
    if (t >= BALL_IN_MS) return { ...f, sprite: 1 };
    if (t < 160) {
      const u = t / 160;
      return { ...f, ball: "closed", x: -18 * (1 - u), y: -16 * (1 - u) - 48 * u * (1 - u) };
    }
    if (t < 200) return { ...f, ball: "half" };
    if (t < 250) return { ...f, ball: "open", flash: 1 - 0.6 * (t - 200) / 50 };
    if (t < 420) {
      const u = (t - 250) / 170;
      return { ...f, ball: "open", opacity: 1 - u, white: 1, size: 0.15 + 0.85 * u };
    }
    const u = (t - 420) / 80;
    return { ...f, white: 1 - u, sprite: u };
  }
  if (kind !== "out" || t >= BALL_OUT_MS) return f;
  if (t < 120) {
    const u = t / 120;
    return { ...f, ball: "open", beam: 1 - 0.4 * u, sprite: 1 - u, white: u };
  }
  if (t < 330) {
    const u = (t - 120) / 210;
    return { ...f, ball: "open", beam: 0.6 * (1 - u), white: 1, size: 1 - 0.9 * u };
  }
  if (t < 390) return { ...f, ball: "half" };
  if (t < 450) return { ...f, ball: "closed", x: Math.sin((t - 390) / 60 * Math.PI * 4) };
  return { ...f, ball: "closed", opacity: 1 - (t - 450) / 50 };
}
