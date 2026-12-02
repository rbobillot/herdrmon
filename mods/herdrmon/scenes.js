// Pure activity/interaction resolver. It classifies metadata only, never terminal output.

export const SCENE_IDS = Object.freeze(["town", "route", "gym", "center", "lab", "mart", "arena", "legends"]);

const SCENE_SET = new Set(SCENE_IDS);
const TOKENS = {
  gym: ["test", "tests", "testing", "ci", "review", "verify", "verification", "lint", "check"],
  center: ["compact", "compaction", "recover", "recovery", "heal", "retry", "error", "failure", "failed"],
  lab: ["read", "search", "research", "investigate", "investigation", "explore", "plan"],
  mart: ["install", "setup", "configure", "configuration", "dependency", "dependencies", "package", "upgrade"],
};
const CHALLENGER_RE = /\b(reviewer|critic|challenger|opponent)\b/i;
const ARBITER_RE = /\b(arbiter|judge|referee|tie[- ]?breaker)\b/i;

const labelsOf = (person) => person?.labels && typeof person.labels === "object" ? person.labels : {};
const wordsOf = (value) => String(value ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function activitySignal(person) {
  const explicit = String(labelsOf(person)["herdrmon.activity"] ?? "").trim().toLowerCase();
  const words = new Set([
    ...wordsOf(explicit),
    ...wordsOf(person?.title),
    ...wordsOf(person?.tabName),
    ...wordsOf(person?.paneName),
    ...wordsOf(person?.name),
  ]);
  for (const [activity, tokens] of Object.entries(TOKENS)) {
    if (tokens.some((token) => words.has(token))) return activity;
  }
  return null;
}

export function sceneForPerson(person) {
  const explicit = String(labelsOf(person)["herdrmon.scene"] ?? "").trim().toLowerCase();
  if (SCENE_SET.has(explicit)) return explicit;
  return activitySignal(person) ?? "town";
}

export function parseInteraction(value) {
  const match = String(value ?? "").trim().toLowerCase().match(/^(challenge|arbitrate):([a-z0-9._-]{1,64})$/);
  return match ? { role: match[1], group: match[2] } : null;
}

function fallbackInteraction(person, group) {
  const name = `${person?.name ?? ""} ${person?.title ?? ""}`.trim();
  if (CHALLENGER_RE.test(name)) return { role: "challenge", group };
  if (ARBITER_RE.test(name)) return { role: "arbitrate", group };
  return null;
}

function actorsOf(regionCast) {
  const actors = [];
  for (const person of regionCast ?? []) {
    const explicit = parseInteraction(labelsOf(person)["herdrmon.interaction"]);
    actors.push({ person, parent: null, interaction: explicit });
    for (const sub of person.subs ?? []) {
      const subExplicit = parseInteraction(labelsOf(sub)["herdrmon.interaction"]);
      actors.push({
        person: { ...sub, parent: person.address, space: person.space },
        parent: person,
        interaction: subExplicit ?? fallbackInteraction(sub, `parent:${person.address}`),
      });
    }
  }
  return actors;
}

export function bindSceneParticipants(regionCast, focusedAddress) {
  const actors = actorsOf(regionCast);
  const focused = actors.find((actor) => actor.person.address === focusedAddress)
    ?? actors.find((actor) => actor.parent?.address === focusedAddress && actor.interaction);
  if (!focused) return null;
  const group = focused.interaction?.group
    ?? actors.find((actor) => actor.parent?.address === focusedAddress && actor.interaction)?.interaction?.group;
  if (!group) return null;
  const grouped = actors.filter((actor) => actor.interaction?.group === group);
  const challengers = grouped.filter((actor) => actor.interaction.role === "challenge").map((actor) => actor.person);
  const arbitrators = grouped.filter((actor) => actor.interaction.role === "arbitrate").map((actor) => actor.person);
  return { group, challengers, arbitrators, participants: grouped.map((actor) => actor.person) };
}

export function resolveScene(regionCast, { focusedAddress = null } = {}) {
  const focused = (regionCast ?? []).find((person) => person.address === focusedAddress) ?? null;
  const binding = bindSceneParticipants(regionCast, focusedAddress);
  if (binding?.challengers.length >= 3) {
    return { id: "arena", locationKey: "arena", reason: "interaction", ...binding };
  }
  if (binding?.challengers.length >= 2 && binding.arbitrators.length >= 1) {
    return { id: "legends", locationKey: "legends", reason: "interaction", ...binding };
  }
  const id = focused ? sceneForPerson(focused) : "town";
  return {
    id,
    locationKey: id === "town" ? null : id,
    reason: id === "town" ? "town" : (labelsOf(focused)["herdrmon.scene"] ? "explicit" : "activity"),
    challengers: [],
    arbitrators: [],
    participants: focused ? [focused] : [],
  };
}

export function sceneTransitionMode(previous, next) {
  if (previous
    && next
    && previous.spaceId === next.spaceId
    && previous.mapKey === next.mapKey) return "same";
  return previous?.interior || next?.interior ? "door" : "fly";
}
