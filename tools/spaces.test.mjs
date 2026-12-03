import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import * as S from "../mods/herdrmon/spaces.js";
import { isShiny, SHINY_ODDS } from "../mods/herdrmon/shiny.js";
import { MOVES_BY_TYPE, pickAttack } from "../mods/herdrmon/attacks.js";
import { extractLastAgentMessage, extractShellCommandResult, formatSpeechSnippet } from "../mods/herdrmon/speech.js";
import { TYPES } from "../mods/herdrmon/editions/pokedex.js";
import { matchTrackFiles, parseAfinfoDuration, parseTimestamp, parseTracksFile, probeHeaderDuration } from "../tools/lib/music.mjs";
import { lintWiki } from "../tools/wiki-lint.mjs";
import { transformWikiPage } from "../tools/wiki-sync.mjs";
import { GIT_CACHE_LIMIT, gitFetchArgs, networkEnabled, retainedCacheKeys } from "../mods/herdrmon/network-policy.js";

const appearanceModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "appearance.js");
const settingsModelModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "settings-model.js");
const panelsModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "panels.js");
const overlayToggleModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "overlay-toggle.js");
const blockedSeenModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "blocked-seen.js");
const scenesModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "scenes.js");
const demoScenesModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "demo-scenes.js");
const fieldModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "field.js");
const sceneChoreographyModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "scene-choreography.js");
const sanctuaryModelModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "sanctuary-model.js");

test("utility panels normalize legacy state, toggle per space, and prune only explicit live ids", async () => {
  assert.equal(fs.existsSync(panelsModule), true, "panels.js must define testable panel state");
  const P = await import(pathToFileURL(panelsModule));
  assert.deepEqual(P.readPanelState(), { version: 1, spaces: {} });
  assert.deepEqual(P.readPanelState({ a: "files", b: "invalid", c: null }), {
    version: 1,
    spaces: { a: "files", c: null },
  });
  const first = P.setPanelChoice(P.readPanelState(), "a", "changes");
  assert.equal(P.panelChoice(first, "a"), "changes");
  assert.equal(P.panelChoice(P.togglePanelChoice(first, "a", "changes"), "a"), null);
  assert.equal(P.panelChoice(P.togglePanelChoice(first, "a", "git"), "a"), "changes");
  assert.deepEqual(P.readPanelState({ version: 1, spaces: { a: "git", b: "files" } }), {
    version: 1,
    spaces: { b: "files" },
  });
  assert.deepEqual(P.setPanelChoice({ version: 1, spaces: { a: "files", stale: "git" } }, "a", "changes", ["a"]), {
    version: 1,
    spaces: { a: "changes" },
  });
  assert.deepEqual(P.readPanelShortcuts(), { files: false, changes: false });
  const shortcuts = P.setPanelShortcut(null, "files", true);
  assert.deepEqual(shortcuts, { files: true, changes: false });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 1200 }).files, { visible: true, compact: false });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 900 }).files, { visible: false, compact: true });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 900, active: "files" }).files, { visible: true, compact: true });
});

test("scene resolver keeps ordinary work in town and handles explicit scenes and grouped interactions", async () => {
  assert.equal(fs.existsSync(scenesModule), true, "scenes.js must define the pure scene resolver");
  const S = await import(pathToFileURL(scenesModule));
  const person = (address, title, labels = {}, name = "Agent", status = "working") => ({
    address, title, tabName: title, labels, name, status, kind: "agent", subs: [],
  });
  assert.equal(S.sceneForPerson(person("a", "run unit tests")), "gym");
  assert.equal(S.sceneForPerson(person("a", "install dependencies")), "mart");
  assert.equal(S.sceneForPerson(person("a", "run unit tests", { "herdrmon.scene": "lab" })), "lab");
  assert.equal(S.sceneForPerson(person("a", "ordinary coding")), "town");
  assert.equal(S.sceneForPerson(person("a", "finished", {}, "Agent", "done")), "town");
  assert.equal(S.sceneForPerson(person("a", "idle")), "town");
  assert.equal(S.sceneForPerson(person("a", "rest after review")), "house");
  assert.deepEqual(S.sceneSignal(person("a", "ordinary coding", { "herdrmon.activity": "idle" })), {
    id: "house", cue: "rest", source: "activity",
  });
  assert.deepEqual(S.sceneSignal(person("a", "failed", { "herdrmon.scene": "center" })), {
    id: "center", cue: "failure", source: "explicit",
  });
  assert.deepEqual(S.sceneSignal(person("a", "compaction", {
    "herdrmon.scene": "center",
    "herdrmon.activity": "failure",
  })), {
    id: "center", cue: "failure", source: "explicit",
  });
  assert.deepEqual(S.sceneSignal(person("a", "ordinary coding", { "herdrmon.scene": "center" })), {
    id: "center", cue: "recovery", source: "explicit",
  });

  const legends = [
    person("a", "review", { "herdrmon.interaction": "challenge:g1" }),
    person("b", "review", { "herdrmon.interaction": "challenge:g1" }),
    person("c", "judge", { "herdrmon.interaction": "arbitrate:g1" }),
  ];
  assert.equal(S.resolveScene(legends, { focusedAddress: "a" }).id, "legends");
  assert.deepEqual(S.resolveScene(legends, { focusedAddress: "a" }).challengers.map((p) => p.rootAddress), ["a", "b"]);
  const arena = [
    ...legends.slice(0, 2),
    person("d", "critic", { "herdrmon.interaction": "challenge:g1" }),
  ];
  assert.equal(S.resolveScene(arena, { focusedAddress: "a" }).id, "arena");
  assert.equal(S.resolveScene(arena, { focusedAddress: "outside" }).id, "town");
  assert.equal(S.resolveScene([
    ...legends,
    person("d", "judge", { "herdrmon.interaction": "arbitrate:g1" }),
  ], { focusedAddress: "a" }).id, "gym");
  assert.equal(S.resolveScene(arena, { focusedAddress: "c" }).id, "town");
  assert.equal(S.resolveScene([
    person("a", "review", {
      "herdrmon.scene": "lab",
      "herdrmon.interaction": "challenge:g1",
    }),
    ...legends.slice(1),
  ], { focusedAddress: "a" }).id, "lab");

  const fallback = person("parent", "coordinate", {}, "Agent", "working");
  fallback.subs = [
    { address: "s1", name: "challenger", status: "working", labels: {} },
    { address: "s2", name: "opponent", status: "working", labels: {} },
    { address: "s3", name: "judge", status: "working", labels: {} },
  ];
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "legends");
  fallback.subs[2].status = "idle";
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "town");
  fallback.subs = [
    { address: "s1", name: "challenger", status: "working", labels: { "herdrmon.interaction": "challenge:g1" } },
    { address: "s2", name: "opponent", status: "working", labels: { "herdrmon.interaction": "challenge:g2" } },
  ];
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "town");

  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "petalburg", interior: false },
    { spaceId: "a", mapKey: "route117", interior: false },
  ), "fly");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "petalburg", interior: false },
    { spaceId: "a", mapKey: "gym", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "petalburg", interior: false },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "center", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "center", interior: true },
    { spaceId: "a", mapKey: "house", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "gym", interior: true },
  ), "same");
});

test("demo scene fixtures exercise every production scene without aliasing the town cast", async () => {
  const [S, D] = await Promise.all([
    import(pathToFileURL(scenesModule)),
    import(pathToFileURL(demoScenesModule)),
  ]);
  const base = [
    {
      kind: "agent",
      address: "demo0",
      space: "demo",
      focused: true,
      status: "working",
      title: "fix login",
      tabName: "fix login",
      labels: {},
      subs: [
        { address: "demo0-0", parent: "demo0", status: "working", labels: {} },
        { address: "demo0-1", parent: "demo0", status: "working", labels: {} },
        { address: "demo0-2", parent: "demo0", status: "idle", labels: {} },
      ],
    },
    ...["demo1", "demo2", "demo3"].map((address) => ({
      kind: "agent", address, space: "demo", focused: false, status: "idle",
      title: "ordinary coding", tabName: "ordinary coding", labels: {}, subs: [],
    })),
  ];

  for (const id of D.DEMO_SCENE_IDS) {
    const fixture = D.demoSceneCast(base, id);
    assert.notStrictEqual(fixture, base);
    const resolved = S.resolveScene(fixture, { focusedAddress: "demo0" });
    assert.equal(resolved.id, id);
    if (id === "arena") {
      assert.equal(resolved.challengers.some(({ rootAddress }) => rootAddress !== resolved.focusedRoot), true);
    }
  }
  assert.strictEqual(D.demoSceneCast(base, "unknown"), base);
  assert.equal(base[0].labels["herdrmon.scene"], undefined);
  assert.equal(base[1].labels["herdrmon.interaction"], undefined);
  assert.equal(base[0].subs[0].status, "working");
  assert.equal(base[0].subs[2].status, "idle");
  assert.notEqual(D.demoCacheKey("emerald", "gym"), D.demoCacheKey("emerald", "center"));
  assert.equal(D.demoCacheKey("emerald", "unknown"), "emerald:town");
  const modelSource = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "model.js"), "utf8");
  assert.match(modelSource, /const key = demoCacheKey\(X\.key, demoScene\)/);
  assert.match(modelSource, /_demoCastCache\[key\]/);
});

test("shared placement keeps entities unique and uses additional real-map pasture pages when dense", async () => {
  assert.equal(fs.existsSync(fieldModule), true, "field.js must define shared pure placement");
  const F = await import(pathToFileURL(fieldModule));
  const walk = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) walk.push([x, y, y === 3 ? 1 : 0]);
  const map = { town: [0, 0, 10, 8], walk };
  const people = Array.from({ length: 5 }, (_, i) => ({
    kind: "agent", address: `a${i}`, status: i % 2 ? "working" : "idle", subs: [],
  }));
  const placed = F.placeCast(people, map, "fixture", { strict: true });
  assert.equal(Object.keys(placed.out).length, people.length);
  assert.equal(placed.overflow.length, 0);
  assert.ok(placed.reservedTiles.size >= people.length);
  for (const key of placed.reservedTiles) assert.equal(placed.walkSet.has(key), true);
  assert.deepEqual(F.bfsPath(placed.walkSet, 0, 0, 3, 0)?.at(-1), [3, 0]);
  const crew = [{ kind: "agent", address: "lead", status: "working", subs: Array.from({ length: 4 }, (_, i) => ({ address: `sub${i}` })) }];
  const crewPage = F.placePastures(crew, map, "crew")[0];
  assert.equal(crewPage.out.lead.subSpots.length, crew[0].subs.length);
  assert.equal(new Set(crewPage.out.lead.subSpots.map(({ x, y }) => `${x},${y}`)).size, crew[0].subs.length);

  const denseMap = { town: [0, 0, 5, 5], walk: Array.from({ length: 25 }, (_, i) => [i % 5, Math.floor(i / 5), 0]) };
  const dense = Array.from({ length: 12 }, (_, i) => ({ kind: "agent", address: `dense${i}`, status: "idle", subs: [] }));
  const pages = F.placePastures(dense, denseMap, "dense");
  assert.ok(pages.length > 1);
  assert.deepEqual(pages.flatMap((page) => Object.keys(page.out)).sort(), dense.map((p) => p.address).sort());
  for (const page of pages) {
    assert.equal(new Set(page.reservedTiles).size, page.reservedTiles.size);
    for (const key of page.reservedTiles) assert.equal(page.walkSet.has(key), true);
  }

  const subBattle = [{
    kind: "agent",
    address: "idle-parent",
    status: "idle",
    subs: [
      { address: "working-a", status: "working" },
      { address: "waiting", status: "idle" },
      { address: "working-b", status: "working" },
    ],
  }];
  const battle = F.placeCast(subBattle, map, "sub-battle", { strict: true });
  const battleSpot = battle.out["idle-parent"];
  const targets = battleSpot.subWildSpots.filter(Boolean);
  assert.equal(targets.length, 2);
  assert.equal(battleSpot.subWildSpots[1], null);
  assert.equal(new Set(targets.map(({ x, y }) => `${x},${y}`)).size, targets.length);
  for (const target of targets) {
    const key = `${target.x},${target.y}`;
    assert.equal(battle.walkSet.has(key), true);
    assert.equal(battle.entityTiles.has(key), true);
    assert.equal(battleSpot.subSpots.some((spot) => spot.x === target.x && spot.y === target.y), false);
  }
  const fullBattle = F.placeCast([{
    ...subBattle[0],
    address: "working-parent",
    status: "working",
  }], map, "full-battle", { strict: true });
  const fullSpot = fullBattle.out["working-parent"];
  const allTargets = [fullSpot.wildSpot, ...fullSpot.subWildSpots.filter(Boolean)];
  assert.equal(allTargets.length, 3);
  assert.equal(new Set(allTargets.map(({ x, y }) => `${x},${y}`)).size, allTargets.length);
  const tinyActive = F.placeCast(subBattle, {
    town: [0, 0, 2, 2],
    walk: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]],
  }, "too-dense");
  assert.deepEqual(Object.keys(tinyActive.out), []);
  assert.deepEqual(tinyActive.overflow.map((p) => p.address), ["idle-parent"]);
});

test("scene choreography plans verified, unique actors and deterministic static frames", async () => {
  assert.equal(fs.existsSync(sceneChoreographyModule), true, "scene-choreography.js must define pure scene plans");
  const C = await import(pathToFileURL(sceneChoreographyModule));
  const S = await import(pathToFileURL(scenesModule));
  const gridMap = (w = 24, h = 14) => ({
    town: [10, 20, w, h],
    walk: Array.from({ length: w * h }, (_, i) => [10 + (i % w), 20 + Math.floor(i / w), 0]),
  });
  const focused = {
    kind: "agent", address: "a", space: "s1", status: "idle", focused: true,
    species: "treecko", subs: [
      { address: "a-1", status: "idle", species: "ralts" },
      { address: "a-2", status: "idle", species: "aron" },
      { address: "a-3", status: "working", species: "wingull" },
    ],
  };
  const compile = (spec, map = gridMap()) => {
    map.scene = C.compileSceneGeometry(map, spec);
    return map;
  };
  assert.throws(() => compile({
    kind: "overlap",
    anchors: { left: [5, 5], right: [6, 5] },
    footprints: { left: [2, 2], right: [2, 2] },
  }), /footprints overlap/);
  const allBasesWalk = (plan, map) => {
    const walk = new Set(map.walk.map(([x, y]) => `${x},${y}`));
    for (const actor of plan.actors) {
      assert.equal(actor.terrain
        ? C.isTerrainTile(map, actor.terrain, actor.anchor)
        : walk.has(`${actor.anchor.x},${actor.anchor.y}`), true, actor.id);
    }
    assert.equal(plan.player.terrain
      ? C.isTerrainTile(map, plan.player.terrain, plan.player.anchor)
      : walk.has(`${plan.player.anchor.x},${plan.player.anchor.y}`), true, "player");
    if (plan.entrance) assert.equal(walk.has(`${plan.entrance.x},${plan.entrance.y}`), true, "entrance");
    for (const effect of plan.effects) assert.equal(walk.has(`${effect.base.x},${effect.base.y}`), true, effect.id);
  };
  const noFootprintOverlap = (plan) => {
    for (let i = 0; i < plan.footprints.length; i++) {
      for (let j = i + 1; j < plan.footprints.length; j++) {
        if (plan.footprints[i].phase && plan.footprints[j].phase
          && plan.footprints[i].phase !== plan.footprints[j].phase) continue;
        assert.equal(C.boundsOverlap(plan.footprints[i].bounds, plan.footprints[j].bounds), false,
          `${plan.footprints[i].id} overlaps ${plan.footprints[j].id}`);
      }
    }
  };

  const gymMap = compile({
    kind: "gym", allowEncounters: false,
    anchors: { leader: [5, 2], player: [5, 3], partner: [4, 3], entrance: [5, 12] },
    unique: ["leader", "player", "partner", "entrance"],
  });
  const gym = C.planScene({
    resolved: { id: "gym", cue: "verification" },
    map: gymMap,
    focusedPerson: focused,
    townInfo: { leader: "roxanne" },
  });
  assert.deepEqual(gym.actors.map(({ id }) => id), ["focused-partner", "gym-leader"]);
  assert.equal(gym.actors.find((actor) => actor.id === "focused-partner").face, "right");
  assert.equal(gym.actors.find((actor) => actor.id === "gym-leader").face, "down");
  assert.equal(gym.player.face, "up");
  assert.deepEqual(gym.entrance, gymMap.scene.anchors.entrance);
  assert.equal(gym.allowEncounters, false);
  allBasesWalk(gym, gymMap);
  noFootprintOverlap(gym);

  const centerMap = compile({
    kind: "center", allowEncounters: false,
    anchors: { nurse: [7, 4], partner: [6, 5], player: [8, 5], machineBase: [7, 4], entrance: [7, 12] },
    unique: ["nurse", "partner", "player", "entrance"],
    effects: {
      machineBalls: {
        base: "machineBase",
        offsets: [[-3, -1.5], [-2.2, -1.5], [-1.4, -1.5], [-0.6, -1.5], [0.2, -1.5], [1, -1.5]],
      },
    },
  });
  for (const [cue, expected] of [["recovery", 6], ["compaction", 2], ["failure", 6]]) {
    const center = C.planScene({ resolved: { id: "center", cue }, map: centerMap, focusedPerson: focused });
    const frame = C.sceneFrame(center, 5, false);
    assert.equal(frame.effects.filter((effect) => effect.kind === "pokeball_glow" && effect.active).length, expected);
    assert.equal(frame.effects.filter((effect) => effect.group === "failure" && effect.active).length, cue === "failure" ? 2 : 0);
    assert.equal(frame.motionActive, false);
    assert.equal(center.allowEncounters, false);
    allBasesWalk(center, centerMap);
    noFootprintOverlap(center);
  }

  const houseMap = compile({
    kind: "house", allowEncounters: false,
    anchors: { player: [2, 10], entrance: [4, 12] },
    zones: {
      rest: { rect: [2, 2, 2, 5], min: 4 },
      roam: { rect: [6, 2, 10, 8], min: 24 },
    },
  });
  const house = C.planScene({ resolved: { id: "house", cue: "rest" }, map: houseMap, focusedPerson: focused });
  assert.equal(house.actors.length, 1 + focused.subs.length);
  assert.equal(house.actors[0].mode, "rest");
  assert.equal(house.actors.find((actor) => actor.id === "sub-a-3").path.length, 1);
  const moving = house.actors.filter((actor) => actor.path.length > 1);
  assert.ok(moving.length >= 1);
  const pathKeys = moving.flatMap((actor) => actor.path.map(({ x, y }) => `${x},${y}`));
  assert.equal(new Set(pathKeys).size, pathKeys.length);
  assert.equal(C.sceneFrame(house, 0, false).motionActive, false);
  assert.equal(C.sceneFrame(house, 1, true).motionActive, true);
  allBasesWalk(house, houseMap);

  const arenaPeople = [
    { ...focused, labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "b", space: "s2", species: "mudkip", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "c", space: "s3", species: "torchic", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "d", space: "s4", species: "ralts", focused: false, subs: [], labels: { "herdrmon.interaction": "arbitrate:g" } },
  ];
  const arenaResolved = S.resolveScene(arenaPeople, { focusedAddress: "a" });
  const arenaMap = compile({
    kind: "arena", allowEncounters: false,
    anchors: { entrance: [12, 12] },
    zones: {
      focused: { rect: [2, 2, 5, 10], min: 16 },
      opposing: { rect: [15, 2, 5, 10], min: 16 },
      neutral: { rect: [10, 2, 2, 10], min: 8 },
      player: { rect: [0, 2, 1, 10], min: 4 },
    },
  });
  const arena = C.planScene({ resolved: arenaResolved, map: arenaMap, focusedPerson: arenaPeople[0] });
  assert.equal(arena.actors.length, arenaResolved.participants.length);
  assert.equal(arena.actors.filter((actor) => actor.role === "challenge").length, 3);
  assert.equal(arena.actors.filter((actor) => actor.role === "arbitrate").length, 1);
  assert.equal(arena.player.id, "scene-player");
  assert.equal(new Set(arena.actors.map((actor) => actor.person.address)).size, arena.actors.length);
  assert.equal(arena.allowEncounters, false);
  allBasesWalk(arena, arenaMap);
  noFootprintOverlap(arena);

  const legendsPeople = [
    { ...focused, labels: { "herdrmon.interaction": "challenge:l" } },
    { ...focused, address: "b", space: "s2", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:l" } },
    { ...focused, address: "judge", space: "s3", focused: false, subs: [], labels: { "herdrmon.interaction": "arbitrate:l" } },
  ];
  const legendsGrid = gridMap();
  legendsGrid.ground = [[13, 30]];
  legendsGrid.water = [[20, 25], [28, 30]];
  const legendsMap = compile({
    kind: "legends", allowEncounters: false,
    terrainAnchors: {
      groudon: { terrain: "ground", at: [3, 10] },
      observer: { terrain: "water", at: [10, 5] },
      rayquaza: { terrain: "air", at: [10, 10] },
      kyogre: { terrain: "water", at: [18, 10] },
    },
    unique: ["groudon", "rayquaza", "kyogre", "observer"],
    footprints: {
      groudon: [2, 2], rayquaza: [4, 4], kyogre: [2, 2],
    },
    visualOffsets: { kyogre: [0, 32] },
  }, legendsGrid);
  const legends = C.planScene({
    resolved: S.resolveScene(legendsPeople, { focusedAddress: "a" }),
    map: legendsMap,
    focusedPerson: legendsPeople[0],
  });
  assert.deepEqual(legends.actors.map(({ sprite }) => sprite), ["groudon", "rayquaza", "kyogre"]);
  assert.deepEqual(legends.actors.map(({ person }) => person.address), ["a", "judge", "b"]);
  assert.deepEqual(legends.actors.find((actor) => actor.sprite === "kyogre").visualOffset, [0, 32]);
  assert.equal(legends.player.id, "scene-player");
  const duelFrame = C.sceneFrame(legends, 0, false);
  assert.equal(duelFrame.actors.find((actor) => actor.sprite === "rayquaza").hidden, true);
  assert.equal(duelFrame.actors.find((actor) => actor.sprite === "rayquaza").pixelOffsetY, -8);
  assert.equal(duelFrame.playerHidden, false);
  assert.equal(duelFrame.weather, "rain");
  const rayFrame = C.sceneFrame(legends, 12, true);
  assert.equal(rayFrame.actors.find((actor) => actor.sprite === "rayquaza").hidden, false);
  assert.equal(rayFrame.actors.find((actor) => actor.sprite === "groudon").hidden, true);
  assert.equal(rayFrame.playerHidden, true);
  assert.equal(rayFrame.weather, null);
  assert.deepEqual(legends.actors.map(({ terrain }) => terrain ?? null), ["ground", "air", "water"]);
  assert.equal(legends.player.terrain, "water");
  assert.equal(legends.suppressWeather, true);
  allBasesWalk(legends, legendsMap);
  noFootprintOverlap(legends);

  const denseArenaMap = compile({
    kind: "arena", allowEncounters: false,
    anchors: { entrance: [9, 1] },
    zones: {
      focused: { rect: [1, 1, 1, 1], min: 1 },
      opposing: { rect: [3, 1, 1, 1], min: 1 },
      neutral: { rect: [5, 1, 1, 1], min: 1 },
      player: { rect: [7, 1, 1, 1], min: 1 },
    },
  });
  assert.equal(C.planScene({ resolved: arenaResolved, map: denseArenaMap, focusedPerson: arenaPeople[0] }), null);
});

test("Sanctuary model filters, groups, and navigates spatially without changing the full herd", async () => {
  assert.equal(fs.existsSync(sanctuaryModelModule), true, "sanctuary-model.js must define pure Sanctuary behavior");
  const M = await import(pathToFileURL(sanctuaryModelModule));
  const herd = [
    { address: "a", status: "blocked", space: "s1", town: "LITTLEROOT" },
    { address: "b", status: "working", space: "s1", town: "LITTLEROOT" },
    { address: "c", status: "idle", space: "s2", town: "OLDALE" },
  ];
  assert.deepEqual(M.filterSanctuary(herd, "blocked").map((p) => p.address), ["a"]);
  assert.deepEqual(M.filterSanctuary(herd, "working").map((p) => p.address), ["b"]);
  assert.deepEqual(M.filterSanctuary(herd, "all"), herd);
  assert.deepEqual(M.groupSanctuary(herd, "space").map((g) => [g.label, g.people.length]), [["s1", 2], ["s2", 1]]);
  assert.deepEqual(M.groupSanctuary(herd, "town").map((g) => g.label), ["LITTLEROOT", "OLDALE"]);
  const spots = { a: { x: 1, y: 1 }, b: { x: 5, y: 1 }, c: { x: 1, y: 5 } };
  assert.equal(M.spatialNeighbor("a", "right", herd, spots), "b");
  assert.equal(M.spatialNeighbor("a", "down", herd, spots), "c");
});

test("game colorways keep legacy sprite keys while exposing version names and distinct chrome", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.COLORWAY_KEYS, ["green", "red", "blue"]);
  assert.deepEqual(A.COLORWAY_KEYS.map((key) => A.colorway(key).label), ["Emerald", "Ruby", "Sapphire"]);
  assert.equal(A.colorway("unknown").key, "green");
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).chrome)).size, 3);
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).bright)).size, 3);
  assert.equal(A.needsCompactColorPicker(14), false);
  assert.equal(A.needsCompactColorPicker(15), true);
  assert.equal(A.needsCompactColorPicker(20), true);
  const modDir = path.join(import.meta.dirname, "..", "mods", "herdrmon");
  const modSources = fs.readdirSync(modDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(modDir, name), "utf8"));
  const optionsSource = fs.readFileSync(path.join(modDir, "options.js"), "utf8");
  assert.equal(modSources.some((source) => /\bP\.emerald(?:Lo)?\b/.test(source)), false);
  assert.match(fs.readFileSync(path.join(modDir, "bar.js"), "utf8"), /\.bg\(P\.versionLo\)/);
  assert.match(optionsSource, /"Game color"/);
  assert.match(optionsSource, /needsCompactColorPicker\(uiSize\(\)\)/);
  assert.match(optionsSource, /"hm-opt-tc-current"/);
  assert.match(optionsSource, /X\.art\.walkers\[`\$\{key\}_\$\{trainerColor\}`\]/);
});

test("typography defaults use Silkscreen pixel headings and JetBrains Mono UI text with stable design sizes", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.FONT_DEFAULTS.region, { family: "Silkscreen", size: 15 });
  assert.deepEqual(A.FONT_DEFAULTS.pixel, { family: "Silkscreen", size: 13 });
  assert.deepEqual(A.FONT_DEFAULTS.ui, { family: "JetBrains Mono", size: 10 });
  assert.equal(A.scaleFontSize(16, A.FONT_DEFAULTS.pixel.size, A.FONT_DESIGN_SIZES.pixel), 13);
  assert.equal(A.scaleFontSize(12, A.FONT_DEFAULTS.ui.size, A.FONT_DESIGN_SIZES.ui), 10);
  const layout = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(layout.ui_font, "JetBrains Mono");
  assert.equal(layout.background, "#303030");
  assert.equal(layout.children.find((child) => child.id === "party")?.background, "#303030");
});

test("Herdrmon has a canonical layout identity and preserves the Emerald compatibility source", () => {
  const root = path.join(import.meta.dirname, "..");
  const canonical = JSON.parse(fs.readFileSync(path.join(root, "layouts", "herdrmon.json"), "utf8"));
  const legacy = JSON.parse(fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(canonical.preview, "layouts/herdrmon.svg");
  assert.deepEqual({ ...canonical, preview: undefined }, { ...legacy, preview: undefined });
  assert.equal(fs.existsSync(path.join(root, "layouts", "herdrmon.svg")), true);
  const canonicalPreview = fs.readFileSync(path.join(root, "layouts", "herdrmon.svg"), "utf8");
  const legacyPreview = fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.svg"), "utf8");
  assert.doesNotMatch(canonicalPreview, /SAVE|journal|panel knobs/i);
  assert.equal(legacyPreview, canonicalPreview);
  const keyScopes = JSON.parse(fs.readFileSync(path.join(root, "KEYS.json"), "utf8"));
  assert.deepEqual(keyScopes["layout:herdrmon"], keyScopes["layout:Herdrmon-Emerald"]);
});

test("canonical and legacy layouts expose the hidden utility stack and matching panel keys", () => {
  const root = path.join(import.meta.dirname, "..");
  const canonical = JSON.parse(fs.readFileSync(path.join(root, "layouts", "herdrmon.json"), "utf8"));
  const legacy = JSON.parse(fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "utf8"));
  const node = (rootNode, id) => rootNode.id === id
    ? rootNode
    : (rootNode.children ?? []).map((child) => node(child, id)).find(Boolean);
  const panel = node(canonical, "utility-panel");
  assert.equal(panel.hidden, true);
  assert.equal(panel.min, 280);
  assert.equal(panel.max, 900);
  const stack = node(canonical, "utility-stack");
  assert.deepEqual(stack.children.map((child) => child.id), ["utility-files", "utility-changes"]);
  assert.equal(node(canonical, "utility-files").content.mod, "files");
  assert.equal(node(canonical, "utility-changes").content.mod, "changes");
  assert.deepEqual({ ...canonical, preview: undefined }, { ...legacy, preview: undefined });

  const keys = JSON.parse(fs.readFileSync(path.join(root, "KEYS.json"), "utf8"));
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-1"], "herdrmon.files");
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-2"], "herdrmon.changes");
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-3"], undefined);
  assert.deepEqual(keys["layout:herdrmon"], keys["layout:Herdrmon-Emerald"]);
});

test("Emerald declares eight scene maps and derives exact sparse paths from upstream metadata", async () => {
  const root = path.join(import.meta.dirname, "..");
  const runtime = await import(pathToFileURL(path.join(root, "mods", "herdrmon", "editions", "emerald.js")));
  const tooling = await import(pathToFileURL(path.join(root, "tools", "editions", "emerald.mjs")));
  const locations = runtime.default.locations;
  assert.deepEqual(locations.map((location) => location.key), ["route117", "gym", "center", "house", "lab", "mart", "arena", "legends"]);
  assert.deepEqual(locations.filter((location) => location.interior).map((location) => location.key), ["gym", "center", "house", "lab", "mart", "arena"]);
  assert.deepEqual(locations.filter((location) => location.compact).map((location) => location.key), ["gym", "center", "house", "lab", "mart", "arena", "legends"]);
  const legendsLocation = locations.find((location) => location.key === "legends");
  assert.deepEqual(legendsLocation.scene.terrainAnchors.groudon, { terrain: "ground", at: [28, 44] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.observer, { terrain: "water", at: [31, 40] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.rayquaza, { terrain: "air", at: [31, 41] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.kyogre, { terrain: "water", at: [34, 42] });
  assert.deepEqual(legendsLocation.scene.visualOffsets.kyogre, [0, 64]);
  const layouts = [...runtime.default.towns, ...locations].map((entry, i) => ({
    id: entry.layout,
    blockdata_filepath: `data/layouts/Exact_${i}/map.bin`,
    border_filepath: `data/layouts/Exact_${i}/border.bin`,
  }));
  const paths = tooling.sparseMapPaths(layouts, runtime.default);
  for (let i = 0; i < layouts.length; i++) assert.ok(paths.includes(`/data/layouts/Exact_${i}/`));
  assert.ok(tooling.default.decomp.paths.includes("/data/tilesets/primary/building/"));
  const manifest = {
    towns: Object.fromEntries(runtime.default.towns.map(({ key }) => [key, { walk: [[1, 1, 0]] }])),
    locations: Object.fromEntries(locations.map(({ key }) => [key, { walk: [[1, 1, 0]] }])),
  };
  assert.equal(tooling.assertRequiredMapWalks(manifest, runtime.default), true);
  manifest.locations.gym.walk = [];
  assert.throws(() => tooling.assertRequiredMapWalks(manifest, runtime.default), /locations\.gym/);

  const strictEdition = {
    towns: [],
    locations: [{
      key: "fixture",
      scene: {
        kind: "fixture",
        anchors: { actor: [0, 0] },
        terrainAnchors: { swimmer: { terrain: "water", at: [1, 0] } },
        zones: { cast: { min: 1 } },
        effects: { glow: { base: "actor" } },
      },
    }],
  };
  const strictManifest = {
    sceneVer: 5,
    towns: {},
    locations: {
      fixture: {
        walk: [[1, 1, 0]],
        water: [[2, 1]],
        scene: {
          kind: "fixture",
          anchors: { actor: { x: 1, y: 1 } },
          terrainAnchors: { swimmer: { x: 2, y: 1, terrain: "water" } },
          zones: { cast: [{ x: 1, y: 1 }] },
          effects: { glow: { base: { x: 1, y: 1 } } },
        },
      },
    },
  };
  assert.equal(tooling.assertRequiredMapWalks(strictManifest, strictEdition), true);
  strictManifest.locations.fixture.water = [];
  assert.throws(() => tooling.assertRequiredMapWalks(strictManifest, strictEdition), /not water/);
  strictManifest.locations.fixture.water = [[2, 1]];
  delete strictManifest.locations.fixture.scene.anchors.actor;
  assert.throws(() => tooling.assertRequiredMapWalks(strictManifest, strictEdition), /anchor missing/);
});

test("Sanctuary background work and screenshot fixtures have explicit privacy guards", () => {
  const root = path.join(import.meta.dirname, "..");
  const sanctuary = fs.readFileSync(path.join(root, "mods", "herdrmon", "sanctuary.js"), "utf8");
  assert.match(sanctuary, /surfaceVisible\(\)/);
  assert.match(sanctuary, /this\.demo \|\| checking\(\)/);
  assert.match(sanctuary, /"--lines", "160"/);
  const screenshots = fs.readFileSync(path.join(root, "tools", "screenshots.sh"), "utf8");
  assert.match(screenshots, /FIXTURE_DIR=\$\(mktemp -d/);
  assert.match(screenshots, /git -C "\$FIXTURE_DIR" init/);
  assert.match(screenshots, /config core\.hooksPath \/dev\/null/);
  assert.match(screenshots, /space\.new .*\$FIXTURE_DIR/);
  assert.doesNotMatch(screenshots, /space\.new .*\$REPO/);
  assert.match(screenshots, /p\.demoScene = scene/);
  assert.match(screenshots, /docs\/scenes\.gif/);
  assert.match(screenshots, /LAYOUT_BACKUP_DIR/);
  assert.match(screenshots, /session\.sh/);
  assert.doesNotMatch(screenshots, /hc send "\$term" 'clear/);
  assert.doesNotMatch(screenshots, /hc label/);
});

test("Herdrmon settings and keys expose concise, meaningful groups", async () => {
  const root = path.join(import.meta.dirname, "..");
  assert.equal(fs.existsSync(settingsModelModule), true, "settings-model.js must define testable settings navigation");
  const model = await import(pathToFileURL(settingsModelModule));
  assert.deepEqual(model.OPTION_SECTIONS.map(({ id }) => id), ["look", "work", "sound", "tools"]);
  assert.deepEqual(model.OPTION_SECTIONS.map(({ label }) => label), ["LOOK", "WORK", "SOUND", "TOOLS"]);
  assert.equal(new Set(model.OPTION_SECTIONS.map(({ species }) => species)).size, model.OPTION_SECTIONS.length);
  assert.deepEqual(model.KEY_GROUPS.map(({ id }) => id), ["navigation", "world", "music", "settings"]);
  assert.equal(model.KEY_GROUPS.every(({ entries }) => entries.length >= 5), true);
  assert.deepEqual(model.EMULATOR_KEY_GROUPS.map(({ id }) => id), ["movement", "actions", "system"]);

  const optionsSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "options.js"), "utf8");
  const keysSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "keys.js"), "utf8");
  const barSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "bar.js"), "utf8");
  const partySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "party.js"), "utf8");
  assert.match(optionsSource, /"HERDRMON SETTINGS"/);
  assert.match(optionsSource, /OPTION_SECTIONS/);
  assert.match(keysSource, /KEY_GROUPS/);
  assert.match(keysSource, /EMULATOR_KEY_GROUPS/);
  assert.match(barSource, /role: "keys"[\s\S]*kind: "dialog"[\s\S]*width: 900[\s\S]*height: 640/);
  assert.match(optionsSource, /"Top-bar panels"/);
  assert.match(barSource, /planBarTabs\(/);
  assert.match(barSource, /hm-tabs[\s\S]*overflow_hidden\(\)/);
  assert.match(barSource, /hm-tabs-row[\s\S]*hm-tabs-more[\s\S]*hm-tab-new/);
  assert.doesNotMatch(barSource, /hm-panel-git|c === "git"/);
  assert.match(optionsSource, /text_color\(active \? P\.line : P\.paper\)/);
  assert.match(partySource, /actionBtn\("hm-sp-fly"/);
  assert.match(partySource, /actionBtn\("hm-sp-new"/);
  assert.match(partySource, /actionBtn[\s\S]*text_color\(P\.line\)/);
});

test("parseRevParse detects main checkout vs linked worktree", () => {
  const main = S.parseRevParse("/Users/a/repo\n/Users/a/repo/.git\nmain\n");
  assert.deepEqual(main, { top: "/Users/a/repo", common: "/Users/a/repo/.git", name: "repo", linked: false, branch: "main" });

  const wt = S.parseRevParse("/Users/a/.herdr/worktrees/feat-x\n/Users/a/repo/.git\nfeat/x\n");
  assert.deepEqual(wt, { top: "/Users/a/.herdr/worktrees/feat-x", common: "/Users/a/repo/.git", name: "repo", linked: true, branch: "feat/x" });
});

test("parseStatus and gitState expose detailed, non-color-only Git status", () => {
  const out = [
    "# branch.head feat/fly",
    "# branch.upstream origin/feat/fly",
    "# branch.ab +2 -3",
    "1 M. N... 100644 100644 100644 a b staged.js",
    "1 .M N... 100644 100644 100644 a b modified.js",
    "2 R. N... 100644 100644 100644 a b R100 renamed.js\told.js",
    "u UU N... 100644 100644 100644 100644 a b c conflict.js",
    "? untracked.txt",
  ].join("\n");
  assert.deepEqual(S.parseStatus(out), {
    branch: "feat/fly",
    upstream: "origin/feat/fly",
    ahead: 2,
    behind: 3,
    dirty: 5,
    staged: 2,
    modified: 1,
    untracked: 1,
    conflicts: 1,
    clean: false,
  });
  const status = S.gitState({ ...S.parseStatus(out), top: "/repo", checkedAt: 900 }, { now: 1000 });
  assert.equal(status.kind, "conflict");
  assert.match(status.text, /^!1/);
  assert.match(status.detail, /Conflicts 1 · Staged 2 · Modified 1 · Untracked 1/);
  assert.equal(S.gitState(null, { known: false }), null);
  assert.equal(S.gitState(null, { known: true }), null);
  assert.equal(S.gitState({ top: "/repo", branch: "main", dirty: 0, ahead: 0, behind: 0, checkedAt: 0 }), null);
  const stale = S.gitState({ top: "/repo", branch: "feat/x", dirty: 2, ahead: 1, behind: 0, checkedAt: 100 }, { now: 120_000 });
  assert.equal(stale.kind, "dirty");
  assert.equal(stale.text, "●2 ↑1");
  assert.equal(stale.stale, true);
  assert.match(stale.detail, /refreshing…/);
  assert.equal(S.gitState({ dirty: 0, ahead: 0, behind: 0, checkedAt: 1 }, { now: 2 }).text, "✓");
});

test("git cache hints are rev-validated and failed probes use bounded retry windows", () => {
  const cachedRepo = { top: "/repo", branch: "feat/cache", checkedAt: 100 };
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 0,
    statusCheckedAt: 100,
    now: 1000,
  }), { revDue: true, statusDue: false }, "cached aliases must be rev-validated once per process");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: null,
    revCheckedAt: 1000,
    now: 61_001,
  }), { revDue: true, statusDue: false }, "cached non-repositories must be retried");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 900,
    statusCheckedAt: 100,
    statusRetryAt: 2000,
    now: 1500,
    allowStaleStatus: true,
  }), { revDue: false, statusDue: false }, "status failures must respect retry backoff");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 900,
    statusCheckedAt: 100,
    now: 61_001,
    allowStaleStatus: true,
  }), { revDue: false, statusDue: true }, "visible stale status must refresh");
});

test("nestSpaces groups linked worktrees under main checkout and uses ghost when 2+ without main", () => {
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const rows = [
    { i: 0, w: { id: "s1", name: "repo", active: false, status: "idle", tabs: [] }, g: { repo, name: "repo", linked: false } },
    { i: 1, w: { id: "s2", name: "other", active: false, status: null, tabs: [] }, g: null },
    { i: 2, w: { id: "s3", name: "feat-x", active: true, status: "working", tabs: [] }, g: { repo, name: "repo", linked: true } },
  ];
  const nested = S.nestSpaces(rows);
  assert.deepEqual(nested.map((r) => [r.w.id, r.tree]), [["s1", null], ["s3", "└─"], ["s2", null]]);

  const collapsed = S.collapseRows(nested, new Set([S.memberKey(nested[0])]));
  assert.equal(collapsed.length, 2);
  assert.equal(collapsed[0].shut, true);
  assert.equal(collapsed[0].hidden, 1);
  assert.equal(collapsed[0].hiddenStatus, "working");
  assert.equal(collapsed[0].holdsActive, true);

  const orphanTwo = S.nestSpaces([rows[2], { ...rows[2], i: 3, w: { ...rows[2].w, id: "s4", name: "feat-y", active: false } }]);
  assert.equal(orphanTwo[0].ghost, true);
  assert.equal(orphanTwo[1].tree, "├─");
  assert.equal(orphanTwo[2].tree, "└─");
});

test("placeText omits trunk branches and duplicate names", () => {
  assert.equal(S.placeText({ name: "herdrmon", repo: "herdrmon", branch: "main", tree: null }).tail, "");
  assert.equal(S.placeText({ name: "feat-fly", repo: "herdrmon", branch: "feat/fly", tree: "└─" }).tail, "feat/fly");
  assert.equal(S.placeText({ name: "work", repo: "herdrmon", branch: "feat/fly", tree: null }).tail, "herdrmon · feat/fly");
});

test("parsePr and gymBadge map PR states to Gym badges", () => {
  const passing = S.parsePr({ number: 12, title: "Fly picker", state: "OPEN", isDraft: false, url: "https://github.com/o/r/pull/12", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }], reviewDecision: "APPROVED" });
  assert.equal(S.gymBadge(passing).text, "✓#12");
  assert.equal(S.gymBadge(passing).tone, "pass");
  const merged = S.parsePr({ number: 9, state: "MERGED", url: "https://github.com/o/r/pull/9" });
  assert.equal(S.gymBadge(merged).text, "★#9");
  assert.equal(S.gymBadge(merged).tone, "merged");
  const closed = S.parsePr({ number: 7, state: "CLOSED", url: "https://github.com/o/r/pull/7" });
  assert.equal(S.gymBadge(closed).text, "#7");
  assert.equal(S.gymBadge(closed).tone, "closed");
  const draft = S.parsePr({ number: 16, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/16", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
  assert.equal(S.gymBadge(draft).text, "#16");
  assert.equal(S.gymBadge(draft).tone, "draft");
  const draftFail = S.parsePr({ number: 17, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/17", statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] });
  assert.equal(S.gymBadge(draftFail).text, "✕#17");
  assert.equal(S.gymBadge(draftFail).tone, "draft");
});

test("assignTowns keeps existing towns stable, inherits repo town for worktrees, and frees closed towns", () => {
  const townList = [{ key: "littleroot", name: "LITTLEROOT" }, { key: "oldale", name: "OLDALE" }, { key: "petalburg", name: "PETALBURG" }];
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const sp = [
    { id: "a", name: "a" },
    { id: "b", name: "b" },
    { id: "wt", name: "wt" },
  ];
  const gitOf = (s) => (s.id === "a" ? { repo, linked: false } : s.id === "wt" ? { repo, linked: true } : null);
  const first = S.assignTowns(townList, sp, {}, gitOf);
  assert.equal(first.towns.a.key, "littleroot");
  assert.equal(first.towns.b.key, "oldale");
  assert.equal(first.towns.wt.key, "littleroot");
  assert.equal(first.towns.wt.linked, true);

  // Close 'b', keep 'a' and 'wt', add 'c' -> 'c' reuses freed 'oldale', 'a' stays 'littleroot'.
  const next = S.assignTowns(townList, [sp[0], sp[2], { id: "c", name: "c" }], first.known, gitOf, { prune: true });
  assert.equal(next.towns.a.key, "littleroot");
  assert.equal(next.towns.c.key, "oldale");
});

test("filterBlocks keeps parent if child worktree matches", () => {
  const blocks = [
    [{ w: { id: "s1", name: "repo" }, g: { name: "repo", branch: "main" } }, { w: { id: "s2", name: "fix-auth" }, g: { name: "repo", branch: "fix/auth" }, route: "Route 104" }],
  ];
  const hit = S.filterBlocks(blocks, "auth", () => ({ name: "PETALBURG" }), () => null);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].length, 2);
  assert.equal(hit[0][1].w.id, "s2");
});

test("sortBlocks keeps pinned first and sorts by manual, recent, name, and status", () => {
  const blocks = [
    [{ i: 0, w: { id: "a", name: "zebra", status: "idle", tabs: [{ changed_at: 100 }] } }],
    [
      { i: 1, w: { id: "b", name: "alpha", status: "working", tabs: [{ changed_at: 300 }] } },
      { i: 2, tree: "├─", w: { id: "b2", name: "wt-zeta", status: "idle", tabs: [{ changed_at: 50 }] } },
      { i: 3, tree: "└─", w: { id: "b1", name: "wt-alpha", status: "blocked", tabs: [{ changed_at: 400 }] } },
    ],
    [{ i: 4, w: { id: "c", name: "mid", status: "blocked", tabs: [{ changed_at: 200 }] } }],
  ];

  // Manual with pinned 'a' -> 'a' moves first, others stay in index order
  const manual = S.sortBlocks(blocks, { sort: "manual", pinned: ["a"] });
  assert.deepEqual(manual.map((b) => b[0].w.id), ["a", "b", "c"]);

  // Name -> pinned 'a' first, then 'b' ("alpha") before 'c' ("mid"), and kids sorted alphabetically with updated tree glyphs
  const byName = S.sortBlocks(blocks, { sort: "name", pinned: ["a"] });
  assert.deepEqual(byName.map((b) => b[0].w.id), ["a", "b", "c"]);
  assert.deepEqual(byName[1].slice(1).map((k) => [k.w.id, k.tree]), [["b1", "├─"], ["b2", "└─"]]);

  // Recent -> activeId wins, then recent/changed_at descending
  const byRecent = S.sortBlocks(blocks, { sort: "recent", recent: { c: 1000 }, activeId: "a" });
  assert.deepEqual(byRecent.map((b) => b[0].w.id), ["a", "c", "b"]);

  // Status -> blocked blocks ('b' has blocked kid 'b1', 'c' is blocked) ahead of idle 'a'
  const byStatus = S.sortBlocks(blocks, { sort: "status", recent: { c: 500 } });
  assert.deepEqual(byStatus.map((b) => b[0].w.id), ["c", "b", "a"]);
});

test("sortBlocks keeps Pokemons sanctuary space above pinned and unpinned spaces", () => {
  const blocks = [
    [{ i: 0, w: { id: "s1", name: "alpha", named: true, machine: null, status: "blocked", tabs: [] } }],
    [{ i: 1, w: { id: "s2", name: "zeta", named: true, machine: null, status: "idle", tabs: [] } }],
    [{ i: 2, w: { id: "pk", name: "Pokemons", named: true, machine: null, status: "idle", tabs: [] } }],
  ];
  assert.equal(S.isSanctuarySpace(blocks[2][0]), true);
  assert.equal(S.sanctuarySpace(blocks.map((b) => b[0].w))?.id, "pk");
  for (const sort of ["manual", "recent", "name", "status"]) {
    const out = S.sortBlocks(blocks, { sort, pinned: ["s2"] });
    assert.deepEqual(out.map((b) => b[0].w.id), ["pk", "s2", "s1"]);
  }
});

test("isShiny is deterministic, respects odds bounds, and hits roughly 1/N", () => {
  assert.equal(SHINY_ODDS, 128);
  assert.equal(isShiny("agent-1", 0), false);
  assert.equal(isShiny("agent-1", -5), false);
  assert.equal(isShiny("agent-1", 1), true);
  assert.equal(isShiny("agent-xyz", 128), isShiny("agent-xyz", 128));

  let hits = 0;
  for (let i = 0; i < 6400; i++) if (isShiny(`sample-${i}`, 128)) hits++;
  assert.ok(hits >= 25 && hits <= 85, `expected ~50 shinies out of 6400, got ${hits}`);
});

test("parseTimestamp and parseTracksFile handle YouTube chapter formats", () => {
  assert.equal(parseTimestamp("0:00"), 0);
  assert.equal(parseTimestamp("2:15"), 135);
  assert.equal(parseTimestamp("1:02:03"), 3723);
  assert.equal(parseTimestamp("0:75"), null);

  const parsed = parseTracksFile([
    "# comment",
    "0:00 Title Screen",
    "2. 2:15 - Littleroot Town",
    "[4:30] Route 101",
    "Petalburg City 1:05:10",
  ].join("\n"));
  assert.deepEqual(parsed, [
    [0, "Title Screen"],
    [135, "Littleroot Town"],
    [270, "Route 101"],
    [3910, "Petalburg City"],
  ]);
});

test("matchTrackFiles uses strict numbers first, then exact/unambiguous fuzzy names, and reports unmatched", () => {
  const tracklist = [
    [0, "Title Screen"],
    [50, "Littleroot Town"],
    [100, "Route 101"],
    [150, "Petalburg City"],
    [200, "Wild Battle"],
  ];
  const files = [
    "/music/001 Intro Override.mp3",
    "/music/Littleroot Town.flac",
    "/music/Route 101.m4a",
    "/music/Battle Wild.wav",
    "/music/bonus_mystery_track.mp3",
  ];
  const res = matchTrackFiles(files, tracklist);
  assert.deepEqual(res.matched.map((m) => [m.n, m.how, m.base]), [
    [1, "number", "001 Intro Override.mp3"],
    [2, "exact", "Littleroot Town.flac"],
    [3, "exact", "Route 101.m4a"],
    [5, "fuzzy", "Battle Wild.wav"],
  ]);
  assert.deepEqual(res.unmatchedTracks.map((t) => t.n), [4]);
  assert.deepEqual(res.unmatchedFiles, ["bonus_mystery_track.mp3"]);
  assert.equal(parseAfinfoDuration("estimated duration: 142.385442 sec"), 142.385442);
});

test("lintWiki passes on the repository wiki with zero broken links or orphans", () => {
  const res = lintWiki();
  assert.equal(res.ok, true, res.errors.join("; "));
  assert.ok(res.pages.length >= 8);
});

test("transformWikiPage rewrites wiki and repo-relative links without touching code spans", () => {
  const src = "See [Roles](architecture-and-roles.md), [Home](index.md#pages), [Agents](../../AGENTS.md), and `[x](keep.md)`.";
  const out = transformWikiPage(src);
  assert.equal(
    out,
    "See [Roles](architecture-and-roles), [Home](Home#pages), [Agents](https://github.com/rbobillot/herdrmon/blob/main/AGENTS.md), and `[x](keep.md)`.",
  );
});

test("probeHeaderDuration reads WAV, AIFF, and FLAC headers without external tools", () => {
  // Minimal 2-second 44100 Hz 16-bit mono PCM WAV header
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + 176400, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(176400, 40);
  assert.equal(probeHeaderDuration(wav, ".wav"), 2);

  // Minimal 3-second 44100 Hz AIFF header
  const aiff = Buffer.alloc(38);
  aiff.write("FORM", 0, "ascii");
  aiff.writeUInt32BE(30, 4);
  aiff.write("AIFF", 8, "ascii");
  aiff.write("COMM", 12, "ascii");
  aiff.writeUInt32BE(18, 16);
  aiff.writeUInt16BE(1, 20);
  aiff.writeUInt32BE(44100 * 3, 22);
  aiff.writeUInt16BE(16, 26);
  // 44100 as 80-bit IEEE 754 extended BE: exp=0x400E, mantissa=0xAC44000000000000
  aiff.writeUInt16BE(0x400e, 28);
  aiff.writeUInt32BE(0xac440000, 30);
  aiff.writeUInt32BE(0, 34);
  assert.equal(probeHeaderDuration(aiff, ".aiff"), 3);

  // Minimal 4-second 44100 Hz FLAC STREAMINFO block
  const flac = Buffer.alloc(42);
  flac.write("fLaC", 0, "ascii");
  flac[4] = 0x80; // last metadata block, type 0 (STREAMINFO)
  flac[5] = 0; flac[6] = 0; flac[7] = 34;
  // bytes 8+10..8+17: 20-bit sampleRate (44100 = 0x0AC44), 3-bit ch, 5-bit bps, 36-bit totalSamples (176400 = 0x2B110)
  flac[18] = 0x0a; flac[19] = 0xc4; flac[20] = 0x40;
  flac.writeUInt32BE(44100 * 4, 21);
  assert.equal(probeHeaderDuration(flac, ".flac"), 4);
});

test("MOVES_BY_TYPE covers every Pokédex type with 1-3 attack animations", () => {
  const allTypes = new Set(Object.values(TYPES).flat());
  assert.equal(allTypes.size, 17);
  for (const t of allTypes) {
    const moves = MOVES_BY_TYPE[t];
    assert.ok(Array.isArray(moves) && moves.length >= 1 && moves.length <= 3, `expected 1-3 moves for ${t}`);
    for (const m of moves) {
      assert.ok(m.name && Array.isArray(m.layers) && m.layers.length >= 1, `invalid move ${m?.name} in ${t}`);
    }
  }
  const fire = pickAttack("charmander", false, "t1");
  assert.equal(fire.type, "fire");
  const custom = pickAttack("my-sprite", true, "t2");
  assert.equal(custom.type, "normal");
});

test("play.sh ranges slices and plays multiple consecutive tracks without clobbering source path", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-play-test-"));
  try {
    const src = path.join(tmpDir, "soundtrack.mp3");
    fs.writeFileSync(src, Buffer.from("AAAAABBBBBBBCCCCC"));
    const log = path.join(tmpDir, "played.log");
    const binDir = path.join(tmpDir, "bin");
    fs.mkdirSync(binDir);
    const mockAfplay = path.join(binDir, "afplay");
    fs.writeFileSync(mockAfplay, `#!/bin/sh\necho "$2:$(cat "$3")" >> "${log}"\n`, { mode: 0o755 });

    execFileSync("sh", ["mods/herdrmon/play.sh", "ranges", src, "0.5", "0", "5", "5", "12", "12", "17"], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
    });

    const played = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.deepEqual(played, ["0.5:AAAAA", "0.5:BBBBBBB", "0.5:CCCCC"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("extractLastAgentMessage parses Claude Code, Cursor Agent, and blocked prompts cleanly", () => {
  const claude = [
    "❯ let's just open an issue",
    "",
    "  Ran 1 shell command",
    "",
    "⏺ I opened the issue: [Issue #1](https://github.com/rbobillot/herdrmon/issues/1)",
    "",
    "  It records the CPU measurement and the plan.",
    "",
    "✻ Baked for 15s · done 1:24 AM",
    "",
    "※ recap: Old summary that should not override the real answer.",
    "  ⎿  Read mods/herdrmon/bar.js (88 lines)",
    "⏺ Compacted while idle, before the prompt cache expired · turn off in settings.json",
    "────────────────────────────────────────────────────────",
    "❯ simulate it",
    "────────────────────────────────────────────────────────",
    "  ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n");
  const claudeOut = extractLastAgentMessage(claude, { status: "done" });
  assert.equal(claudeOut, "I opened the issue: Issue #1\nIt records the CPU measurement and the plan.");

  const claudeBlocked = [
    "⏺ Ready to apply the patch.",
    "",
    "Do you want to proceed with editing world.js?",
    "❯ 1. Yes",
    "  2. No",
  ].join("\n");
  assert.equal(extractLastAgentMessage(claudeBlocked, { status: "blocked" }), "Do you want to proceed with editing world.js?");

  const cursor = [
    "  $ hc ls --json",
    "    {\"terminals\": []}",
    "",
    "  Finished Update body and wait for tests",
    "",
    "  On the current head (fa3adf3a):",
    "  • Flyway applied all 22 migrations.",
    "  • Spans still arrive in stg Datadog.",
    "",
    "  My offer from the last message still stands: want me to post a note?",
    "",
    "  Explored available MCP tools cursor · AwaitShell",
    "  Waited for shell",
    " ⢁⠊ Running  85.3k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
    "  Gemini 4 Hydrogen · 25.1% · 2 files edited   Run Everything",
    "  ~/Perso/herdrmon · main",
  ].join("\n");
  const cursorOut = extractLastAgentMessage(cursor, { status: "working" });
  assert.equal(
    cursorOut,
    "On the current head (fa3adf3a):\n• Flyway applied all 22 migrations.\n• Spans still arrive in stg Datadog.\nMy offer from the last message still stands: want me to post a note?",
  );

  const truncated = formatSpeechSnippet("Alpha beta gamma delta epsilon zeta eta theta iota kappa", 30);
  assert.ok(truncated.length <= 30 && truncated.endsWith("…"));

  const workingToolOnly = [
    "  $ node --test tools/spaces.test.mjs",
    "    ✔ all passed",
    " ⠘⠤ Running  76.78k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
  ].join("\n");
  assert.equal(extractLastAgentMessage(workingToolOnly, { status: "working" }), "Running: node --test tools/spaces.test.mjs");
});

test("extractShellCommandResult tracks running output, exit codes, and prompt stripping", () => {
  const before = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯",
  ].join("\n");

  const running = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ sleep 2 && ls; echo \"[exit:$?]\"",
    "partial output",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, running, "sleep 2 && ls", { tagged: true, busy: true }),
    { finished: false, exitCode: null, output: "partial output" },
  );

  const ok = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, ok, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "hi" },
  );

  const fail = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ ls /nope; echo \"[exit:$?]\"",
    "ls: /nope: No such file or directory",
    "[exit:2]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, fail, "ls /nope", { tagged: true, busy: false }),
    { finished: true, exitCode: 2, output: "ls: /nope: No such file or directory" },
  );

  const repeatedBefore = [
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  const repeatedAfter = [
    repeatedBefore,
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi2",
    "[exit:1]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(repeatedBefore, repeatedAfter, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 1, output: "hi2" },
  );

  assert.deepEqual(
    extractShellCommandResult(before, [before, "~/herdrmon ❯ pwd", "/tmp", "~/herdrmon ❯"].join("\n"), "pwd", { tagged: false, busy: false }),
    { finished: true, exitCode: null, output: "/tmp" },
  );

  // Output containing the command string itself must not truncate earlier output lines.
  const echoSelfAfter = [
    before,
    "~/herdrmon ❯ test -d .; echo \"[exit:$?]\"",
    "before line",
    "test -d . mentioned in output",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, echoSelfAfter, "test -d .", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "before line\ntest -d . mentioned in output" },
  );
});

test("network policy is opt-in and fetch is direct, portable, and non-interactive", () => {
  assert.equal(networkEnabled(undefined), false);
  assert.equal(networkEnabled(false), false);
  assert.equal(networkEnabled(true), true);
  const args = gitFetchArgs();
  assert.equal(args.at(-2), "fetch");
  assert.equal(args.at(-1), "--quiet");
  assert.ok(args.includes("credential.interactive=never"));
  assert.ok(args.includes("core.askPass=herdrmon-no-interactive-askpass"));
  assert.ok(args.includes("core.sshCommand=ssh -o BatchMode=yes"));
  assert.equal(args.some((arg) => arg === "env" || arg.includes("direnv")), false);
  assert.equal(args.some((arg) => arg === "credential.helper="), false);
});

test("direct fetch policy keeps configured helpers and runs without a shell wrapper", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-fetch-test-"));
  try {
    const remote = path.join(root, "remote.git");
    const work = path.join(root, "work");
    execFileSync("git", ["init", "--bare", "--quiet", remote]);
    execFileSync("git", ["init", "--quiet", work]);
    execFileSync("git", ["-C", work, "remote", "add", "origin", remote]);
    execFileSync("git", gitFetchArgs(), { cwd: work });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("git cache retention preserves live keys and caps stale address churn", () => {
  const gitSource = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "git.js"), "utf8");
  assert.match(gitSource, /herdrmon\.git\.v2/);
  assert.match(gitSource, /LEGACY_CACHE_KEY = "herdrmon\.git\.v1"/);
  assert.match(gitSource, /aliases[\s\S]*prs[\s\S]*saveCache/);
  assert.match(gitSource, /prKeyFor\(g\)/);
  assert.match(gitSource, /if \(rev\.ok && this\.recordFor\(k\)\) this\.pendingStat\.add\(k\)/);
  const keys = Array.from({ length: 1000 }, (_, i) => `where-${i}`);
  const live = keys.slice(-12);
  const kept = retainedCacheKeys(keys, live);
  assert.equal(kept.size, GIT_CACHE_LIMIT);
  for (const key of live) assert.equal(kept.has(key), true);
  assert.equal(kept.has("where-0"), false);
  assert.equal(kept.has("where-999"), true);

  const allLive = keys.slice(-250);
  const keptLive = retainedCacheKeys(keys, allLive);
  assert.equal(keptLive.size, allLive.length);
  for (const key of allLive) assert.equal(keptLive.has(key), true);
});

test("resolveSpaceClick toggles an already-focused parent with worktrees on single click without double-toggling", () => {
  const first = S.resolveSpaceClick({
    id: "sp1",
    collapsible: true,
    shut: false,
    isFocused: true,
    clickCount: 1,
    nowMs: 1000,
    lastSingleToggle: null,
  });
  assert.deepEqual(first, { action: "toggle", recordSingleToggle: true });

  const doubleFollowUp = S.resolveSpaceClick({
    id: "sp1",
    collapsible: true,
    shut: true,
    isFocused: true,
    clickCount: 2,
    nowMs: 1180,
    lastSingleToggle: { id: "sp1", at: 1000 },
  });
  assert.deepEqual(doubleFollowUp, { action: "none", recordSingleToggle: false });

  const unfocusedFirst = S.resolveSpaceClick({
    id: "sp2",
    collapsible: true,
    shut: false,
    isFocused: false,
    clickCount: 1,
    nowMs: 1500,
    lastSingleToggle: { id: "sp1", at: 1000 },
  });
  assert.deepEqual(unfocusedFirst, { action: "select", recordSingleToggle: false });

  const unfocusedSecond = S.resolveSpaceClick({
    id: "sp2",
    collapsible: true,
    shut: false,
    isFocused: true,
    clickCount: 2,
    nowMs: 1650,
    lastSingleToggle: null,
  });
  assert.deepEqual(unfocusedSecond, { action: "toggle", recordSingleToggle: false });

  assert.deepEqual(
    S.resolveSpaceClick({ id: "sp3", collapsible: false, shut: false, isFocused: true, clickCount: 1 }),
    { action: "select", recordSingleToggle: false },
  );
  assert.deepEqual(
    S.resolveSpaceClick({ id: "g1", ghost: true, shut: true, isFocused: false, clickCount: 1 }),
    { action: "toggle", recordSingleToggle: false },
  );
});

test("overlay toggle closes open dialogs, keeps mouse_down_out popups closed, and re-opens on next click", async () => {
  const { createOverlayTracker } = await import(pathToFileURL(overlayToggleModule));
  let clock = 1000;
  let seq = 0;
  const openIds = [];
  const closedIds = [];
  let tracker;
  tracker = createOverlayTracker({
    now: () => clock,
    openOverlay: () => {
      const id = `ov-${++seq}`;
      openIds.push(id);
      tracker.register("options", id);
      return id;
    },
    closeOverlay: (id) => {
      closedIds.push(id);
      tracker.unregister("options", id);
    },
  });

  // First click opens Options.
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(tracker.isOpen("options"), true);

  // Popup case: mouse_down_out closes ov-1 just before trigger on_mouse_down runs, even if mouse_up is 700ms later.
  clock += 500;
  tracker.unregister("options", "ov-1");
  clock += 2;
  assert.equal(tracker.arm("options"), true);
  clock += 700;
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), false);
  assert.equal(openIds.length, 1);

  // Immediate next click re-opens Options cleanly.
  clock += 80;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 2);

  // Dialog case: still open at mouse_down -> arm closes ov-2, on_click stays closed, next click re-opens.
  clock += 300;
  assert.equal(tracker.arm("options"), true);
  assert.deepEqual(closedIds, ["ov-2"]);
  assert.equal(tracker.isOpen("options"), false);
  clock += 50;
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), false);
  clock += 50;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 3);

  // Clicking outside and waiting >100ms before clicking the trigger opens normally.
  clock += 200;
  tracker.unregister("options", "ov-3");
  clock += 150;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 4);
});

test("planBarTabs switches to active-tab dropdown mode before tabs overflow and keeps + adjacent", async () => {
  const P = await import(pathToFileURL(panelsModule));
  const tabs = [
    { id: "t1", name: "alpha-task", active: false },
    { id: "t2", name: "beta-review", active: true },
    { id: "t3", name: "gamma-build", active: false },
    { id: "t4", name: "delta-tests", active: false },
    { id: "t5", name: "epsilon-docs", active: false },
  ];
  const titles = tabs.map((t) => t.name);
  const dots = tabs.map(() => "#58d080");

  // Generous width fits all tabs without dropdown.
  const wide = P.planBarTabs({ tabs, availW: 900, fontPx: 10, titles, dots });
  assert.equal(wide.dropdown, false);
  assert.equal(wide.visible.length, 5);
  assert.equal(wide.clipLen, 20);

  // Tighter width switches cleanly to dropdown mode: ONLY the active tab + dropdown + '+'.
  const narrow = P.planBarTabs({ tabs, availW: 480, fontPx: 10, titles, dots });
  assert.equal(narrow.dropdown, true);
  assert.deepEqual(narrow.visible.map((t) => t.id), ["t2"]);
  assert.equal(narrow.compactMore, false);

  // Very tight width compacts the dropdown button to count while keeping active tab clipped inside budget.
  const tight = P.planBarTabs({ tabs, availW: 210, fontPx: 10, titles, dots });
  assert.equal(tight.dropdown, true);
  assert.deepEqual(tight.visible.map((t) => t.id), ["t2"]);
  assert.equal(tight.compactMore, true);

  // Single tab never triggers dropdown mode.
  const single = P.planBarTabs({ tabs: [tabs[1]], availW: 260, fontPx: 10, titles: [titles[1]], dots: [dots[1]] });
  assert.equal(single.dropdown, false);
  assert.equal(single.visible.length, 1);

  // resolveTabDrop & resolveTabSlotDrop compute 1-based tab.move index, edge, and gap slot.
  assert.deepEqual(P.resolveTabDrop(tabs, "t1", "t3"), { id: "t1", index: 3, edge: "after", slot: 3 });
  assert.deepEqual(P.resolveTabDrop(tabs, "t4", "t2"), { id: "t4", index: 2, edge: "before", slot: 1 });
  assert.equal(P.resolveTabDrop(tabs, "t2", "t2"), null);
  assert.equal(P.resolveTabDrop(tabs, "missing", "t2"), null);

  assert.deepEqual(P.resolveTabSlotDrop(tabs, "t1", 3), { id: "t1", index: 3, slot: 3 });
  assert.deepEqual(P.resolveTabSlotDrop(tabs, "t4", 1), { id: "t4", index: 2, slot: 1 });
  assert.equal(P.resolveTabSlotDrop(tabs, "t2", 1), null);
  assert.equal(P.resolveTabSlotDrop(tabs, "t2", 2), null);
});

test("blocked-seen tracker clears blocked alerts on focus/refocus and updates space status without hiding background blocks", async () => {
  const { createBlockedSeenTracker } = await import(pathToFileURL(blockedSeenModule));
  const tracker = createBlockedSeenTracker();

  // Background agent is blocked: stays blocked for both agent and space.
  const bgAgents = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: true, seq: 2, since: 900 },
  ];
  const spaceList = [
    { id: "s1", status: "blocked" },
    { id: "s2", status: "working" },
  ];
  tracker.sync(bgAgents);
  assert.equal(tracker.effectiveAgentStatus(bgAgents[0]), "blocked");
  assert.deepEqual(
    tracker.effectiveSpaces(spaceList, bgAgents).map((s) => s.status),
    ["blocked", "working"],
  );

  // Focusing the blocked agent (or Ctrl-C while already focused) acknowledges that seq -> idle.
  const focusedBlocked = [
    { address: "t1", space: "s1", status: "blocked", focused: true, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: false, seq: 2, since: 900 },
  ];
  tracker.sync(focusedBlocked);
  assert.equal(tracker.effectiveAgentStatus(focusedBlocked[0]), "idle");
  assert.deepEqual(
    tracker.effectiveSpaces(spaceList, focusedBlocked).map((s) => s.status),
    ["idle", "working"],
  );

  // Switching away to another pane and refocusing keeps that seq acknowledged.
  const switchedAway = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: true, seq: 2, since: 900 },
  ];
  tracker.sync(switchedAway);
  assert.equal(tracker.effectiveAgentStatus(switchedAway[0]), "idle");
  assert.equal(tracker.effectiveSpaces(spaceList, switchedAway)[0].status, "idle");

  // A new blocked seq while unfocused alerts again.
  const newBlock = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 6, since: 2000 },
  ];
  tracker.sync(newBlock);
  assert.equal(tracker.effectiveAgentStatus(newBlock[0]), "blocked");
  assert.equal(tracker.effectiveSpaces([{ id: "s1", status: "blocked" }], newBlock)[0].status, "blocked");

  // Transitioning out of blocked resets tracking.
  tracker.sync([{ address: "t1", space: "s1", status: "working", focused: true, seq: 7, since: 3000 }]);
  tracker.sync([{ address: "t1", space: "s1", status: "blocked", focused: false, seq: 8, since: 4000 }]);
  assert.equal(tracker.effectiveAgentStatus({ address: "t1", space: "s1", status: "blocked", focused: false, seq: 8, since: 4000 }), "blocked");
});

test("Issue #87: Sootopolis Fly destination preserves ambient clear state and live Legends cardinality", async () => {
  const SC = await import(pathToFileURL(scenesModule));
  const root = path.join(import.meta.dirname, "..");

  // 1. Sootopolis is exposed as a first-class Fly destination regardless of spaces/agents.
  assert.equal(S.HOENN_MAP.destinations.sootopolis.locationKey, "legends");
  assert.equal(S.flyDestinations().length, 1);
  assert.equal(S.flyDestinations({ query: "sootopolis" }).length, 1);
  assert.equal(S.flyDestinations({ query: "petalburg" }).length, 0);
  assert.equal(S.flyDestinations({ townFilter: "sootopolis" }).length, 1);
  assert.equal(S.flyDestinations({ townFilter: "petalburg" }).length, 0);

  // 2. Ambient Fly visit with no valid interaction group uses clear weather and no staged legendaries.
  const plainCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, title: "implement feature", labels: {} },
  ];
  const ambient = SC.resolveWorldView({
    regionCast: plainCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(ambient.id, "sootopolis");
  assert.equal(ambient.locationKey, "legends");
  assert.equal(ambient.ambientSootopolis, true);
  assert.deepEqual(ambient.challengers, []);
  assert.deepEqual(ambient.arbitrators, []);
  const ambientWeather = SC.resolveWorldWeather({ kind: "drought", working: 3, blocked: 0, text: "Harsh sun" }, { ambientSootopolis: true });
  assert.equal(ambientWeather.kind, "clear");
  assert.equal(ambientWeather.allowed, false);

  // 3. Invalid cardinality (1 challenger + 1 arbitrator) never manufactures Legends choreography.
  const partialCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a2", space: "s2", status: "working", focused: false, labels: { "herdrmon.interaction": "arbitrate:x" } },
  ];
  const partialAmbient = SC.resolveWorldView({
    regionCast: partialCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(partialAmbient.ambientSootopolis, true);
  assert.equal(partialAmbient.id, "sootopolis");
  assert.equal(SC.resolveScene(partialCast, { focusedAddress: "a1" }).id, "town");

  // 4. Valid 2 challengers + 1 arbitrator preserves live Legends choreography even if flyDestination is set.
  const legendsCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a2", space: "s2", status: "working", focused: false, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a3", space: "s3", status: "working", focused: false, labels: { "herdrmon.interaction": "arbitrate:x" } },
  ];
  const liveLegends = SC.resolveWorldView({
    regionCast: legendsCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(liveLegends.id, "legends");
  assert.equal(liveLegends.source, "interaction");
  assert.equal(liveLegends.ambientSootopolis, false);

  // 5. Switching to a different space does not carry over another space's Fly destination,
  // and flying between town and Sootopolis uses the normal trainer Fly transition.
  const otherSpace = SC.resolveWorldView({
    regionCast: plainCast,
    focusedAddress: "a1",
    spaceId: "s2",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(otherSpace.id, "town");
  assert.equal(otherSpace.ambientSootopolis, false);
  assert.equal(
    SC.sceneTransitionMode({ spaceId: "s1", mapKey: "petalburg", interior: false }, { spaceId: "s1", mapKey: "legends", interior: false }),
    "fly",
  );
  assert.equal(
    SC.sceneTransitionMode({ spaceId: "s1", mapKey: "legends", interior: false }, { spaceId: "s1", mapKey: "petalburg", interior: false }),
    "fly",
  );

  // 6. Fly UI & Party clear flyDestination when navigating back to a normal space.
  const flySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "fly.js"), "utf8");
  const partySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "party.js"), "utf8");
  assert.match(flySource, /hm-fly-pin-sootopolis/);
  assert.match(flySource, /hm-fly-row-\$\{dest\.key\}/);
  assert.match(flySource, /setShared\("herdrmon\.flyDestination", null\)/);
  assert.match(partySource, /setShared\("herdrmon\.flyDestination", null\)/);
});

test("Issue #87: Sootopolis settings demo runs deterministically, respects reduced motion, and isolates live state", async () => {
  const D = await import(pathToFileURL(demoScenesModule));
  const C = await import(pathToFileURL(sceneChoreographyModule));
  const S = await import(pathToFileURL(scenesModule));
  const root = path.join(import.meta.dirname, "..");

  // Animated timeline: duel (0..5039ms) -> Rayquaza clears sky (5040..7559ms) -> finished (>= 7560ms).
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 0, animated: true }), { active: true, phase: "duel", tick: 0, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 4600, animated: true }), { active: true, phase: "duel", tick: 10, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 5040, animated: true }), { active: true, phase: "ray", tick: 12, forceRay: true, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 7000, animated: true }), { active: true, phase: "ray", tick: 15, forceRay: true, finished: false });
  assert.equal(D.sootopolisDemoStage({ elapsedMs: 7560, animated: true }).finished, true);

  // Reduced-motion timeline: static duel -> static Rayquaza -> finished without loops/hops.
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 0, animated: false }), { active: true, phase: "duel", tick: 0, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 2400, animated: false }), { active: true, phase: "ray", tick: 12, forceRay: true, finished: false });
  assert.equal(D.sootopolisDemoStage({ elapsedMs: 4800, animated: false }).finished, true);

  // Verify reduced-motion Rayquaza keyframe reveals Rayquaza and clears weather with motionActive=false.
  const legendsCast = [
    { kind: "agent", address: "a", space: "s1", status: "working", focused: true, species: "charmander", subs: [], labels: { "herdrmon.interaction": "challenge:demo" } },
    { kind: "agent", address: "b", space: "s2", status: "working", focused: false, species: "mudkip", subs: [], labels: { "herdrmon.interaction": "challenge:demo" } },
    { kind: "agent", address: "c", space: "s3", status: "working", focused: false, species: "bulbasaur", subs: [], labels: { "herdrmon.interaction": "arbitrate:demo" } },
  ];
  const legendsMap = {
    town: [0, 0, 40, 40],
    walk: [[1, 1]],
    ground: [[3, 10]],
    water: [[10, 5], [18, 10]],
    scene: {
      kind: "legends",
      choreography: true,
      allowEncounters: false,
      terrainAnchors: {
        groudon: { terrain: "ground", at: [3, 10] },
        observer: { terrain: "water", at: [10, 5] },
        rayquaza: { terrain: "air", at: [10, 10] },
        kyogre: { terrain: "water", at: [18, 10] },
      },
      unique: ["groudon", "rayquaza", "kyogre", "observer"],
      footprints: { groudon: [2, 2], rayquaza: [4, 4], kyogre: [2, 2] },
    },
  };
  const compiled = C.compileSceneGeometry(legendsMap, legendsMap.scene);
  const plan = C.planScene({ resolved: S.resolveScene(legendsCast, { focusedAddress: "a" }), map: { ...legendsMap, scene: compiled }, geometry: compiled, focusedPerson: legendsCast[0] });
  const staticRay = C.sceneFrame(plan, 12, false, { forceRay: true });
  assert.equal(staticRay.actors.find((a) => a.sprite === "rayquaza").hidden, false);
  assert.equal(staticRay.actors.find((a) => a.sprite === "groudon").hidden, true);
  assert.equal(staticRay.weather, null);
  assert.equal(staticRay.motionActive, false);

  // Settings UI exposes Play Sootopolis demo; World ignores stale startup tokens and isolates demo state.
  const optionsSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "options.js"), "utf8");
  const worldSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "world.js"), "utf8");
  assert.match(optionsSource, /hm-opt-sootopolis-demo[\s\S]*Play Sootopolis demo/);
  assert.match(worldSource, /ignoredDemoToken/);
  assert.match(worldSource, /sootopolisDemoGen/);
  assert.match(worldSource, /hm-sootopolis-demo-replay[\s\S]*hm-sootopolis-demo-exit/);
  assert.doesNotMatch(worldSource, /hc\(\["label"/);
});
