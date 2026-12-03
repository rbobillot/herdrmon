// Shared pure walk-grid placement and pathfinding for World and Sanctuary.

import { hash } from "./shiny.js";

export const keyOf = (x, y) => `${x},${y}`;

export const faceToward = (ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
};

export function bfsPath(walkSet, sx, sy, gx, gy, blocked = null) {
  const start = keyOf(sx, sy), goal = keyOf(gx, gy);
  if (start === goal) return [[sx, sy]];
  if (!walkSet.has(start) || !walkSet.has(goal)) return null;
  const q = [[sx, sy]], parent = new Map([[start, null]]);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let head = 0; head < q.length && parent.size < 4096; head++) {
    const [x, y] = q[head];
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy, k = keyOf(nx, ny);
      if (!walkSet.has(k) || parent.has(k) || (blocked && k !== goal && blocked.has(k))) continue;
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
const _walkCache = new WeakMap();

export function walkSetOf(map) {
  let set = _walkCache.get(map);
  if (!set) {
    set = new Set((map.walk ?? []).map(([x, y]) => keyOf(x, y)));
    _walkCache.set(map, set);
  }
  return set;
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

function nearbyWalkable(walkSet, ax, ay, occupied, localUsed, maxCount, maxDistance = 3) {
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

export function placeCast(list, map, seed = "", { demo = false, strict = false } = {}) {
  const [ox, oy, w, h] = map.town;
  const walkSet = walkSetOf(map);
  const inTown = demo
    ? map.walk.filter(([x, y]) => x >= ox + 2 && y >= oy + 12 && x < ox + w - 3 && y <= oy + 17)
    : map.walk.filter(([x, y]) => x >= ox + 1 && y >= oy + 2 && x < ox + w - 2 && y < oy + h - 1);
  const spots = inTown.length ? inTown : map.walk;
  const occupied = new Set();
  const entityTiles = new Set();
  const anchors = [];
  const out = {};
  const overflow = [];
  const wildDirs = [
    [2, 0], [-2, 0], [1, 0], [-1, 0], [2, -1], [-2, -1], [2, 1], [-2, 1],
    [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1],
  ];

  const tryAgentAnchor = (spot, subCount, requireSpacing, requireBothNeighbors, activeParent, activeSubs) => {
    const [ax, ay] = spot;
    if (occupied.has(keyOf(ax, ay))) return null;
    if (requireSpacing && anchors.some(([x, y]) => Math.abs(x - ax) < (demo ? 4 : 3) && Math.abs(y - ay) < (demo ? 3 : 2))) return null;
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
      wildSpot = { x: wx, y: wy };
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
        if (walkSet.has(key) && !occupied.has(key) && !blocked.has(key)) return { x, y };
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
    let remainingActive = [...activeSubs];
    if (!activeParent && remainingActive.length && wildSpot) {
      subWildSpots[remainingActive.shift()] = wildSpot;
    }
    for (const index of remainingActive) {
      const origin = subCoords[index];
      if (!origin) return null;
      const target = nearbyWalkable(walkSet, origin[0], origin[1], occupied, localUsed, 1, 6)[0];
      if (!target) return null;
      localUsed.add(keyOf(target[0], target[1]));
      subWildSpots[index] = { x: target[0], y: target[1] };
    }
    return {
      x: ax,
      y: ay,
      grass: spot[2] === 1,
      trainerSpot,
      battleTrainerSpot,
      wildSpot: wildSpot ?? trainerSpot,
      subSpots: subCoords.map(([x, y]) => ({ x, y })),
      subWildSpots,
      encounterActive: activeEncounter,
    };
  };

  const sorted = [...(list ?? [])].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "agent" ? -1 : 1;
    return String(a.address).localeCompare(String(b.address));
  });
  for (const person of sorted) {
    const start = spots.length ? hash(seed ? `${seed}:${person.address}` : person.address) % spots.length : 0;
    let chosen = null;
    if (person.kind === "agent") {
      const subCount = Math.min(8, person.subs?.length ?? 0);
      const activeParent = person.status === "working";
      const activeSubs = (person.subs ?? []).slice(0, subCount)
        .map((sub, index) => sub?.status === "working" ? index : -1)
        .filter((index) => index >= 0);
      const activeEncounter = activeParent || activeSubs.length > 0;
      const attempts = strict || activeEncounter
        ? [[true, true], [false, true]]
        : [[true, true], [false, true], [true, false], [false, false]];
      for (const [spacing, neighbors] of attempts) {
        for (let tries = 0, i = start; tries < spots.length; tries++, i = (i + 37) % spots.length) {
          chosen = tryAgentAnchor(spots[i], subCount, spacing, neighbors, activeParent, activeSubs);
          if (chosen) break;
        }
        if (chosen) break;
      }
      if (!chosen && !strict && !activeEncounter && spots.length) {
        const spot = spots[start];
        chosen = {
          x: spot[0], y: spot[1], grass: spot[2] === 1,
          trainerSpot: { x: spot[0], y: spot[1] },
          battleTrainerSpot: { x: spot[0], y: spot[1] },
          wildSpot: { x: spot[0], y: spot[1] },
          subSpots: [],
          subWildSpots: [],
          encounterActive: false,
        };
      }
      if (!chosen) {
        overflow.push(person);
        continue;
      }
      anchors.push([chosen.x, chosen.y]);
      for (const spot of [
        chosen,
        chosen.trainerSpot,
        chosen.battleTrainerSpot,
        chosen.wildSpot,
        ...chosen.subSpots,
        ...chosen.subWildSpots.filter(Boolean),
      ]) {
        occupied.add(keyOf(spot.x, spot.y));
      }
      entityTiles.add(keyOf(chosen.x, chosen.y));
      if (person.status === "working") entityTiles.add(keyOf(chosen.wildSpot.x, chosen.wildSpot.y));
      for (const spot of chosen.subWildSpots.filter(Boolean)) entityTiles.add(keyOf(spot.x, spot.y));
      for (const spot of chosen.subSpots) entityTiles.add(keyOf(spot.x, spot.y));
      out[person.address] = chosen;
      continue;
    }

    const tryShellAnchor = (candidate, requireSpacing, requireNeighbor) => {
      const [sx, sy] = candidate;
      if (occupied.has(keyOf(sx, sy))) return null;
      if (requireSpacing && anchors.some(([x, y]) => Math.abs(x - sx) < (demo ? 4 : 3) && Math.abs(y - sy) < (demo ? 3 : 2))) return null;
      const local = new Set([keyOf(sx, sy)]);
      const neighbor = () => {
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1], ...wildDirs]) {
          const x = sx + dx, y = sy + dy, key = keyOf(x, y);
          if (walkSet.has(key) && !occupied.has(key) && !local.has(key)) {
            local.add(key);
            return { x, y };
          }
        }
        return null;
      };
      const trainerSpot = neighbor();
      if (requireNeighbor && !trainerSpot) return null;
      const koSpot = person.ko ? neighbor() : null;
      if (requireNeighbor && person.ko && !koSpot) return null;
      return {
        x: sx, y: sy, grass: candidate[2] === 1,
        trainerSpot: trainerSpot ?? { x: sx, y: sy },
        koSpot: koSpot ?? (person.ko ? (trainerSpot ?? { x: sx, y: sy }) : null),
      };
    };
    const attempts = strict ? [[true, true], [false, true]] : [[true, true], [false, true], [true, false], [false, false]];
    for (const [spacing, neighbor] of attempts) {
      for (let tries = 0, i = start; tries < spots.length; tries++, i = (i + 37) % spots.length) {
        chosen = tryShellAnchor(spots[i], spacing, neighbor);
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (!chosen && !strict && spots.length) {
      const spot = spots[start];
      chosen = {
        x: spot[0], y: spot[1], grass: spot[2] === 1,
        trainerSpot: { x: spot[0], y: spot[1] },
        koSpot: person.ko ? { x: spot[0], y: spot[1] } : null,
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
  return { out, walkSet, entityTiles, reservedTiles: occupied, overflow };
}

export function placePastures(list, map, seed = "") {
  const pages = [];
  let pending = [...(list ?? [])];
  while (pending.length) {
    const page = placeCast(pending, map, `${seed}:${pages.length}`, { strict: true });
    const placed = Object.keys(page.out).length;
    if (!placed) throw new Error(`map walk grid cannot place ${pending[0]?.address ?? "entity"}`);
    pages.push(page);
    pending = page.overflow;
  }
  return pages.length ? pages : [placeCast([], map, `${seed}:0`, { strict: true })];
}
