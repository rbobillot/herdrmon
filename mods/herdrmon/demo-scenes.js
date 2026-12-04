// Deterministic, privacy-safe cast variants used only by the screenshot/demo layout.
// They exercise the production scene resolver without reading or relabelling live terminals.

export const DEMO_SCENE_IDS = Object.freeze(["gym", "center", "house", "arena", "legends"]);
export const SOOTOPOLIS_DEMO_KEY = "herdrmon.sootopolisDemo";

export const sootopolisDemoPlaying = (cmd, ignoredToken) =>
  cmd?.action === "play" && typeof cmd.token === "string" && cmd.token !== ignoredToken;

export const SOOTOPOLIS_DEMO_TIMING = Object.freeze({
  tickMs: 420,
  duelTicks: 12,
  rayTicks: 6,
  totalMs: 18 * 420,
  reducedDuelMs: 2400,
  reducedTotalMs: 4800,
});

export function sootopolisDemoStage({ elapsedMs = 0, animated = true } = {}) {
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  if (!animated) {
    if (elapsed >= SOOTOPOLIS_DEMO_TIMING.reducedTotalMs) {
      return { active: false, phase: "done", tick: 12, forceRay: true, finished: true };
    }
    const phase = elapsed >= SOOTOPOLIS_DEMO_TIMING.reducedDuelMs ? "ray" : "duel";
    return {
      active: true,
      phase,
      tick: phase === "ray" ? 12 : 0,
      forceRay: phase === "ray",
      finished: false,
    };
  }
  if (elapsed >= SOOTOPOLIS_DEMO_TIMING.totalMs) {
    return { active: false, phase: "done", tick: 15, forceRay: true, finished: true };
  }
  const rawTick = Math.floor(elapsed / SOOTOPOLIS_DEMO_TIMING.tickMs);
  const phase = rawTick >= SOOTOPOLIS_DEMO_TIMING.duelTicks ? "ray" : "duel";
  const tick = phase === "ray" ? Math.min(15, rawTick) : rawTick;
  return {
    active: true,
    phase,
    tick,
    forceRay: phase === "ray",
    finished: false,
  };
}

export function normalizeDemoScene(value) {
  const scene = String(value ?? "").toLowerCase();
  return DEMO_SCENE_IDS.includes(scene) ? scene : null;
}

export function demoCacheKey(edition, scene) {
  return `${edition}:${normalizeDemoScene(scene) ?? "town"}`;
}

const cloneCast = (people) => people.map((person) => ({
  ...person,
  labels: { ...(person.labels ?? {}) },
  subs: (person.subs ?? []).map((sub) => ({ ...sub, labels: { ...(sub.labels ?? {}) } })),
}));

const setLabel = (actor, key, value) => {
  actor.labels = { ...(actor.labels ?? {}), [key]: value };
};

/** Return a cloned demo cast configured to resolve one production activity scene. */
export function demoSceneCast(people, value) {
  const scene = normalizeDemoScene(value);
  if (!scene) return people;

  const cast = cloneCast(people);
  const focused = cast.find((person) => person.kind === "agent" && person.focused)
    ?? cast.find((person) => person.kind === "agent");
  if (!focused) return cast;

  focused.status = "working";
  focused.tabName = {
    gym: "battle Gym Leader",
    center: "compact context",
    house: "take a rest",
    arena: "architecture review",
    legends: "resolve review debate",
  }[scene];
  focused.title = focused.tabName;

  if (scene === "gym" || scene === "center") {
    setLabel(focused, "herdrmon.scene", scene);
    if (scene === "center") setLabel(focused, "herdrmon.activity", "compact");
    return cast;
  }

  if (scene === "house") {
    focused.status = "idle";
    setLabel(focused, "herdrmon.activity", "rest");
    for (const sub of focused.subs) sub.status = "idle";
    return cast;
  }

  const [first, second, third] = cast.filter((person) => person.kind === "agent" && person.address !== focused.address);
  if (!first || !second) return cast;
  first.status = "working";
  second.status = "working";
  setLabel(focused, "herdrmon.interaction", scene === "arena" ? "propose:demo" : "challenge:demo");
  setLabel(first, "herdrmon.interaction", "challenge:demo");
  if (scene === "legends") {
    setLabel(second, "herdrmon.interaction", "arbitrate:demo");
  } else {
    setLabel(second, "herdrmon.interaction", "challenge:demo");
    if (third) {
      third.status = "working";
      setLabel(third, "herdrmon.interaction", "arbitrate:demo");
    }
  }
  return cast;
}
