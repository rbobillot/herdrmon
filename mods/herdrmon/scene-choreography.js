// Pure edition-driven scene geometry and choreography. No GPUI, Herdr state, or timers.

import {
  disjointWalkPaths,
  faceToward,
  isWalkTile,
  keyOf,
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
    const anchor = geometry.anchors[name];
    if (!anchor) throw new Error(`scene unique anchor is missing: ${spec.kind}.${name}`);
    const key = keyOf(anchor.x, anchor.y);
    if (unique.has(key)) throw new Error(`scene anchors overlap: ${spec.kind}.${name}`);
    unique.add(key);
  }
  const fixedFootprints = Object.entries(geometry.footprints)
    .filter(([name]) => geometry.anchors[name])
    .map(([name, footprint]) => ({ name, bounds: boundsFor(geometry.anchors[name], footprint) }));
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
  if (!plan?.player?.anchor || !isWalkTile(map, plan.player.anchor)) return null;
  const bases = new Set();
  for (const actor of plan.actors) {
    if (!actor?.anchor || !isWalkTile(map, actor.anchor)) return null;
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
      bounds: boundsFor(actor.anchor, actor.footprint ?? [1, 1]),
    })),
    { id: plan.player.id, bounds: boundsFor(plan.player.anchor, plan.player.footprint ?? [1, 1]) },
  ];
  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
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

function planGym(resolved, map, geometry, focusedPerson, townInfo) {
  const { leader, partner, player } = geometry.anchors;
  if (!leader || !partner || !player || !focusedPerson) return null;
  return completePlan({
    id: "gym",
    cue: resolved.cue ?? "verification",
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
  const { nurse, partner, player } = geometry.anchors;
  const machine = geometry.effects.machineBalls;
  if (!nurse || !partner || !player || !machine || !focusedPerson) return null;
  return completePlan({
    id: "center",
    cue: resolved.cue ?? "recovery",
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
  if (!focusedPerson || !geometry.anchors.player || !geometry.zones.rest || !geometry.zones.roam) return null;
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
        mode: resting ? "rest" : roaming ? "roam" : "stand",
        path: path ?? [{ ...anchor }],
      },
    )),
  ];
  return completePlan({
    id: "house",
    cue: resolved.cue ?? "rest",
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

function planArena(resolved, map, geometry, focusedPerson) {
  if (!resolved?.focusedRoot || !geometry.zones.focused || !geometry.zones.opposing
    || !geometry.zones.neutral || !geometry.zones.player) return null;
  const focusedSide = resolved.challengers.filter((entry) => entry.rootAddress === resolved.focusedRoot);
  const opposing = resolved.challengers.filter((entry) => entry.rootAddress !== resolved.focusedRoot);
  if (!focusedSide.length || !opposing.length) return null;
  const used = new Set();
  const focusedSpots = reserveZone(map, geometry.zones.focused, focusedSide.length, used);
  const opposingSpots = reserveZone(map, geometry.zones.opposing, opposing.length, used);
  const neutralSpots = reserveZone(map, geometry.zones.neutral, resolved.arbitrators.length, used);
  const playerAnchor = reserveZone(map, geometry.zones.player, 1, used)?.[0];
  if (!focusedSpots || !opposingSpots || !neutralSpots || !playerAnchor) return null;
  const actors = [
    ...focusedSide.map((entry, index) => actor(`challenger-${entry.address}`, entry.person, focusedSpots[index], "right", {
      type: "pokemon",
      sprite: entry.person.species,
      role: "challenge",
      side: "focused",
      source: entry.source,
      scale: 1,
    })),
    ...opposing.map((entry, index) => actor(`challenger-${entry.address}`, entry.person, opposingSpots[index], "left", {
      type: "pokemon",
      sprite: entry.person.species,
      role: "challenge",
      side: "opposing",
      source: entry.source,
      scale: 1,
    })),
    ...resolved.arbitrators.map((entry, index) => actor(`arbitrator-${entry.address}`, entry.person, neutralSpots[index], "down", {
      type: "pokemon",
      sprite: entry.person.species,
      role: "arbitrate",
      side: "neutral",
      source: entry.source,
      scale: 1,
    })),
  ];
  return completePlan({
    id: "arena",
    cue: "challenge",
    actors,
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: playerAnchor,
      face: "right",
      footprint: [1, 1],
    },
    effects: [],
    cameraTile: { x: Math.round((focusedSpots[0].x + opposingSpots[0].x) / 2), y: focusedSpots[0].y },
    allowEncounters: geometry.allowEncounters,
    motionActive: false,
    suppressWeather: false,
  }, map);
}

function planLegends(resolved, map, geometry, focusedPerson) {
  const { groudon, rayquaza, kyogre, observer } = geometry.anchors;
  if (resolved.challengers.length !== 2 || resolved.arbitrators.length !== 1
    || !groudon || !rayquaza || !kyogre || !observer) return null;
  const [first, second] = resolved.challengers;
  const official = resolved.arbitrators[0];
  return completePlan({
    id: "legends",
    cue: "arbitration",
    actors: [
      actor(`legend-${first.address}`, first.person, groudon, "right", {
        type: "walker", sprite: "groudon", role: "challenge",
        footprint: geometry.footprints.groudon ?? [2, 2],
      }),
      actor(`legend-${official.address}`, official.person, rayquaza, "down", {
        type: "walker", sprite: "rayquaza", role: "arbitrate",
        footprint: geometry.footprints.rayquaza ?? [4, 4],
      }),
      actor(`legend-${second.address}`, second.person, kyogre, "left", {
        type: "walker", sprite: "kyogre", role: "challenge",
        footprint: geometry.footprints.kyogre ?? [2, 2],
      }),
    ],
    player: {
      id: "scene-player",
      person: focusedPerson,
      anchor: { ...observer },
      face: faceToward(observer.x, observer.y, groudon.x, groudon.y),
      footprint: geometry.footprints.observer ?? [1, 2],
    },
    effects: [],
    cameraTile: { ...rayquaza },
    allowEncounters: geometry.allowEncounters,
    motionActive: true,
    suppressWeather: true,
  }, map);
}

export function planScene({ resolved, map, geometry = map?.scene, focusedPerson = null, townInfo = null } = {}) {
  if (!resolved?.id || !map || !geometry || geometry.kind !== resolved.id) return null;
  if (resolved.id === "gym") return planGym(resolved, map, geometry, focusedPerson, townInfo);
  if (resolved.id === "center") return planCenter(resolved, map, geometry, focusedPerson);
  if (resolved.id === "house") return planHouse(resolved, map, geometry, focusedPerson);
  if (resolved.id === "arena") return planArena(resolved, map, geometry, focusedPerson);
  if (resolved.id === "legends") return planLegends(resolved, map, geometry, focusedPerson);
  return null;
}

export function sceneFrame(plan, tick = 0, animated = true) {
  if (!plan) return null;
  const actors = plan.actors.map((entry) => {
    const path = entry.path?.length ? entry.path : [entry.anchor];
    const anchor = animated && entry.mode === "roam" ? path[Math.abs(Math.floor(tick)) % path.length] : path[0];
    const next = animated && entry.mode === "roam" ? path[(Math.abs(Math.floor(tick)) + 1) % path.length] : null;
    const face = next && (next.x !== anchor.x || next.y !== anchor.y)
      ? faceToward(anchor.x, anchor.y, next.x, next.y)
      : entry.face;
    const pixelOffsetY = entry.sprite === "rayquaza" && animated
      ? [-64, -32, -12, 0][Math.abs(Math.floor(tick)) % 4]
      : 0;
    return { ...entry, anchor: { ...anchor }, face, pixelOffsetY };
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
    motionActive: animated && plan.motionActive,
  };
}
