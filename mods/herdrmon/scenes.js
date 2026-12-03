// Pure activity/interaction resolver. It classifies metadata only, never terminal output.

export const SCENE_IDS = Object.freeze(["town", "route", "gym", "center", "house", "lab", "mart", "arena", "legends"]);

const SCENE_SET = new Set(SCENE_IDS);
const ACTIVITIES = Object.freeze([
  { id: "house", explicit: ["idle", "rest", "sleep", "cooldown"], fallback: ["rest", "sleep", "cooldown"] },
  { id: "gym", explicit: ["test", "tests", "testing", "ci", "review", "verify", "verification", "lint", "check"] },
  { id: "center", explicit: ["compact", "compaction", "recover", "recovery", "heal", "retry", "error", "failure", "failed"] },
  { id: "lab", explicit: ["read", "search", "research", "investigate", "investigation", "explore", "plan"] },
  { id: "mart", explicit: ["install", "setup", "configure", "configuration", "dependency", "dependencies", "package", "upgrade"] },
]);
const CHALLENGER_RE = /\b(reviewer|critic|challenger|opponent)\b/i;
const ARBITER_RE = /\b(arbiter|judge|referee|tie[- ]?breaker)\b/i;

const labelsOf = (person) => person?.labels && typeof person.labels === "object" ? person.labels : {};
const wordsOf = (value) => String(value ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function cueFor(id, words, defaultCue = true) {
  if (id === "center") {
    if (["compact", "compaction"].some((word) => words.has(word))) return "compaction";
    if (["error", "failure", "failed"].some((word) => words.has(word))) return "failure";
    if (["recover", "recovery", "heal", "retry"].some((word) => words.has(word))) return "recovery";
    return defaultCue ? "recovery" : null;
  }
  if (id === "gym") return "verification";
  if (id === "house") return "rest";
  if (id === "lab") return "research";
  if (id === "mart") return "configuration";
  return null;
}

function activityFor(person) {
  const explicitWords = new Set(wordsOf(labelsOf(person)["herdrmon.activity"]));
  for (const activity of ACTIVITIES) {
    if (activity.explicit.some((word) => explicitWords.has(word))) {
      return { id: activity.id, cue: cueFor(activity.id, explicitWords), source: "activity" };
    }
  }
  const fallbackWords = new Set([
    ...wordsOf(person?.title),
    ...wordsOf(person?.tabName),
    ...wordsOf(person?.paneName),
    ...wordsOf(person?.name),
  ]);
  for (const activity of ACTIVITIES) {
    const tokens = activity.fallback ?? activity.explicit;
    if (tokens.some((word) => fallbackWords.has(word))) {
      return { id: activity.id, cue: cueFor(activity.id, fallbackWords), source: "fallback" };
    }
  }
  return null;
}

export function activitySignal(person) {
  return activityFor(person)?.id ?? null;
}

export function sceneSignal(person) {
  const explicit = String(labelsOf(person)["herdrmon.scene"] ?? "").trim().toLowerCase();
  const explicitActivityWords = new Set(wordsOf(labelsOf(person)["herdrmon.activity"]));
  const activityWords = new Set([
    ...explicitActivityWords,
    ...wordsOf(person?.title),
    ...wordsOf(person?.tabName),
    ...wordsOf(person?.paneName),
    ...wordsOf(person?.name),
  ]);
  if (SCENE_SET.has(explicit)) {
    const activityCue = cueFor(explicit, explicitActivityWords, false);
    return { id: explicit, cue: activityCue ?? cueFor(explicit, activityWords), source: "explicit" };
  }
  return activityFor(person) ?? { id: "town", cue: null, source: "town" };
}

export function sceneForPerson(person) {
  return sceneSignal(person).id;
}

export function parseInteraction(value) {
  const match = String(value ?? "").trim().toLowerCase().match(/^(challenge|arbitrate):([a-z0-9._-]{1,64})$/);
  return match ? { role: match[1], group: match[2] } : null;
}

function fallbackInteraction(person, group) {
  if (person?.status !== "working") return null;
  const name = `${person?.name ?? ""} ${person?.title ?? ""}`.trim();
  if (CHALLENGER_RE.test(name)) return { role: "challenge", group };
  if (ARBITER_RE.test(name)) return { role: "arbitrate", group };
  return null;
}

function actorsOf(regionCast) {
  const actors = [];
  for (const person of regionCast ?? []) {
    const explicit = parseInteraction(labelsOf(person)["herdrmon.interaction"]);
    actors.push({
      person,
      address: person.address,
      rootAddress: person.address,
      source: "agent",
      role: explicit?.role ?? null,
      group: explicit?.group ?? null,
    });
    for (const sub of person.subs ?? []) {
      const subExplicit = parseInteraction(labelsOf(sub)["herdrmon.interaction"]);
      const interaction = subExplicit ?? fallbackInteraction(sub, `parent:${person.address}`);
      actors.push({
        person: { ...sub, parent: person.address, space: person.space },
        address: sub.address,
        rootAddress: person.address,
        source: "sub",
        role: interaction?.role ?? null,
        group: interaction?.group ?? null,
      });
    }
  }
  return actors.sort((a, b) => String(a.address).localeCompare(String(b.address)));
}

export function bindSceneParticipants(regionCast, focusedAddress) {
  const actors = actorsOf(regionCast);
  const focused = actors.find((actor) => actor.address === focusedAddress);
  if (!focused) return null;
  const focusedRoot = focused.rootAddress;
  const ownedGroups = [...new Set(actors
    .filter((actor) => actor.rootAddress === focusedRoot && actor.group)
    .map((actor) => actor.group))];
  const group = focused.group ?? (ownedGroups.length === 1 ? ownedGroups[0] : null);
  if (!group) return null;
  const grouped = actors.filter((actor) => actor.group === group);
  const challengers = grouped.filter((actor) => actor.role === "challenge");
  const arbitrators = grouped.filter((actor) => actor.role === "arbitrate");
  return { group, focusedRoot, challengers, arbitrators, participants: grouped };
}

export function resolveScene(regionCast, { focusedAddress = null } = {}) {
  const focused = (regionCast ?? []).find((person) => person.address === focusedAddress) ?? null;
  const signal = focused ? sceneSignal(focused) : { id: "town", cue: null, source: "town" };
  if (signal.source === "explicit") {
    return {
      ...signal,
      locationKey: signal.id === "town" ? null : signal.id,
      reason: "explicit",
      challengers: [],
      arbitrators: [],
      participants: focused ? [{
        person: focused,
        address: focused.address,
        rootAddress: focused.address,
        source: "agent",
        role: null,
        group: null,
      }] : [],
    };
  }
  const binding = bindSceneParticipants(regionCast, focusedAddress);
  if (binding?.challengers.length >= 3
    && binding.challengers.some((actor) => actor.rootAddress === binding.focusedRoot)) {
    return { id: "arena", cue: "challenge", source: "interaction", locationKey: "arena", reason: "interaction", ...binding };
  }
  if (binding?.challengers.length === 2 && binding.arbitrators.length === 1) {
    return { id: "legends", cue: "arbitration", source: "interaction", locationKey: "legends", reason: "interaction", ...binding };
  }
  return {
    ...signal,
    locationKey: signal.id === "town" ? null : signal.id,
    reason: signal.id === "town" ? "town" : signal.source,
    challengers: [],
    arbitrators: [],
    participants: focused ? [{
      person: focused,
      address: focused.address,
      rootAddress: focused.address,
      source: "agent",
      role: null,
      group: null,
    }] : [],
  };
}

export function resolveWorldView({ regionCast = [], focusedAddress = null, spaceId = null, flyDestination = null } = {}) {
  const resolved = resolveScene(regionCast, { focusedAddress });
  const visitingSootopolis = flyDestination?.kind === "sootopolis"
    && (!flyDestination.spaceId || !spaceId || flyDestination.spaceId === spaceId);
  if (visitingSootopolis && resolved.id !== "legends") {
    return {
      id: "sootopolis",
      cue: null,
      source: "fly",
      locationKey: "legends",
      reason: "fly",
      challengers: [],
      arbitrators: [],
      participants: resolved.participants,
      ambientSootopolis: true,
      suppressWeather: true,
    };
  }
  return {
    ...resolved,
    ambientSootopolis: false,
    suppressWeather: resolved.id === "legends",
  };
}

export function resolveWorldWeather(baseWeather, { ambientSootopolis = false, frame = null, interior = false, sceneMap = false } = {}) {
  if (ambientSootopolis) {
    return { kind: "clear", working: baseWeather?.working ?? 0, blocked: baseWeather?.blocked ?? 0, text: "", allowed: false };
  }
  const allowed = !frame?.suppressWeather && (!interior || !sceneMap);
  return {
    kind: baseWeather?.kind ?? "clear",
    working: baseWeather?.working ?? 0,
    blocked: baseWeather?.blocked ?? 0,
    text: baseWeather?.text ?? "",
    allowed,
  };
}

export function sceneTransitionMode(previous, next) {
  if (previous
    && next
    && previous.spaceId === next.spaceId
    && previous.mapKey === next.mapKey) return "same";
  return previous?.interior || next?.interior ? "door" : "fly";
}
