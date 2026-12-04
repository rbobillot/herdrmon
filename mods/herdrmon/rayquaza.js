// The regional sky scheduler counts eligible visible time, not wall-clock time.
import { shinyOfPid } from "./rolls.js";

export const SKY_FLIGHT_KEY = "herdrmon.skyFlight";
export const AFTER_WORK_KEY = "herdrmon.rayquazaAfterWork";
export const MIN_GAP_MS = 20 * 60_000;
export const MAX_GAP_MS = 60 * 60_000;
export const MAX_TICK_MS = 1000;
export const FLIGHT_START_WINDOW_MS = 2500;
export const FLIGHT_MS = 7000;

/** Uniform 20–60 minutes (mean 40): about 1–2 flyovers per visible hour. */
export const drawGapMs = (draw16) =>
  MIN_GAP_MS + Math.floor(draw16 * (MAX_GAP_MS - MIN_GAP_MS) / 0x10000);

export function tickSky(state, now, eligible, drawGap) {
  const { lastAt, remainingMs } = state;
  const delta = Math.max(0, Math.min(now - (lastAt ?? now), MAX_TICK_MS));
  const remaining = !eligible ? remainingMs
    : remainingMs == null ? drawGap() : Math.max(0, remainingMs - (state.eligible === false ? 0 : delta));
  return { lastAt: now, remainingMs: remaining, eligible, due: eligible && remaining === 0 };
}

export function cooldownSky(state, now) {
  return { lastAt: now, remainingMs: Math.max(state.remainingMs ?? 0, MIN_GAP_MS), due: false };
}

export function makeFlight({ now, pid, frame, spaceKey, weatherKind }) {
  return { token: `${now}:${frame}`, at: now, pid, frame, spaceKey, weatherKind };
}

export function flightToShow(f, { now, lastToken, bootAt }) {
  const age = now - f?.at;
  return typeof f?.token === "string" && f.token !== lastToken && f.at >= bootAt
    && age >= 0 && age < FLIGHT_START_WINDOW_MS ? f : null;
}

export const flightShiny = (f, rolls, odds) => shinyOfPid(f.pid, f.spaceKey, rolls.salt, odds);

export function rayquazaMessage(shiny, weatherKind) {
  if (shiny) return "A shiny RAYQUAZA flew across the sky!";
  return weatherKind !== "clear" ? "RAYQUAZA flew across the sky. The weather cleared!"
    : "RAYQUAZA flew across the sky!";
}

export const afterWorkDue = (enabled, wasBusy, { working, blocked }) =>
  enabled && wasBusy && working === 0 && blocked === 0;
