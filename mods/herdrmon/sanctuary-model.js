// Pure filtering, grouping, and keyboard navigation for Pokémon Sanctuary.

export const SANCTUARY_FILTERS = Object.freeze(["all", "blocked", "working"]);
export const SANCTUARY_GROUPS = Object.freeze(["none", "space", "town"]);

export const normalizeSanctuaryFilter = (value) => SANCTUARY_FILTERS.includes(value) ? value : "all";
export const normalizeSanctuaryGroup = (value) => SANCTUARY_GROUPS.includes(value) ? value : "none";

export function filterSanctuary(people, filter) {
  const selected = normalizeSanctuaryFilter(filter);
  if (selected === "all") return [...(people ?? [])];
  return (people ?? []).filter((person) => {
    const status = person.status === "error" ? "blocked" : person.status;
    return status === selected;
  });
}

export function groupSanctuary(people, grouping) {
  const selected = normalizeSanctuaryGroup(grouping);
  if (selected === "none") return [{ key: "all", label: "ALL POKéMON", people: [...(people ?? [])] }];
  const groups = new Map();
  for (const person of people ?? []) {
    const key = String(selected === "space" ? (person.spaceName ?? person.space ?? "SPACE") : (person.town ?? "HOENN"));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(person);
  }
  return [...groups].map(([key, members]) => ({ key, label: key, people: members }));
}

export function spatialNeighbor(currentAddress, direction, people, spots) {
  const current = spots?.[currentAddress];
  if (!current) return null;
  const vector = {
    left: [-1, 0],
    right: [1, 0],
    up: [0, -1],
    down: [0, 1],
  }[direction];
  if (!vector) return null;
  let best = null, bestScore = Infinity;
  for (const person of people ?? []) {
    if (person.address === currentAddress) continue;
    const spot = spots?.[person.address];
    if (!spot) continue;
    const dx = spot.x - current.x, dy = spot.y - current.y;
    const forward = dx * vector[0] + dy * vector[1];
    if (forward <= 0) continue;
    const side = Math.abs(dx * vector[1] - dy * vector[0]);
    const score = forward * forward + side * side * 2;
    if (score < bestScore || (score === bestScore && String(person.address) < String(best))) {
      best = person.address;
      bestScore = score;
    }
  }
  return best;
}
