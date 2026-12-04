// Shared pure walk-grid placement and pathfinding for World and Sanctuary.

import { hash } from "./shiny.js";
import { isWaterMon } from "./editions/pokedex.js";

export const keyOf = (x, y) => `${x},${y}`;

export const faceToward = (ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
};

export function bfsPath(walkSet, sx, sy, gx, gy, blocked = null) {
  return cardinalPath(walkSet, sx, sy, gx, gy, blocked);
}

function cardinalPath(tiles, sx, sy, gx, gy, blocked) {
  const start = keyOf(sx, sy), goal = keyOf(gx, gy);
  if (!tiles.has(start) || !tiles.has(goal)) return null;
  if (start === goal) return [[sx, sy]];
  const q = [[sx, sy]], parent = new Map([[start, null]]);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let head = 0; head < q.length && parent.size < 4096; head++) {
    const [x, y] = q[head];
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy, k = keyOf(nx, ny);
      if (!tiles.has(k) || parent.has(k) || (blocked && k !== goal && blocked.has(k))) continue;
      parent.set(k, [x, y]);
      if (k === goal) {
        const path = [[gx, gy]];
        let cur = [x, y];
        while (cur) {
          path.push(cur);
          cur = parent.get(keyOf(cur[0], cur[1]));
        }
        return path.reverse();
      }
      q.push([nx, ny]);
    }
  }
  return null;
}

const WALK_DIRS = [[-1, 0], [1, 0], [0, 1], [0, -1], [-1, 1], [1, 1], [1, -1], [-1, -1]];
const CARDINALS = WALK_DIRS.slice(0, 4);
const _walkCache = new WeakMap(), _surfCache = new WeakMap();

function tileSetOf(map, field, cache) {
  let set = cache.get(map);
  if (!set) {
    set = new Set((map[field] ?? []).map(([x, y]) => keyOf(x, y)));
    cache.set(map, set);
  }
  return set;
}
export const walkSetOf = (map) => tileSetOf(map, "walk", _walkCache);
export const surfSetOf = (map) => tileSetOf(map, "surf", _surfCache);

export function fieldPresentation(person, spot) {
  if (spot?.terrain !== "water") return "land";
  if (spot.presentation) return spot.presentation;
  return isWaterMon(person.visualSpecies ?? person.species, person.customFile) ? "swim" : "surf";
}

export function evolutionAnchor(person, spot, previous) {
  const { x, y, grass, terrain = "land" } = spot;
  const { token, phase, from, to } = person.evoDisplay;
  const before = previous?.token === token ? previous.presentation : null;
  const presentation = phase === "reveal"
    ? fieldPresentation({ ...person, visualSpecies: to }, { terrain })
    : before ?? fieldPresentation({ ...person, visualSpecies: from }, { terrain });
  return { x, y, grass, terrain, presentation, token };
}

export function isWalkTile(map, tile) {
  const [x, y] = Array.isArray(tile) ? tile : [tile?.x, tile?.y];
  return Number.isFinite(x) && Number.isFinite(y) && walkSetOf(map).has(keyOf(x, y));
}

export function reserveAnchor(map, tile, used = new Set()) {
  const [x, y] = Array.isArray(tile) ? tile : [tile?.x, tile?.y];
  const key = keyOf(x, y);
  if (!isWalkTile(map, [x, y]) || used.has(key)) return null;
  used.add(key);
  return { x, y };
}

export function reserveZone(map, zone, count, used = new Set()) {
  if (!Number.isInteger(count) || count < 0) return null;
  const candidates = Array.isArray(zone) ? zone : [];
  const out = [];
  for (const tile of candidates) {
    if (out.length >= count) break;
    const reserved = reserveAnchor(map, tile, used);
    if (reserved) out.push(reserved);
  }
  return out.length === count ? out : null;
}

export function disjointWalkPaths(map, starts, used = new Set(), { maxLength = 3 } = {}) {
  const walkSet = walkSetOf(map);
  const reserved = new Set(used);
  const paths = [];
  for (const start of starts ?? []) {
    const origin = Array.isArray(start) ? { x: start[0], y: start[1] } : start;
    const startKey = keyOf(origin.x, origin.y);
    if (!walkSet.has(startKey)) return null;
    const q = [[origin.x, origin.y, [[origin.x, origin.y]]]];
    const seen = new Set([startKey]);
    let chosen = null;
    for (let head = 0; head < q.length && !chosen; head++) {
      const [x, y, path] = q[head];
      if (path.length > 1 && path.slice(1).every(([px, py]) => !reserved.has(keyOf(px, py)))) {
        chosen = path;
        break;
      }
      if (path.length >= maxLength) continue;
      for (const [dx, dy] of WALK_DIRS.slice(0, 4)) {
        const nx = x + dx, ny = y + dy, key = keyOf(nx, ny);
        if (!walkSet.has(key) || seen.has(key) || reserved.has(key)) continue;
        seen.add(key);
        q.push([nx, ny, [...path, [nx, ny]]]);
      }
    }
    if (!chosen) return null;
    for (const [x, y] of chosen) reserved.add(keyOf(x, y));
    paths.push(chosen.map(([x, y]) => ({ x, y })));
  }
  for (const key of reserved) used.add(key);
  return paths;
}

export function nearbyWalkable(walkSet, ax, ay, occupied, localUsed, maxCount, maxDistance = 3) {
  if (maxCount <= 0) return [];
  const out = [], seen = new Set([keyOf(ax, ay)]);
  const q = [[ax, ay, 0]];
  for (let head = 0; head < q.length && out.length < maxCount; head++) {
    const [x, y, dist] = q[head];
    if (dist > 0) {
      const key = keyOf(x, y);
      if (!occupied.has(key) && !localUsed.has(key)) out.push([x, y]);
    }
    if (dist >= maxDistance) continue;
    for (const [dx, dy] of WALK_DIRS) {
      const nx = x + dx, ny = y + dy, key = keyOf(nx, ny);
      if (!walkSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      q.push([nx, ny, dist + 1]);
    }
  }
  return out;
}

const fieldSpot = (x, y, terrain = "land") => ({ x, y, terrain });
const spotKey = ({ x, y }) => keyOf(x, y);

function* probes(candidates, start) {
  const n = candidates.length;
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  const stride = gcd(n, 37) === 1 ? 37 : 1;
  for (let tries = 0, i = start; tries < n; tries++, i = (i + stride) % n) yield candidates[i];
}

// Shore actors use same-terrain cardinal paths, including when a dry approach is their origin.
function nearbyFree(set, origin, occupied, local, maxDistance) {
  const queue = [[origin.x, origin.y, 0]], seen = new Set([spotKey(origin)]);
  for (let i = 0; i < queue.length; i++) {
    const [x, y, distance] = queue[i], key = keyOf(x, y);
    if (distance && !occupied.has(key) && !local.has(key)) return fieldSpot(x, y, origin.terrain);
    if (distance >= maxDistance) continue;
    for (const [dx, dy] of CARDINALS) {
      const nx = x + dx, ny = y + dy, next = keyOf(nx, ny);
      if (!set.has(next) || seen.has(next)) continue;
      seen.add(next);
      queue.push([nx, ny, distance + 1]);
    }
  }
  return null;
}

export function placeCast(list, map, seed = "", { demo = false, strict = false, pinned = new Map(), water = true } = {}) {
  const [ox, oy, w, h] = map.town;
  const walkSet = walkSetOf(map), surfSet = surfSetOf(map);
  const inBand = demo
    ? ([x, y]) => x >= ox + 2 && y >= oy + 12 && x < ox + w - 3 && y <= oy + 17
    : ([x, y]) => x >= ox + 1 && y >= oy + 2 && x < ox + w - 2 && y < oy + h - 1;
  const inTown = map.walk.filter(inBand);
  const spots = inTown.length ? inTown : map.walk;
  const shores = water && map.surf?.length && map.waterWild?.slots?.length
    ? map.surf.filter(([, , shore]) => shore === 1) : [];
  const shoreBand = shores.filter(inBand);
  const waterCands = demo && !shoreBand.length ? shores : shoreBand;
  const waterShare = waterCands.length ? Math.min(40, Math.round(100 * waterCands.length / (waterCands.length + spots.length))) : 0;
  const occupied = new Set();
  const entityTiles = new Set();
  const anchors = [];
  const out = {};
  const overflow = [];
  const locks = new Map(), lockedTiles = new Set();
  for (const person of list ?? []) {
    const spot = person.kind === "agent" ? pinned.get(person.address) : null;
    if (!spot) continue;
    const key = spotKey(spot);
    if (spot.terrain === "water" && !shores.length) continue;
    if (!(spot.terrain === "water" ? surfSet : walkSet).has(key) || lockedTiles.has(key)) continue;
    locks.set(person.address, spot);
    lockedTiles.add(key);
    occupied.add(key);
  }
  const wildDirs = [
    [2, 0], [-2, 0], [1, 0], [-1, 0], [2, -1], [-2, -1], [2, 1], [-2, 1],
    [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1],
  ];

  const tooClose = (x, y) => anchors.some(([ax, ay]) => Math.abs(x - ax) < (demo ? 4 : 3) && Math.abs(y - ay) < (demo ? 3 : 2));
  const approaches = (x, y) => CARDINALS.map(([dx, dy]) => fieldSpot(x + dx, y + dy))
    .filter((spot) => walkSet.has(spotKey(spot)) && !occupied.has(spotKey(spot)));

  const tryAgentWaterAnchor = ([ax, ay], subs, activeParent, activeSubs, requireWild, spacing) => {
    const anchor = fieldSpot(ax, ay, "water"), anchorKey = spotKey(anchor);
    if (!surfSet.has(anchorKey) || occupied.has(anchorKey) || (spacing && tooClose(ax, ay))) return null;
    const dry = approaches(ax, ay);
    for (const trainerSpot of dry) {
      for (const battleTrainerSpot of dry.length === 1 ? dry : dry.filter((spot) => spot !== trainerSpot)) {
        const local = new Set([anchorKey, spotKey(trainerSpot), spotKey(battleTrainerSpot)]);
        let wildSpot = null, jump = null;
        if (activeParent || activeSubs.length || requireWild) {
          for (const [dx, dy] of wildDirs) {
            if (dx && dy) continue;
            const candidate = fieldSpot(ax + dx, ay + dy, "water"), key = spotKey(candidate);
            const mid = Math.abs(dx) === 2 ? keyOf(ax + dx / 2, ay) : null;
            if (!surfSet.has(key) || occupied.has(key) || (mid && (!surfSet.has(mid) || occupied.has(mid)))) continue;
            wildSpot = candidate;
            local.add(key);
            if (mid) local.add(mid);
            jump = mid;
            break;
          }
          if ((requireWild || activeParent) && !wildSpot) continue;
        }
        const subSpots = [], subWildSpots = Array(subs.length).fill(null);
        for (const sub of subs) {
          const spot = (isWaterMon(sub?.species, sub?.customFile) && nearbyFree(surfSet, anchor, occupied, local, 3))
            || nearbyFree(walkSet, trainerSpot, occupied, local, 3);
          if (!spot) break;
          subSpots.push(spot);
          local.add(spotKey(spot));
        }
        if (subSpots.length !== subs.length) continue;
        let donated = false, complete = true;
        for (const index of activeSubs) {
          const origin = subSpots[index], set = origin.terrain === "water" ? surfSet : walkSet;
          let target = null;
          if (!activeParent && !donated && wildSpot?.terrain === origin.terrain
            && cardinalPath(set, origin.x, origin.y, wildSpot.x, wildSpot.y, new Set([...occupied, ...local]))) {
            target = wildSpot;
            donated = true;
          } else {
            target = nearbyFree(set, origin, occupied, local, 1);
          }
          if (!target) { complete = false; break; }
          local.add(spotKey(target));
          subWildSpots[index] = target;
        }
        if (!complete) continue;
        if (wildSpot && !activeParent && !requireWild && !donated) {
          local.delete(spotKey(wildSpot));
          if (jump) local.delete(jump);
          wildSpot = null;
        }
        return { ...anchor, grass: false, trainerSpot, battleTrainerSpot, wildSpot, subSpots, subWildSpots,
          encounterActive: activeParent || !!activeSubs.length, reserved: local };
      }
    }
    return null;
  };

  const tryShellWaterAnchor = ([x, y], person, spacing) => {
    const anchor = fieldSpot(x, y, "water"), key = spotKey(anchor);
    if (!surfSet.has(key) || occupied.has(key) || (spacing && tooClose(x, y))) return null;
    for (const trainerSpot of approaches(x, y)) {
      const local = new Set([key, spotKey(trainerSpot)]);
      const koSpot = person.ko
        ? (isWaterMon(person.ko.species, person.ko.customFile) && nearbyFree(surfSet, anchor, occupied, local, 3))
          || nearbyFree(walkSet, trainerSpot, occupied, local, 3)
        : null;
      if (person.ko && !koSpot) continue;
      return { ...anchor, grass: false, trainerSpot, koSpot };
    }
    return null;
  };

  const tryAgentAnchor = (spot, subCount, requireSpacing, requireBothNeighbors, activeParent, activeSubs) => {
    const [ax, ay] = spot;
    if (occupied.has(keyOf(ax, ay))) return null;
    if (requireSpacing && tooClose(ax, ay)) return null;
    const battleBlocked = new Set([keyOf(ax, ay)]);
    let wildSpot = null;
    for (const [dx, dy] of wildDirs) {
      const wx = ax + dx, wy = ay + dy, wk = keyOf(wx, wy);
      if (!walkSet.has(wk) || occupied.has(wk) || battleBlocked.has(wk)) continue;
      if (Math.abs(dx) === 2 && dy === 0) {
        const mid = keyOf(ax + dx / 2, ay);
        if (!walkSet.has(mid) || occupied.has(mid) || battleBlocked.has(mid)) continue;
        battleBlocked.add(mid);
      }
      wildSpot = fieldSpot(wx, wy);
      battleBlocked.add(wk);
      break;
    }
    const activeEncounter = activeParent || activeSubs.length > 0;
    if ((requireBothNeighbors || activeEncounter) && !wildSpot) return null;
    const wdx = wildSpot ? Math.sign(wildSpot.x - ax) : 1;
    const h1 = wdx ? -wdx : -1, h2 = -h1;
    const pickNeighbor = (dirs, blocked) => {
      for (const [dx, dy] of dirs) {
        const x = ax + dx, y = ay + dy, key = keyOf(x, y);
        if (walkSet.has(key) && !occupied.has(key) && !blocked.has(key)) return fieldSpot(x, y);
      }
      return null;
    };
    let battleTrainerSpot = pickNeighbor([
      [h1, 0], [0, -1], [h1, -1], [h2, -1], [h1, 1], [0, 1], [h2, 1], [h2, 0],
    ], battleBlocked);
    let trainerSpot = pickNeighbor([
      [h1, 0], [h2, 0], [0, -1], [0, 1], [h1, -1], [h2, -1], [h1, 1], [h2, 1],
    ], new Set([keyOf(ax, ay)]));
    if (!trainerSpot) trainerSpot = battleTrainerSpot;
    if (!battleTrainerSpot) battleTrainerSpot = trainerSpot;
    if (!trainerSpot) return null;
    const localUsed = new Set(battleBlocked);
    localUsed.add(keyOf(trainerSpot.x, trainerSpot.y));
    localUsed.add(keyOf(battleTrainerSpot.x, battleTrainerSpot.y));
    const subCoords = nearbyWalkable(walkSet, ax, ay, occupied, localUsed, subCount);
    if ((requireBothNeighbors || activeEncounter) && subCoords.length < subCount) return null;
    for (const [x, y] of subCoords) localUsed.add(keyOf(x, y));
    const subWildSpots = Array.from({ length: subCount }, () => null);
    let donated = false;
    for (const index of activeSubs) {
      const origin = subCoords[index];
      if (!origin) return null;
      if (!activeParent && !donated && wildSpot
        && bfsPath(walkSet, ...origin, wildSpot.x, wildSpot.y, new Set([...occupied, ...localUsed]))) {
        subWildSpots[index] = wildSpot;
        donated = true;
        continue;
      }
      const target = nearbyWalkable(walkSet, origin[0], origin[1], occupied, localUsed, 1, 6)[0];
      if (!target) return null;
      localUsed.add(keyOf(target[0], target[1]));
      subWildSpots[index] = fieldSpot(...target);
    }
    return {
      ...fieldSpot(ax, ay),
      grass: spot[2] === 1,
      trainerSpot,
      battleTrainerSpot,
      wildSpot: wildSpot ?? trainerSpot,
      subSpots: subCoords.map(([x, y]) => fieldSpot(x, y)),
      subWildSpots,
      encounterActive: activeEncounter,
    };
  };

  const sorted = [...(list ?? [])].sort((a, b) => {
    const wetLock = (p) => Number(locks.get(p.address)?.terrain === "water");
    if (wetLock(a) !== wetLock(b)) return wetLock(b) - wetLock(a);
    if (demo && waterCands.length && (a.demoTerrain === "water") !== (b.demoTerrain === "water")) {
      return a.demoTerrain === "water" ? -1 : 1;
    }
    if (a.kind !== b.kind) return a.kind === "agent" ? -1 : 1;
    return String(a.address).localeCompare(String(b.address));
  });
  for (const person of sorted) {
    const identity = seed ? `${seed}:${person.address}` : person.address;
    const start = spots.length ? hash(identity) % spots.length : 0;
    const preferWater = waterCands.length > 0 && (demo && person.demoTerrain
      ? person.demoTerrain === "water"
      : hash(`${identity}:terrain`) % 100 < waterShare
        * (person.kind === "agent" && isWaterMon(person.visualSpecies ?? person.species, person.customFile) ? 2 : 1));
    const waterStart = waterCands.length ? hash(`${identity}:shore`) % waterCands.length : 0;
    let chosen = null;
    if (person.kind === "agent") {
      const subs = (person.subs ?? []).slice(0, 8), subCount = subs.length;
      const lock = locks.get(person.address);
      const activeParent = person.status === "working" && !lock;
      const activeSubs = subs
        .map((sub, index) => sub?.status === "working" ? index : -1)
        .filter((index) => index >= 0);
      const activeEncounter = activeParent || activeSubs.length > 0;
      const attempts = strict || activeEncounter
        ? [[true, true], [false, true]]
        : [[true, true], [false, true], [true, false], [false, false]];
      if (lock) {
        occupied.delete(spotKey(lock));
        const anchor = [lock.x, lock.y, lock.grass ? 1 : 0];
        chosen = lock.terrain === "water"
          ? tryAgentWaterAnchor(anchor, subs, false, activeSubs, false, false)
            ?? tryAgentWaterAnchor(anchor, subs, false, [], false, false)
            ?? tryAgentWaterAnchor(anchor, [], false, [], false, false)
          : tryAgentAnchor(anchor, subCount, false, false, false, activeSubs)
            ?? tryAgentAnchor(anchor, subCount, false, false, false, []);
      } else {
        if (preferWater) {
          for (const spacing of [true, false]) {
            for (const candidate of probes(waterCands, waterStart)) {
              chosen = tryAgentWaterAnchor(candidate, subs, activeParent, activeSubs, strict, spacing);
              if (chosen) break;
            }
            if (chosen) break;
          }
        }
        for (const [spacing, neighbors] of attempts) {
          if (chosen) break;
          for (const candidate of probes(spots, start)) {
            chosen = tryAgentAnchor(candidate, subCount, spacing, neighbors, activeParent, activeSubs);
            if (chosen) break;
          }
        }
      }
      const fallback = lock ? (lock.terrain !== "water" ? [lock.x, lock.y, lock.grass ? 1 : 0] : null)
        : !chosen && !preferWater && !strict && !activeEncounter && spots.length
          ? (lockedTiles.has(keyOf(spots[start][0], spots[start][1]))
            ? spots.find(([x, y]) => !lockedTiles.has(keyOf(x, y))) : spots[start]) : null;
      if (!chosen && fallback) {
        const spot = fallback;
        chosen = {
          ...fieldSpot(spot[0], spot[1]), grass: spot[2] === 1,
          trainerSpot: fieldSpot(spot[0], spot[1]),
          battleTrainerSpot: fieldSpot(spot[0], spot[1]),
          wildSpot: fieldSpot(spot[0], spot[1]),
          subSpots: [],
          subWildSpots: [],
          encounterActive: false,
        };
      }
      if (!chosen) {
        if (lock) occupied.add(spotKey(lock));
        overflow.push(person);
        continue;
      }
      if (lock?.presentation) chosen.presentation = lock.presentation;
      for (const key of chosen.reserved ?? []) occupied.add(key);
      delete chosen.reserved;
      anchors.push([chosen.x, chosen.y]);
      for (const spot of [
        chosen,
        chosen.trainerSpot,
        chosen.battleTrainerSpot,
        chosen.wildSpot,
        ...chosen.subSpots,
        ...chosen.subWildSpots.filter(Boolean),
      ].filter(Boolean)) {
        occupied.add(keyOf(spot.x, spot.y));
      }
      entityTiles.add(keyOf(chosen.x, chosen.y));
      if (activeParent && chosen.wildSpot) entityTiles.add(spotKey(chosen.wildSpot));
      for (const spot of chosen.subWildSpots.filter(Boolean)) entityTiles.add(keyOf(spot.x, spot.y));
      for (const spot of chosen.subSpots) entityTiles.add(keyOf(spot.x, spot.y));
      out[person.address] = chosen;
      continue;
    }

    const tryShellAnchor = (candidate, requireSpacing, requireNeighbor) => {
      const [sx, sy] = candidate;
      if (occupied.has(keyOf(sx, sy))) return null;
      if (requireSpacing && tooClose(sx, sy)) return null;
      const local = new Set([keyOf(sx, sy)]);
      const neighbor = () => {
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1], ...wildDirs]) {
          const x = sx + dx, y = sy + dy, key = keyOf(x, y);
          if (walkSet.has(key) && !occupied.has(key) && !local.has(key)) {
            local.add(key);
            return fieldSpot(x, y);
          }
        }
        return null;
      };
      const trainerSpot = neighbor();
      if (requireNeighbor && !trainerSpot) return null;
      const koSpot = person.ko ? neighbor() : null;
      if (requireNeighbor && person.ko && !koSpot) return null;
      return {
        ...fieldSpot(sx, sy), grass: candidate[2] === 1,
        trainerSpot: trainerSpot ?? fieldSpot(sx, sy),
        koSpot: koSpot ?? (person.ko ? (trainerSpot ?? fieldSpot(sx, sy)) : null),
      };
    };
    if (preferWater) {
      for (const spacing of [true, false]) {
        for (const candidate of probes(waterCands, waterStart)) {
          chosen = tryShellWaterAnchor(candidate, person, spacing);
          if (chosen) break;
        }
        if (chosen) break;
      }
    }
    const attempts = strict || preferWater ? [[true, true], [false, true]] : [[true, true], [false, true], [true, false], [false, false]];
    for (const [spacing, neighbor] of attempts) {
      if (chosen) break;
      for (const candidate of probes(spots, start)) {
        chosen = tryShellAnchor(candidate, spacing, neighbor);
        if (chosen) break;
      }
    }
    if (!chosen && !preferWater && !strict && spots.length) {
      const spot = spots[start];
      chosen = {
        ...fieldSpot(spot[0], spot[1]), grass: spot[2] === 1,
        trainerSpot: fieldSpot(spot[0], spot[1]),
        koSpot: person.ko ? fieldSpot(spot[0], spot[1]) : null,
      };
    }
    if (!chosen) {
      overflow.push(person);
      continue;
    }
    anchors.push([chosen.x, chosen.y]);
    for (const spot of [chosen, chosen.trainerSpot, chosen.koSpot].filter(Boolean)) occupied.add(keyOf(spot.x, spot.y));
    entityTiles.add(keyOf(chosen.x, chosen.y));
    if (chosen.koSpot) entityTiles.add(keyOf(chosen.koSpot.x, chosen.koSpot.y));
    out[person.address] = chosen;
  }
  return { out, walkSet, surfSet, entityTiles, reservedTiles: occupied, overflow };
}

export function placePastures(list, map, seed = "", { demo = false, pinned = new Map(), pinPages = new Map() } = {}) {
  const pages = [];
  let pending = [...(list ?? [])];
  while (pending.length) {
    const index = pages.length;
    const candidates = pending.filter((person) => (pinPages.get(person.address) ?? index) <= index);
    // If a group shrinks, collapse an empty earlier page without losing a still-active anchor.
    const nextPinPage = candidates.length ? index : Math.min(...pending.map((person) => pinPages.get(person.address)));
    const roster = candidates.length ? candidates : pending.filter((person) => pinPages.get(person.address) === nextPinPage);
    const page = placeCast(roster, map, `${seed}:${index}`, { strict: true, demo, pinned });
    const placed = new Set(Object.keys(page.out));
    if (!placed.size) throw new Error(`map walk grid cannot place ${roster[0]?.address ?? "entity"}`);
    pages.push(page);
    pending = pending.filter((person) => !placed.has(person.address));
  }
  return pages.length ? pages : [placeCast([], map, `${seed}:0`, { strict: true, demo })];
}
