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

function nearbyWalkable(walkSet, ax, ay, occupied, localUsed, maxCount) {
  if (maxCount <= 0) return [];
  const out = [], seen = new Set([keyOf(ax, ay)]);
  const q = [[ax, ay, 0]];
  for (let head = 0; head < q.length && out.length < maxCount; head++) {
    const [x, y, dist] = q[head];
    if (dist > 0) {
      const key = keyOf(x, y);
      if (!occupied.has(key) && !localUsed.has(key)) out.push([x, y]);
    }
    if (dist >= 3) continue;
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

  const tryAgentAnchor = (spot, subCount, requireSpacing, requireBothNeighbors) => {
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
    if (requireBothNeighbors && !wildSpot) return null;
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
    if (requireBothNeighbors && subCoords.length < subCount) return null;
    return {
      x: ax,
      y: ay,
      grass: spot[2] === 1,
      trainerSpot,
      battleTrainerSpot,
      wildSpot: wildSpot ?? trainerSpot,
      subSpots: subCoords.map(([x, y]) => ({ x, y })),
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
      const attempts = strict ? [[true, true], [false, true]] : [[true, true], [false, true], [true, false], [false, false]];
      for (const [spacing, neighbors] of attempts) {
        for (let tries = 0, i = start; tries < spots.length; tries++, i = (i + 37) % spots.length) {
          chosen = tryAgentAnchor(spots[i], subCount, spacing, neighbors);
          if (chosen) break;
        }
        if (chosen) break;
      }
      if (!chosen && !strict && spots.length) {
        const spot = spots[start];
        chosen = {
          x: spot[0], y: spot[1], grass: spot[2] === 1,
          trainerSpot: { x: spot[0], y: spot[1] },
          battleTrainerSpot: { x: spot[0], y: spot[1] },
          wildSpot: { x: spot[0], y: spot[1] },
          subSpots: [],
        };
      }
      if (!chosen) {
        overflow.push(person);
        continue;
      }
      anchors.push([chosen.x, chosen.y]);
      for (const spot of [chosen, chosen.trainerSpot, chosen.battleTrainerSpot, chosen.wildSpot, ...chosen.subSpots]) {
        occupied.add(keyOf(spot.x, spot.y));
      }
      entityTiles.add(keyOf(chosen.x, chosen.y));
      if (person.status === "working") entityTiles.add(keyOf(chosen.wildSpot.x, chosen.wildSpot.y));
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
