// Pure edition-driven scene geometry and choreography. No GPUI, Herdr state, or timers.

import {
  disjointWalkPaths,
  faceToward,
  isWalkTile,
  keyOf,
  nearbyWalkable,
  reserveAnchor,
  reserveZone,
} from "./field.js";

const boundsFor = (anchor, footprint = [1, 1]) => {
  const [w, h] = footprint;
  return [
    anchor.x - (w - 1) / 2,
    anchor.y + 1 - h,
    anchor.x + (w + 1) / 2,
    anchor.y + 1,
  ];
};

export function boundsOverlap(a, b) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

export function isTerrainTile(map, terrain, tile) {
  const [x, y] = Array.isArray(tile) ? tile : [tile?.x, tile?.y];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (terrain === "air") {
    const [ox, oy, w, h] = map?.town ?? [];
    return [ox, oy, w, h].every(Number.isFinite)
      && x >= ox && x < ox + w && y >= oy && y < oy + h;
  }
  return (map?.[terrain] ?? []).some(([tx, ty]) => tx === x && ty === y);
}

function assertFinitePair(value, label) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) {
    throw new Error(`invalid scene coordinate: ${label}`);
  }
}

export function compileSceneGeometry(map, spec) {
  if (!spec?.kind) return null;
  const [ox, oy] = map.town ?? [];
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) throw new Error(`scene ${spec.kind} map town is missing`);
  const geometry = {
    kind: spec.kind,
    choreography: spec.choreography === true,
    allowEncounters: spec.allowEncounters !== false,
    anchors: {},
    terrainAnchors: {},
    zones: {},
    effects: {},
    footprints: { ...(spec.footprints ?? {}) },
    visualOffsets: { ...(spec.visualOffsets ?? {}) },
  };
  for (const [name, footprint] of Object.entries(geometry.footprints)) {
    assertFinitePair(footprint, `${spec.kind}.footprints.${name}`);
    if (footprint.some((value) => value <= 0)) throw new Error(`invalid scene footprint: ${spec.kind}.${name}`);
  }
  for (const [name, offset] of Object.entries(geometry.visualOffsets)) {
    assertFinitePair(offset, `${spec.kind}.visualOffsets.${name}`);
  }
  for (const [name, local] of Object.entries(spec.anchors ?? {})) {
    assertFinitePair(local, `${spec.kind}.${name}`);
    const anchor = { x: ox + local[0], y: oy + local[1] };
    if (!isWalkTile(map, anchor)) throw new Error(`scene anchor is not walkable: ${spec.kind}.${name}=${anchor.x},${anchor.y}`);
    geometry.anchors[name] = anchor;
  }
  for (const [name, terrainSpec] of Object.entries(spec.terrainAnchors ?? {})) {
    const terrain = terrainSpec?.terrain;
    const local = terrainSpec?.at;
    if (typeof terrain !== "string" || !terrain) throw new Error(`invalid scene terrain: ${spec.kind}.${name}`);
    assertFinitePair(local, `${spec.kind}.${name}`);
    const anchor = { x: ox + local[0], y: oy + local[1] };
    if (!isTerrainTile(map, terrain, anchor)) {
      throw new Error(`scene anchor is not ${terrain}: ${spec.kind}.${name}=${anchor.x},${anchor.y}`);
    }
    geometry.terrainAnchors[name] = { ...anchor, terrain };
  }
  for (const [name, zone] of Object.entries(spec.zones ?? {})) {
    const rect = zone?.rect;
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) {
      throw new Error(`invalid scene zone: ${spec.kind}.${name}`);
    }
    const [x, y, w, h] = rect;
    const candidates = (map.walk ?? [])
      .filter(([wx, wy]) => wx >= ox + x && wx < ox + x + w && wy >= oy + y && wy < oy + y + h)
      .map(([wx, wy]) => ({ x: wx, y: wy }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    if (candidates.length < (zone.min ?? 1)) {
      throw new Error(`scene zone is too small: ${spec.kind}.${name} (${candidates.length} < ${zone.min ?? 1})`);
    }
    geometry.zones[name] = candidates;
  }
  for (const [name, effectSpec] of Object.entries(spec.effects ?? {})) {
    const base = geometry.anchors[effectSpec.base];
    if (!base) throw new Error(`scene effect base is missing: ${spec.kind}.${name}.${effectSpec.base}`);
    const offsets = effectSpec.offsets ?? [];
    for (const [index, offset] of offsets.entries()) assertFinitePair(offset, `${spec.kind}.${name}[${index}]`);
    if (effectSpec.visualRect) {
      if (!Array.isArray(effectSpec.visualRect) || effectSpec.visualRect.length !== 4
        || !effectSpec.visualRect.every(Number.isFinite)) {
        throw new Error(`invalid scene effect visual rect: ${spec.kind}.${name}`);
      }
      assertFinitePair(effectSpec.baseLocal, `${spec.kind}.${name}.baseLocal`);
      const [x, y, w, h] = effectSpec.visualRect;
      for (const [index, [dx, dy]] of offsets.entries()) {
        const tx = effectSpec.baseLocal[0] + dx, ty = effectSpec.baseLocal[1] + dy;
        if (tx < x || tx > x + w || ty < y || ty > y + h) {
          throw new Error(`scene effect offset leaves visual rect: ${spec.kind}.${name}[${index}]`);
        }
      }
    }
    geometry.effects[name] = { base: { ...base }, offsets: offsets.map(([x, y]) => [x, y]) };
  }
  const unique = new Set();
  for (const name of spec.unique ?? []) {
    const anchor = geometry.anchors[name] ?? geometry.terrainAnchors[name];
    if (!anchor) throw new Error(`scene unique anchor is missing: ${spec.kind}.${name}`);
    const key = keyOf(anchor.x, anchor.y);
    if (unique.has(key)) throw new Error(`scene anchors overlap: ${spec.kind}.${name}`);
    unique.add(key);
  }
  const fixedFootprints = Object.entries(geometry.footprints)
    .filter(([name]) => geometry.anchors[name] ?? geometry.terrainAnchors[name])
    .map(([name, footprint]) => ({
      name,
      bounds: boundsFor(geometry.anchors[name] ?? geometry.terrainAnchors[name], footprint),
    }));
  for (let i = 0; i < fixedFootprints.length; i++) {
    for (let j = i + 1; j < fixedFootprints.length; j++) {
      if (boundsOverlap(fixedFootprints[i].bounds, fixedFootprints[j].bounds)) {
        throw new Error(`scene footprints overlap: ${spec.kind}.${fixedFootprints[i].name}/${fixedFootprints[j].name}`);
      }
    }
  }
  return geometry;
}

function completePlan(plan, map) {
  if (!plan?.player?.anchor || (plan.player.terrain
    ? !isTerrainTile(map, plan.player.terrain, plan.player.anchor)
    : !isWalkTile(map, plan.player.anchor))) return null;
  if (plan.entrance && !isWalkTile(map, plan.entrance)) return null;
  const bases = new Set();
  for (const actor of plan.actors) {
    if (!actor?.anchor || (actor.terrain
      ? !isTerrainTile(map, actor.terrain, actor.anchor)
      : !isWalkTile(map, actor.anchor))) return null;
    const key = keyOf(actor.anchor.x, actor.anchor.y);
    if (bases.has(key)) return null;
    bases.add(key);
  }
  const playerKey = keyOf(plan.player.anchor.x, plan.player.anchor.y);
  if (bases.has(playerKey)) return null;
  bases.add(playerKey);
  for (const effect of plan.effects) if (!isWalkTile(map, effect.base)) return null;

  const footprints = [
    ...plan.actors.map((actor) => ({
      id: actor.id,
      phase: actor.phase ?? null,
      bounds: boundsFor(actor.anchor, actor.footprint ?? [1, 1]),
    })),
    {
      id: plan.player.id,
      phase: plan.player.phase ?? null,
      bounds: boundsFor(plan.player.anchor, plan.player.footprint ?? [1, 1]),
    },
  ];
  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
      if (footprints[i].phase && footprints[j].phase && footprints[i].phase !== footprints[j].phase) continue;
      if (boundsOverlap(footprints[i].bounds, footprints[j].bounds)) return null;
    }
  }
  return {
    ...plan,
    footprints,
    entityTiles: [...bases],
    effectAnchors: plan.effects.map((effect) => keyOf(effect.base.x, effect.base.y)),
  };
}

function actor(id, person, anchor, face, extra = {}) {
  return {
    id,
    person,
    anchor: { ...anchor },
    face,
    path: [{ ...anchor }],
    mode: "stand",
    footprint: [1, 1],
    ...extra,
  };
}

function placeSceneSubs(map, focusedPerson, origin, targetAnchor, used) {
  const subs = (focusedPerson?.subs ?? []).slice(0, 8);
  if (!subs.length) return [];
  const walkSet = new Set((map.walk ?? []).map(([x, y]) => keyOf(x, y)));
  const coords = nearbyWalkable(walkSet, origin.x, origin.y, used, used, subs.length, 4);
  return coords.map(([x, y], index) => {
    const sub = subs[index];
    const anchor = { x, y };
    used.add(keyOf(x, y));
    return actor(`sub-${sub.address}`, sub, anchor, faceToward(x, y, targetAnchor.x, targetAnchor.y), {
      type: "pokemon",
      sprite: sub.species,
      subParent: focusedPerson.address,
      hop: sub.status === "working" ? "fast" : false,
    });
  });
}

function planGym(resolved, map, geometry, focusedPerson, townInfo) {
  const { leader, coLeader, partner, player, entrance } = geometry.anchors;
  if (!leader || !partner || !player || !entrance || !focusedPerson) return null;
  const used = new Set();
  for (const a of [leader, coLeader, partner, player, entrance]) if (a) used.add(keyOf(a.x, a.y));
  const subActors = placeSceneSubs(map, focusedPerson, partner, leader, used);
  // Mossdeep's Tate and Liza lead together; every other Gym has one leader.
  const second = coLeader && townInfo?.coLeader ? [actor("gym-co-leader", null, coLeader,
    faceToward(coLeader.x, coLeader.y, player.x, player.y), {
      type: "walker",
      sprite: townInfo.coLeader,
      visualOffset: geometry.visualOffsets.coLeader ?? [0, 0],
    })] : [];
  return completePlan({
    id: "gym",
    cue: resolved.cue ?? "verification",
    entrance: { ...entrance },
    actors: [
      actor("focused-partner", focusedPerson, partner, faceToward(partner.x, partner.y, leader.x, leader.y), {
        type: "partner",
        sprite: focusedPerson.species,
      }),
      actor("gym-leader", null, leader, faceToward(leader.x, leader.y, player.x, player.y), {
        type: "walker",
        sprite: townInfo?.leader ?? "roxanne",
        visualOffset: geometry.visualOffsets.leader ?? [0, 0],
      }),
      ...second,
      ...subActors,
    ],
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: { ...player },
      face: faceToward(player.x, player.y, leader.x, leader.y),
      footprint: [1, 1],
    },
    effects: [],
    cameraTile: { ...leader },
    allowEncounters: geometry.allowEncounters,
    motionActive: false,
    suppressWeather: false,
  }, map);
}

function planCenter(resolved, map, geometry, focusedPerson) {
  const { nurse, partner, player, entrance } = geometry.anchors;
  const machine = geometry.effects.machineBalls;
  if (!nurse || !partner || !player || !entrance || !machine || !focusedPerson) return null;
  const used = new Set();
  for (const a of [nurse, partner, player, entrance]) used.add(keyOf(a.x, a.y));
  const subActors = placeSceneSubs(map, focusedPerson, partner, nurse, used);
  return completePlan({
    id: "center",
    cue: resolved.cue ?? "recovery",
    entrance: { ...entrance },
    actors: [
      actor("focused-partner", focusedPerson, partner, faceToward(partner.x, partner.y, nurse.x, nurse.y), {
        type: "partner",
        sprite: focusedPerson.species,
      }),
      actor("nurse-joy", null, nurse, "up", {
        type: "walker",
        sprite: "nurse",
        visualOffset: geometry.visualOffsets.nurse ?? [0, 0],
      }),
      ...subActors,
    ],
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: { ...player },
      face: faceToward(player.x, player.y, nurse.x, nurse.y),
      footprint: [1, 1],
    },
    effects: [
      ...machine.offsets.map((offset, index) => ({
        id: `center-ball-${index}`,
        kind: "pokeball_glow",
        group: "machine-ball",
        base: { ...machine.base },
        offset,
        index,
        active: false,
      })),
      {
        id: "center-failure-halo",
        kind: "halo",
        group: "failure",
        base: { ...machine.base },
        offset: [-3, -2],
        size: [5, 2],
        color: "#f8583858",
        active: false,
      },
      {
        id: "center-failure-alert",
        kind: "exclamation",
        group: "failure",
        base: { ...machine.base },
        offset: [0, -2.9],
        active: false,
      },
    ],
    cameraTile: { ...nurse },
    allowEncounters: geometry.allowEncounters,
    motionActive: true,
    suppressWeather: false,
  }, map);
}

function planHouse(resolved, map, geometry, focusedPerson) {
  if (!focusedPerson || !geometry.anchors.player || !geometry.anchors.entrance
    || !geometry.zones.rest || !geometry.zones.roam) return null;
  const used = new Set();
  const playerAnchor = reserveAnchor(map, geometry.anchors.player, used);
  const parentAnchor = reserveZone(map, geometry.zones.rest, 1, used)?.[0];
  if (!playerAnchor || !parentAnchor) return null;
  const placements = [];
  const moving = [];
  for (const [index, sub] of (focusedPerson.subs ?? []).entries()) {
    const resting = sub.status === "idle" && index % 2 === 0;
    const roaming = sub.status === "idle" && !resting;
    const zone = resting ? geometry.zones.rest : geometry.zones.roam;
    const anchor = reserveZone(map, zone, 1, used)?.[0];
    if (!anchor) return null;
    const entry = { sub, index, anchor, resting, roaming };
    placements.push(entry);
    if (roaming) moving.push(entry);
  }
  const paths = disjointWalkPaths(map, moving.map(({ anchor }) => anchor), used, { maxLength: 3 });
  if (moving.length && !paths) return null;
  for (const [index, entry] of moving.entries()) entry.path = paths[index];

  const actors = [
    actor("focused-partner", focusedPerson, parentAnchor, "up", {
      type: "partner",
      sprite: focusedPerson.species,
      mode: "rest",
    }),
    ...placements.map(({ sub, anchor, resting, roaming, path }) => actor(
      `sub-${sub.address}`,
      sub,
      anchor,
      roaming ? faceToward(path[0].x, path[0].y, path[1].x, path[1].y) : "up",
      {
        type: "pokemon",
        sprite: sub.species,
        subParent: focusedPerson.address,
        mode: resting ? "rest" : roaming ? "roam" : "stand",
        path: path ?? [{ ...anchor }],
      },
    )),
  ];
  return completePlan({
    id: "house",
    cue: resolved.cue ?? "rest",
    entrance: { ...geometry.anchors.entrance },
    actors,
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: playerAnchor,
      face: faceToward(playerAnchor.x, playerAnchor.y, parentAnchor.x, parentAnchor.y),
      footprint: [1, 1],
    },
    effects: [],
    cameraTile: { ...parentAnchor },
    allowEncounters: geometry.allowEncounters,
    motionActive: moving.length > 0,
    suppressWeather: false,
  }, map);
}

// Match connected opponents before assigning rows. A fleet may have more edges than pairs.
function arenaOrder(left, right, links) {
  const leftIds = new Set(left.map((a) => a.address));
  const rightById = new Map(right.map((a) => [a.address, a]));
  const adjacent = new Map(left.map((a) => [a.address, []]));
  for (const { a, b } of links ?? []) {
    if (leftIds.has(a) && rightById.has(b)) adjacent.get(a).push(b);
    if (leftIds.has(b) && rightById.has(a)) adjacent.get(b).push(a);
  }
  const owner = new Map();
  const match = (from, seen) => {
    for (const to of adjacent.get(from)) {
      if (seen.has(to)) continue;
      seen.add(to);
      if (!owner.has(to) || match(owner.get(to), seen)) { owner.set(to, from); return true; }
    }
    return false;
  };
  for (const { address } of left) match(address, new Set());
  const byLeft = new Map([...owner].map(([to, from]) => [from, rightById.get(to)]));
  const matched = left.filter((a) => byLeft.has(a.address));
  return {
    left: [...matched, ...left.filter((a) => !byLeft.has(a.address))],
    right: [...matched.map((a) => byLeft.get(a.address)), ...right.filter((a) => !owner.has(a.address))],
    pairCount: matched.length || Math.min(left.length, right.length),
  };
}

// A partition is a layout preference, never a condition for graph membership.
// Keep a fitting bipartite layout intact. Otherwise page in breadth-first order,
// reserving a real neighbor from the previous pages when starting a new page.
function talkPage(resolved, lCap, rCap, page) {
  const capacity = lCap + rCap;
  const { participants, links, focus, sides } = resolved;
  if (sides && sides.left.length <= lCap && sides.right.length <= rCap) return { sides };
  const byId = new Map(participants.map((p) => [p.address, p]));
  const peers = new Map(participants.map((p) => [p.address, []]));
  for (const { a, b } of links) { peers.get(a).push(b); peers.get(b).push(a); }
  for (const neighbors of peers.values()) neighbors.sort();
  const queue = [focus], seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) for (const to of peers.get(queue[i])) {
    if (!seen.has(to)) { seen.add(to); queue.push(to); }
  }
  const pages = [], placed = new Set();
  for (let i = 0; i < queue.length;) {
    const bridge = peers.get(queue[i]).find((a) => placed.has(a));
    const slice = bridge ? [bridge] : [];
    while (i < queue.length && slice.length < capacity) { placed.add(queue[i]); slice.push(queue[i++]); }
    pages.push(slice);
  }
  const index = Math.max(0, Math.min(pages.length - 1, page));
  const left = [], right = [], team = new Map();
  for (const id of pages[index]) {
    let favorLeft = 0;
    for (const peer of peers.get(id)) favorLeft += team.get(peer) ?? 0;
    const putLeft = !left.length || right.length >= rCap
      || (left.length < lCap && (favorLeft > 0 || (favorLeft === 0 && left.length / lCap <= right.length / rCap)));
    (putLeft ? left : right).push(byId.get(id));
    team.set(id, putLeft ? -1 : 1);
  }
  const offPage = links.filter(({ a, b }) => team.has(a) !== team.has(b));
  return { sides: { left, right, neutral: [], referee: null }, page: index, pages: pages.length, offPage };
}

// Declared sides have meaning (proposers, challengers, officials). Do not
// rebalance roles to fill the floor: repeat the smaller team's last opponent
// while paging the larger one. Every participant remains reachable.
function declaredPage(resolved, zones, requested) {
  const sides = resolved.sides;
  if (!sides?.left?.length || !sides.right?.length || !Array.isArray(sides.neutral)) return null;
  const teams = [sides.left, sides.right, [...sides.neutral, ...(sides.referee ? [sides.referee] : [])]];
  const caps = [zones.focused.length, zones.opposing.length, zones.neutral.length];
  if (teams.some((team, i) => team.length && !caps[i])) return null;
  const pages = Math.max(...teams.map((team, i) => team.length ? Math.ceil(team.length / caps[i]) : 0));
  if (pages <= 1) return { sides };
  const index = Math.max(0, Math.min(requested, pages - 1));
  const start = teams.reduce((first, team, i) => {
    const member = team.findIndex((a) => a.address === (resolved.focus ?? resolved.focusedRoot));
    return member === -1 ? first : Math.floor(member / caps[i]);
  }, 0);
  const offset = (index + start) % pages;
  const [left, right, center] = teams.map((team, i) => {
    if (team.length <= caps[i]) return team;
    const from = Math.min(team.length - 1, offset * caps[i]);
    return team.slice(from, from + caps[i]);
  });
  const visible = new Set([...left, ...right, ...center].map((a) => a.address));
  return { page: index, pages, sides: { left, right, neutral: center.filter((a) => a !== sides.referee),
    referee: center.includes(sides.referee) ? sides.referee : null },
    offPage: (resolved.links ?? []).filter(({ a, b }) => visible.has(a) !== visible.has(b)) };
}

function planArena(resolved, map, geometry, focusedPerson, page) {
  if (!resolved?.focusedRoot || !geometry.zones.focused || !geometry.zones.opposing
    || !geometry.zones.neutral || !geometry.zones.player || !geometry.anchors.entrance) return null;
  const entrance = geometry.anchors.entrance;
  const available = (zone) => zone.filter((a) => a.x !== entrance.x || a.y !== entrance.y);
  const zones = { focused: available(geometry.zones.focused), opposing: available(geometry.zones.opposing),
    neutral: available(geometry.zones.neutral) };
  if (!zones.focused.length || !zones.opposing.length) return null;
  const staging = resolved.kind === "talk"
    ? talkPage(resolved, zones.focused.length, zones.opposing.length, page)
    : declaredPage(resolved, zones, page);
  const sides = staging?.sides;
  if (!sides?.left?.length || !sides.right?.length || !Array.isArray(sides.neutral)
    || sides.left.length > geometry.zones.focused.length || sides.right.length > geometry.zones.opposing.length) return null;
  const { neutral, referee } = sides;
  const center = referee ? [...neutral, referee] : neutral;
  if (center.length > geometry.zones.neutral.length) return null;
  const { left, right, pairCount } = arenaOrder(sides.left, sides.right, resolved.links);
  const used = new Set([keyOf(geometry.anchors.entrance.x, geometry.anchors.entrance.y)]);
  const focusedSpots = [], opposingSpots = [];
  const lz = geometry.zones.focused.filter((tile) => isWalkTile(map, tile));
  const rz = geometry.zones.opposing.filter((tile) => isWalkTile(map, tile));
  const free = (a) => !used.has(keyOf(a.x, a.y));
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const l = lz.find((a) => free(a) && rz.some((b) => b.y === a.y && b.x !== a.x && free(b)));
    if (!l) break;
    const r = rz.find((b) => b.y === l.y && b.x !== l.x && free(b));
    focusedSpots.push(reserveAnchor(map, l, used));
    opposingSpots.push(reserveAnchor(map, r, used));
  }
  const lRest = reserveZone(map, lz, left.length - focusedSpots.length, used);
  const rRest = reserveZone(map, rz, right.length - opposingSpots.length, used);
  const neutralSpots = reserveZone(map, geometry.zones.neutral, center.length, used);
  const playerAnchor = reserveZone(map, geometry.zones.player, 1, used)?.[0];
  if (!lRest || !rRest || !neutralSpots || !playerAnchor) return null;
  focusedSpots.push(...lRest);
  opposingSpots.push(...rRest);
  const place = (entries, anchors, face, side) => entries.map((entry, i) => actor(
    `${entry.role ?? "talk"}-${entry.address}`, entry.person, anchors[i], face, {
      type: entry.person.kind === "shell" ? "walker" : "pokemon",
      sprite: entry.person.kind === "shell" ? entry.person.trainer : entry.person.species, role: entry.role ?? "talk", side,
      source: entry.source, scale: 1, subParent: entry.source === "sub" ? entry.rootAddress : null,
    },
  ));
  const duelSpots = [...focusedSpots.slice(0, pairCount), ...opposingSpots.slice(0, pairCount)];
  const mean = (axis) => Math.round(duelSpots.reduce((sum, a) => sum + a[axis], 0) / duelSpots.length);
  return completePlan({
    id: "arena",
    cue: "challenge",
    entrance: { ...geometry.anchors.entrance },
    actors: [
      ...place(left, focusedSpots, "right", "focused"),
      ...place(right, opposingSpots, "left", "opposing"),
      ...place(center, neutralSpots, "down", "neutral"),
    ],
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: playerAnchor,
      face: "right",
      footprint: [1, 1],
    },
    effects: [],
    links: resolved.links,
    page: staging?.page ?? 0,
    pages: staging?.pages ?? 1,
    offPage: staging?.offPage ?? [],
    cameraTile: { x: mean("x"), y: mean("y") },
    allowEncounters: geometry.allowEncounters,
    motionActive: false,
    suppressWeather: false,
  }, map);
}

function planLegends(resolved, map, geometry, focusedPerson) {
  const { groudon, observer, rayquaza, kyogre } = geometry.terrainAnchors ?? {};
  if (resolved.challengers.length !== 2 || resolved.arbitrators.length !== 1
    || !groudon || !rayquaza || !kyogre || !observer) return null;
  const [first, second] = resolved.challengers;
  const official = resolved.arbitrators[0];
  const subParentOf = (entry) => entry.source === "sub" ? entry.rootAddress : null;
  return completePlan({
    id: "legends",
    cue: "arbitration",
    actors: [
      actor(`legend-${first.address}`, first.person, groudon, faceToward(groudon.x, groudon.y, kyogre.x, kyogre.y), {
        type: "walker", sprite: "groudon", role: first.role, animate: true, subParent: subParentOf(first),
        terrain: "ground", phase: "duel",
        footprint: geometry.footprints.groudon ?? [2, 2],
      }),
      actor(`legend-${official.address}`, official.person, rayquaza, "down", {
        type: "walker", sprite: "rayquaza", role: "arbitrate", subParent: subParentOf(official),
        terrain: "air", phase: "ray",
        footprint: geometry.footprints.rayquaza ?? [4, 4],
      }),
      actor(`legend-${second.address}`, second.person, kyogre, faceToward(kyogre.x, kyogre.y, groudon.x, groudon.y), {
        type: "walker", sprite: "kyogre", role: second.role, animate: true, subParent: subParentOf(second),
        terrain: "water", phase: "duel",
        footprint: geometry.footprints.kyogre ?? [2, 2],
        visualOffset: geometry.visualOffsets.kyogre ?? [0, 0],
      }),
    ],
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: { ...observer },
      face: faceToward(observer.x, observer.y, groudon.x, groudon.y),
      footprint: [1, 1],
      terrain: "water",
      phase: "duel",
    },
    effects: [],
    links: resolved.links,
    cameraTile: { x: 31, y: 41 },
    allowEncounters: geometry.allowEncounters,
    motionActive: true,
    suppressWeather: true,
  }, map);
}

export function planScene({ resolved, map, geometry = map?.scene, focusedPerson = null, townInfo = null, page = 0 } = {}) {
  if (!resolved?.id || !map || !geometry || geometry.kind !== resolved.id) return null;
  if (resolved.id === "gym") return planGym(resolved, map, geometry, focusedPerson, townInfo);
  if (resolved.id === "center") return planCenter(resolved, map, geometry, focusedPerson);
  if (resolved.id === "house") return planHouse(resolved, map, geometry, focusedPerson);
  if (resolved.id === "arena") return planArena(resolved, map, geometry, focusedPerson, page);
  if (resolved.id === "legends") return planLegends(resolved, map, geometry, focusedPerson);
  return null;
}

export function sceneFrame(plan, tick = 0, animated = true, { forceRay = false } = {}) {
  if (!plan) return null;
  const legendsPhase = plan.id === "legends" ? Math.abs(Math.floor(tick)) % 16 : 0;
  const rayActive = plan.id === "legends" && (forceRay || (animated && legendsPhase >= 12));
  const actors = plan.actors.map((entry) => {
    const path = entry.path?.length ? entry.path : [entry.anchor];
    const anchor = animated && entry.mode === "roam" ? path[Math.abs(Math.floor(tick)) % path.length] : path[0];
    const next = animated && entry.mode === "roam" ? path[(Math.abs(Math.floor(tick)) + 1) % path.length] : null;
    const face = next && (next.x !== anchor.x || next.y !== anchor.y)
      ? faceToward(anchor.x, anchor.y, next.x, next.y)
      : entry.face;
    const pixelOffsetX = animated && plan.id === "legends" && !rayActive
      ? entry.sprite === "groudon" && legendsPhase === 4 ? 8
        : entry.sprite === "kyogre" && legendsPhase === 9 ? -8
          : 0
      : 0;
    const pixelOffsetY = entry.sprite === "rayquaza"
      ? (animated ? [-16, -12, -8, -12][Math.abs(Math.floor(tick)) % 4] : -8)
      : 0;
    const hidden = plan.id === "legends"
      ? (rayActive ? entry.phase !== "ray" : entry.phase === "ray")
      : false;
    return { ...entry, anchor: { ...anchor }, face, hidden, pixelOffsetX, pixelOffsetY };
  });
  let active = [];
  if (plan.id === "center") {
    if (!animated) {
      active = plan.cue === "compaction" ? [2, 3] : [0, 1, 2, 3, 4, 5];
    } else if (plan.cue === "compaction") {
      active = [[0, 1, 2, 3, 4, 5], [0, 1, 4, 5], [2, 3]][Math.abs(Math.floor(tick)) % 3];
    } else if (plan.cue === "failure") {
      active = [0, 1, 2, 3, 4, 5];
    } else {
      const phase = Math.abs(Math.floor(tick)) % 8;
      active = phase < 6 ? [phase] : [0, 1, 2, 3, 4, 5];
    }
  }
  const effects = plan.effects.map((entry) => ({
    ...entry,
    active: entry.group === "machine-ball"
      ? active.includes(entry.index)
      : entry.group === "failure" && plan.cue === "failure",
  }));
  return {
    ...plan,
    actors,
    effects,
    playerHidden: plan.id === "legends" && rayActive,
    weather: plan.id === "legends" && !rayActive ? "rain" : null,
    motionActive: animated && plan.motionActive,
  };
}
