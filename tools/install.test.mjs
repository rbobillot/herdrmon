import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import emerald, { encounterMapOf, readWaterWild } from "./editions/emerald.mjs";
import { blank, crop, decode, flipX, keyOut, scale, walkerSheet, whiten } from "./lib/png.mjs";
import { isWaterMon } from "../mods/herdrmon/editions/pokedex.js";
import { walkerCols, walkerFrames } from "../mods/herdrmon/walker-frames.js";
import {
  agentHooksInstalled,
  artBuildArgs,
  artManifestCurrent,
  copyMerge,
  copySelectedFiles,
  agentHooksStep,
  installAgentHooks,
  isWsl,
  layoutFilesForInstall,
  parseInstallArgs,
  permissionsReport,
  preflightPackageOperations,
  resolveInstallDest,
  soundtrackInDataDir,
  syncDir,
  windowsMusicIndex,
} from "./lib/install.mjs";
import { playerRunner } from "../mods/herdrmon/player-runner.js";
import { silentMp3 } from "./silent-mp3.mjs";
import { PHASE_ENV, PROGRESS_ENV, createProgress, parsePhaseEnv, shouldReport } from "./lib/progress.mjs";

function symlinkDirOrSkip(t, target, link) {
  try {
    fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch (error) {
    if (["EACCES", "EPERM", "ENOTSUP", "UNKNOWN"].includes(error?.code)) {
      t.skip(`symlink creation is not permitted on this platform (${error.code})`);
      return false;
    }
    throw error;
  }
}

function symlinkFileOrSkip(t, target, link) {
  try {
    fs.symlinkSync(target, link, "file");
    return true;
  } catch (error) {
    if (["EACCES", "EPERM", "ENOTSUP", "UNKNOWN"].includes(error?.code)) {
      t.skip(`symlink creation is not permitted on this platform (${error.code})`);
      return false;
    }
    throw error;
  }
}

test("installer arguments preserve updater defaults and validate valued flags", () => {
  assert.deepEqual(parseInstallArgs([]), {
    rebuild: false,
    decomp: "",
    music: "",
    tracks: "",
    edition: "emerald",
    emulator: false,
    agentHooks: null,
    agents: null,
    permissions: false,
    progressJson: false,
  });
  assert.equal(parseInstallArgs(["--agent-hooks"]).agentHooks, true);
  assert.equal(parseInstallArgs(["--no-agent-hooks"]).agentHooks, false);
  assert.deepEqual(parseInstallArgs(["--agents", "pi, opencode"]).agents, ["pi", "opencode"]);
  assert.equal(parseInstallArgs(["--rebuild", "--emulator", "--permissions"]).permissions, true);
  assert.equal(parseInstallArgs(["--progress-json"]).progressJson, true);
  assert.equal(parseInstallArgs(["--decomp", "/tmp/poke emerald", "--edition", "emerald"]).decomp, "/tmp/poke emerald");
  assert.throws(() => parseInstallArgs(["--music"]), /requires a value/);
  assert.throws(() => parseInstallArgs(["--update"]), /unknown option/);
  assert.deepEqual(
    artBuildArgs("/repo/tools/build-art.mjs", "ruby", "/src/pokeruby"),
    ["/repo/tools/build-art.mjs", "--edition", "ruby", "--decomp", "/src/pokeruby"],
  );
});

test("art schema validation requires every declared scene map and the managed revision", () => {
  const edition = {
    decomp: { revision: "pinned-revision" },
    locations: [
      { key: "route117" },
      { key: "gym", scene: { kind: "gym", choreography: true } },
      { key: "house", scene: { kind: "house", choreography: true } },
    ],
  };
  const schema = [
    "iconShiny", "iconCols", "walkVer", "brendan_red", '"sceneVer":5', '"locations":',
    '"terrainAnchors":', '"entrance":', '"ground":', '"water":',
    "fly_bird", '"file":"locations/route117.png"', '"file":"locations/gym.png"',
    '"file":"locations/house.png"', '"scene":{"kind":"gym","choreography":true',
    '"scene":{"kind":"house","choreography":true', "pinned-revision",
  ].join(" ");
  assert.equal(artManifestCurrent(schema, edition), true);
  assert.equal(artManifestCurrent(schema.replace('"file":"locations/gym.png"', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"scene":{"kind":"gym","choreography":true', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"choreography":true', '"choreography":false'), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"sceneVer":5', '"sceneVer":4'), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"terrainAnchors":', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"ground":', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace("pinned-revision", ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace("pinned-revision", ""), edition, { requireRevision: false }), true);
});

test("Emerald art is stale without the ball schema, flash, or any of the eleven ball sheets", () => {
  const keys = ["dive", "great", "luxury", "master", "nest", "net", "poke", "premier", "repeat", "timer", "ultra"];
  assert.deepEqual(Object.keys(emerald.balls).sort(), keys);
  assert.deepEqual(emerald.ballFrame, { w: 16, h: 16, closed: 0, half: 1, open: 2 });
  assert.equal(emerald.ballOpen, "graphics/balls/open.png");
  assert.ok(emerald.decomp.paths.includes("/graphics/balls/"));
  const edition = { ...emerald, locations: [], surfVariants: null };
  const balls = Object.fromEntries(keys.map((ball) => [ball, `balls/${ball}.png`]));
  for (const ball of keys) assert.equal(emerald.balls[ball], `graphics/${balls[ball]}`);
  const walkers = Object.fromEntries(["groudon", "kyogre"].map((key) => [key, {
    file: `walkers/${key}.png`, frames: 4, cols: 6, faces: { down: [0, 1], up: [0, 1], left: [2, 3], right: [4, 5] },
  }]));
  const items = Object.fromEntries(Object.keys(emerald.items).map((key) => [key, `items/${key}.png`]));
  const wallpapers = Object.fromEntries(Object.keys(emerald.pc.wallpapers).map((key) => [key, { file: `pc/${key}.png` }]));
  const version = JSON.stringify({ pcVer: 1, pc: { wallpapers, hand: { file: "pc/hand.png" } }, walkVer: 3, walkers, ballVer: 1, ballFrame: emerald.ballFrame, balls,
    effects: { ball_open: { file: "effects/ball_open.png" } }, iconWhite: "mons/treecko-icon-white.png",
    itemVer: 1, items, bag: { file: "bag/bag.png", fw: 64, fh: 64, frames: 6 } });
  const schema = `${version} iconShiny iconCols walkVer brendan_red "sceneVer":5 "locations": "terrainAnchors": "entrance": "ground": "water": "scene":{"kind":"gym" fly_bird ${emerald.decomp.revision}`;
  assert.equal(artManifestCurrent(schema, edition), true);
  for (const token of ['"ballVer":1', '"ballFrame":', '"balls":', '"ball_open":', '"iconWhite":', '"effects/ball_open.png"',
    ...Object.values(balls).map((file) => `"${file}"`)]) {
    assert.equal(artManifestCurrent(schema.replace(token, ""), edition), false, token);
  }
  for (const file of ["effects/ball_open.png", ...Object.values(balls), "bag/bag.png", ...Object.values(items)]) {
    assert.equal(artManifestCurrent(schema, edition, { hasAsset: (name) => name !== file }), false, file);
  }
  assert.equal(artManifestCurrent(schema.replace('"itemVer":1', '"itemVer":0'), edition), false, "Bag art predates itemVer 1");
  assert.equal(Object.keys(emerald.pc.wallpapers).length, 16, "Emerald's sixteen standard wallpapers");
  assert.equal(artManifestCurrent(schema.replace('"pcVer":1', ""), edition), false, "PC art predates pcVer 1");
  for (const file of ["pc/hand.png", "pc/forest.png", "pc/plain.png"]) {
    assert.equal(artManifestCurrent(schema, edition, { hasAsset: (name) => name !== file }), false, file);
  }
  assert.ok(emerald.decomp.paths.includes("/graphics/pokemon_storage/wallpapers/"));
  assert.ok(emerald.decomp.paths.includes("/graphics/items/icons/") && emerald.decomp.paths.includes("/graphics/bag/bag_male.png"));
  for (const token of ['"walkVer":3', '"cols":6', '"faces":', '"walkers/groudon.png"', '"walkers/kyogre.png"']) {
    for (const replace of ["replace", "replaceAll"]) {
      assert.equal(artManifestCurrent(schema[replace](token, ""), edition), false, token);
    }
  }
  for (const { file } of Object.values(walkers)) {
    assert.equal(artManifestCurrent(schema, edition, { hasAsset: (name) => name !== file }), false, file);
  }
});

test("short Legends walker sheets bake front, left and mirrored right crops into six columns", () => {
  const expected = { down: [0, 1], up: [0, 1], left: [2, 3], right: [4, 5] };
  const fixture = blank(8, 2);
  for (let i = 0; i < fixture.w * fixture.h; i++) fixture.data.set([i + 1, 0, 0, 255], i * 4);
  const artDir = path.resolve(import.meta.dirname, "../mods/herdrmon/art/emerald");
  const manifestPath = path.join(artDir, "manifest.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
  for (const key of ["groudon", "kyogre"]) {
    const { faces } = emerald.bigWalkers[key][3];
    const { sheet, ...metadata } = walkerSheet(fixture, 2, 2, faces, key);
    assert.deepEqual(metadata, { frames: 4, cols: 6, faces: expected });
    const assertCrops = (img, fw, fh) => {
      assert.equal(img.w, 6 * fw);
      assert.equal(img.h, fh);
      const tiles = Array.from({ length: 6 }, (_, i) => crop(img, fw * i, 0, fw, fh));
      assert.notDeepEqual(tiles[0].data, tiles[2].data);
      assert.notDeepEqual(tiles[2].data, tiles[3].data);
      assert.deepEqual(tiles[4].data, flipX(tiles[2]).data);
      assert.deepEqual(tiles[5].data, flipX(tiles[3]).data);
    };
    assertCrops(sheet, 2, 2);
    assert.equal(walkerCols(metadata), 6);
    assert.deepEqual(walkerFrames(metadata, "down"), [0, 0, 1]);
    assert.deepEqual(walkerFrames(metadata, "left"), [2, 2, 3]);
    assert.deepEqual(walkerFrames(metadata, "right"), [4, 4, 5]);
    assert.throws(() => walkerSheet(fixture, 2, 2, { right: ["flip", 4] }, key), /invalid walker frames/);
    // A clean checkout still tests the production baker; a local art bake also verifies actual PNGs.
    if (manifest) {
      const baked = manifest.walkers[key];
      assert.equal(manifest.walkVer, 3);
      assert.deepEqual(baked.faces, expected);
      assertCrops(decode(fs.readFileSync(path.join(artDir, baked.file))), baked.fw * manifest.scale, baked.fh * manifest.scale);
    }
  }
  assert.equal(walkerCols({ frames: 9 }), 12);
  assert.deepEqual(walkerFrames({ frames: 9 }, "right"), [9, 10, 11]);
  assert.deepEqual(walkerFrames({ frames: 1 }, "right"), [0, 0, undefined]);
});

test("Surf art requires the shore graph, ordered encounter tables, swimmers, both riders and all effects", () => {
  const faceMap = (faces) => Object.fromEntries(Object.entries(faces).map(([key, frame]) => [key, [frame]]));
  const riders = faceMap({ down: 0, up: 2, left: 4, right: 6, mount_down: 1, mount_up: 3, mount_left: 5, mount_right: 7 });
  const blob = faceMap({ down: 0, up: 1, left: 2, right: 3 });
  const artDir = path.resolve(import.meta.dirname, "../mods/herdrmon/art/emerald");
  const spec = { ...emerald, balls: null, items: null, pc: null, bigWalkers: {}, towns: [{ key: "petalburg" }], locations: [],
    surfVariants: { ...emerald.surfVariants, pools: { towns: ["petalburg"] } } };
  const sprite = (file, fw, fh, frames, cols, faces) => ({ file: `${file}.png`, fw, fh, frames, cols, faces });
  const walker = (key, ...args) => sprite(`walkers/${key}`, ...args);
  const art = {
    surfVer: 1, walkVer: 3, sceneVer: 5, source: { revision: emerald.decomp.revision },
    towns: { petalburg: { ground: [], water: [], surf: [[2, 3, 1]], waterWild: { slots: [60, 30, 5, 4, 1]
      .map((rate, i) => ({ species: "marill", min: 5 + i, max: 20, rate })) } } },
    locations: { gym: { scene: { kind: "gym", terrainAnchors: {}, entrance: {} } } },
    mons: { marill: { iconShiny: "", iconCols: 2 } },
    walkers: {
      brendan_red: {},
      swimmer_m: walker("swimmer_m", 16, 32, 9), swimmer_f: walker("swimmer_f", 16, 32, 9),
      ...Object.fromEntries(["brendan", "may"].flatMap((who) => ["red", "green", "blue"].map((color) => {
        const key = `${who}_surf_${color}`;
        return [key, walker(key, 32, 32, 6, 8, riders)];
      }))),
    },
    effects: { fly_bird: {}, surf_blob: sprite("effects/surf_blob", 32, 32, 3, 4, blob),
      water_surfacing: sprite("effects/water_surfacing", 16, 16, 5), ripple: sprite("effects/ripple", 16, 16, 5) },
  };
  const current = (value = art, options) => artManifestCurrent(`export default ${JSON.stringify(value)};\n`, spec, options);
  assert.equal(current(), true);
  for (const edit of [
    (a) => { a.surfVer = 0; }, (a) => { delete a.towns.petalburg.surf; },
    (a) => { delete a.towns.petalburg.waterWild; }, (a) => { a.towns.petalburg.waterWild.slots[2] = null; },
    (a) => { a.towns.petalburg.waterWild.slots[0].species = "missing"; },
    (a) => { a.towns.petalburg.waterWild.slots[0].rate = 59; },
    (a) => { a.walkers.may_surf_blue.faces.mount_right = [6]; }, (a) => { a.effects.surf_blob.cols = 3; },
  ]) {
    const changed = structuredClone(art);
    edit(changed);
    assert.equal(current(changed), false);
  }
  for (const file of [...Object.values(art.walkers), ...Object.values(art.effects)].map((s) => s.file).filter(Boolean)) {
    assert.equal(current(art, { hasAsset: (name) => name !== file }), false, file);
  }
  for (const [key, faces, count, actual] of [
    ["brendan_surf_red", emerald.surfVariants.faces, 6, riders],
    ["surf_blob", emerald.surfVariants.blob.faces, 3, blob],
  ]) {
    const fixture = blank(count * 2, 2);
    for (let i = 0; i < fixture.w * fixture.h; i++) fixture.data.set([i + 1, 0, 0, 255], i * 4);
    const { sheet, ...metadata } = walkerSheet(fixture, 2, 2, faces, key);
    assert.deepEqual(metadata, { frames: count, cols: count === 6 ? 8 : 4, faces: actual });
    const assertMirrors = (img, size) => {
      for (const face of ["right", ...(count === 6 ? ["mount_right"] : [])]) {
        const left = actual[face.replace("right", "left")][0], right = actual[face][0];
        assert.deepEqual(crop(img, right * size, 0, size, size).data, flipX(crop(img, left * size, 0, size, size)).data);
      }
    };
    assertMirrors(sheet, 2);
    const manifestFile = path.join(artDir, "manifest.json");
    const baked = fs.existsSync(manifestFile) && JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    if (baked?.surfVer === 1) {
      const sprite = baked.walkers[key] ?? baked.effects[key];
      assert.deepEqual(sprite.faces, actual);
      assertMirrors(decode(fs.readFileSync(path.join(artDir, sprite.file))), sprite.fw * baked.scale);
      assert.ok(artManifestCurrent(JSON.stringify(baked), emerald, { hasAsset: (file) => fs.existsSync(path.join(artDir, file)) }));
    }
  }
});

test("Emerald's map encounter loader keeps repeated slots and validates every exported species", () => {
  const locations = Object.fromEntries(emerald.locations.map((location) => [location.key, location]));
  assert.equal(encounterMapOf(locations.route117), "MAP_ROUTE117");
  assert.equal(encounterMapOf(locations.legends), "MAP_SOOTOPOLIS_CITY");
  assert.equal(encounterMapOf(emerald.towns.find(({ key }) => key === "dewford")), "MAP_DEWFORD_TOWN");
  const route = ["MARILL", "MARILL", "MARILL", "MARILL", "GOLDEEN"]
    .map((species, i) => ({ species: `SPECIES_${species}`, min_level: i + 10, max_level: i + 20 }));
  const source = { wild_encounter_groups: [{
    label: "gWildMonHeaders", for_maps: true, fields: [{ type: "water_mons", encounter_rates: [60, 30, 5, 4, 1] }],
    encounters: [
      { map: "MAP_ROUTE117", water_mons: { mons: route } },
      { map: "MAP_UNUSED", water_mons: { mons: route.map((m) => ({ ...m, species: "SPECIES_GOLBAT" })) } },
    ],
  }] };
  assert.deepEqual([...readWaterWild(source)], [["MAP_ROUTE117", { slots: [
    { species: "marill", min: 10, max: 20, rate: 60 },
    { species: "marill", min: 11, max: 21, rate: 30 },
    { species: "marill", min: 12, max: 22, rate: 5 },
    { species: "marill", min: 13, max: 23, rate: 4 },
    { species: "goldeen", min: 14, max: 24, rate: 1 },
  ] }]]);
  route[4].species = "SPECIES_GOLBAT";
  assert.throws(() => readWaterWild(source), /invalid water encounter slot: MAP_ROUTE117\[4\]/);
});

test("local Emerald bake keeps Surf connected to dry land without changing event water or the blob's palette", () => {
  const root = path.resolve(import.meta.dirname, ".."), artDir = path.join(root, "mods/herdrmon/art/emerald");
  const manifestPath = path.join(artDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return;
  const art = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (art.surfVer !== 1 || !art.source?.managed) return;
  const maps = { ...art.towns, ...art.locations };
  const neighbors = ([x, y]) => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
  for (const [key, map] of Object.entries(maps)) {
    const walk = new Set(map.walk.map(([x, y]) => `${x},${y}`));
    const water = new Set((map.water ?? []).map(String)), remaining = new Map(map.surf.map((t) => [String(t.slice(0, 2)), t]));
    assert.equal(remaining.size, map.surf.length);
    for (const [pos, tile] of remaining) {
      assert.equal(walk.has(pos), false, key);
      assert.ok(water.has(pos), `${key}: ${pos} is in broad water`);
      assert.equal(tile[2], Number(neighbors(tile).some((t) => walk.has(String(t)))), key);
    }
    while (remaining.size) {
      const [first, tile] = remaining.entries().next().value;
      const component = [tile];
      remaining.delete(first);
      for (let i = 0; i < component.length; i++) for (const xy of neighbors(component[i])) {
        const n = String(xy);
        if (remaining.has(n)) { component.push(remaining.get(n)); remaining.delete(n); }
      }
      assert.ok(component.length >= 6 && component.some(([, , shore]) => shore), key);
    }
    for (const { species } of map.waterWild?.slots ?? []) assert.ok(isWaterMon(species) && art.mons[species], key);
  }
  for (const key of ["petalburg", "dewford", "slateport", "pacifidlog", "route117"]) {
    assert.ok(maps[key].surf.length && maps[key].waterWild.slots.length === 5, key);
  }
  for (const x of [33, 34, 35]) {
    assert.ok(maps.dewford.water.some(([tx, ty]) => tx === x && ty === 16));
    assert.equal(maps.dewford.surf.some(([tx, ty]) => tx === x && ty === 16), false);
  }
  assert.equal(maps.legends.surf.length, 0);
  assert.equal(maps.legends.waterWild.slots[0].species, "magikarp");
  for (const key of ["rustboro", "mauville"]) {
    assert.equal(maps[key].surf.length, 0);
    assert.equal(maps[key].waterWild, undefined);
  }
  const original = path.join(root, ".cache/pokeemerald", emerald.surfVariants.blob.file);
  if (fs.existsSync(original)) {
    const rgba = scale(keyOut(decode(fs.readFileSync(original))), art.scale);
    const baked = decode(fs.readFileSync(path.join(artDir, art.effects.surf_blob.file)));
    for (let i = 0; i < rgba.data.length; i += 4) {
      if (!rgba.data[i + 3]) rgba.data.fill(0, i, i + 3);
    }
    assert.equal(Buffer.compare(crop(baked, 0, 0, rgba.w, rgba.h).data, rgba.data), 0);
  }
});

test("white silhouette RGB changes only on visible pixels and preserves every alpha", () => {
  const img = { w: 3, h: 1, data: Uint8Array.of(1, 2, 3, 0, 4, 5, 6, 128, 7, 8, 9, 255) };
  assert.equal(whiten(img), img);
  assert.deepEqual([...img.data], [1, 2, 3, 0, 248, 248, 248, 128, 248, 248, 248, 255]);
});

test("destination resolution covers explicit, XDG, macOS/Linux, and Windows homes", () => {
  assert.equal(resolveInstallDest({ env: { HERDR_APP_HOME: "/tmp/herdr" }, home: "/home/a" }), path.resolve("/tmp/herdr"));
  assert.equal(resolveInstallDest({
    env: { XDG_CONFIG_HOME: "/cfg" },
    platform: "linux",
    home: "/home/a",
    exists: (p) => p === "/cfg/herdr-app",
  }), "/cfg/herdr-app");
  assert.equal(resolveInstallDest({
    env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
    platform: "win32",
    home: "C:\\Users\\a",
    exists: () => false,
  }), path.win32.join("C:\\Users\\a\\AppData\\Roaming", "herdr-app"));
});

test("implicit soundtrack discovery is restricted to Herdrmon's data directory", () => {
  const dir = "/herdr-home/herdrmon/music";
  const file = (name) => ({ name, isFile: () => true });
  assert.equal(soundtrackInDataDir(dir, [file("Emerald OST.mp3")]), path.join(dir, "Emerald OST.mp3"));
  assert.equal(soundtrackInDataDir(dir, [file("001.mp3"), file("002.flac")]), dir);
  assert.equal(soundtrackInDataDir(dir, [file(".hidden.mp3"), file("notes.txt")]), "");
  const report = permissionsReport("/herdr-home").replaceAll("\\", "/");
  assert.match(report, /Music\/Downloads are not scanned/);
  assert.match(report, /layouts\/herdrmon\.json/);
  assert.match(report, /layouts\/herdrmon\.svg/);
  assert.match(report, /layouts\/Herdrmon-Emerald\.svg/);
  assert.match(report, /\.cache\/<edition-source>/);
  assert.match(report, /mods\/herdrmon\/art\/<edition>/);
  assert.match(report, /tools\/emulator\/target/);
  assert.match(report, /herdr-home\/herdrmon\/music/);
  assert.match(report, /herdr-home\/herdrmon\/bin/);
  assert.match(report, /on by default; --no-agent-hooks/);
  assert.match(report, /herdrmon-hooks\.mjs uninstall/);
  assert.doesNotMatch(report, /overwrite unrelated/);
});

test("fresh installs expose only herdrmon while updates retain the legacy layout alias", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-layouts-"));
  try {
    assert.deepEqual(layoutFilesForInstall(root), ["herdrmon.json", "herdrmon.svg"]);
    fs.writeFileSync(path.join(root, "Herdrmon-Emerald.json"), "{}");
    assert.deepEqual(layoutFilesForInstall(root), [
      "herdrmon.json",
      "herdrmon.svg",
      "Herdrmon-Emerald.json",
      "Herdrmon-Emerald.svg",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("same-name updater sync removes stale package files but preserves injected development files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-install-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(path.join(dst, "nested"), { recursive: true });
    fs.mkdirSync(path.join(dst, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(src, "main.js"), "new");
    fs.writeFileSync(path.join(src, "nested", "asset.txt"), "new asset");
    fs.writeFileSync(path.join(dst, "main.js"), "old");
    fs.writeFileSync(path.join(dst, "stale.js"), "stale");
    fs.writeFileSync(path.join(dst, "gpui-kit.d.ts"), "injected");
    fs.writeFileSync(path.join(dst, ".claude", "local"), "keep");

    syncDir(src, dst);

    assert.equal(fs.readFileSync(path.join(dst, "main.js"), "utf8"), "new");
    assert.equal(fs.readFileSync(path.join(dst, "nested", "asset.txt"), "utf8"), "new asset");
    assert.equal(fs.existsSync(path.join(dst, "stale.js")), false);
    assert.equal(fs.readFileSync(path.join(dst, "gpui-kit.d.ts"), "utf8"), "injected");
    assert.equal(fs.readFileSync(path.join(dst, ".claude", "local"), "utf8"), "keep");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("layout/theme merge updates exact names and leaves neighboring targets untouched", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-merge-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
    fs.writeFileSync(path.join(src, "Herdrmon-Emerald.json"), "{\"new\":true}");
    fs.writeFileSync(path.join(src, "Herdrmon-Emerald.svg"), "<svg>new</svg>");
    fs.writeFileSync(path.join(dst, "Herdrmon-Emerald.json"), "{\"old\":true}");
    fs.writeFileSync(path.join(dst, "Other.json"), "{\"keep\":true}");
    copyMerge(src, dst);
    assert.equal(fs.readFileSync(path.join(dst, "Herdrmon-Emerald.json"), "utf8"), "{\"new\":true}");
    assert.equal(fs.readFileSync(path.join(dst, "Herdrmon-Emerald.svg"), "utf8"), "<svg>new</svg>");
    assert.equal(fs.readFileSync(path.join(dst, "Other.json"), "utf8"), "{\"keep\":true}");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("selected layout copy rejects destination symlinks and leaves external files unchanged", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-selected-link-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    const external = path.join(root, "external.json");
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
    fs.writeFileSync(path.join(src, "herdrmon.json"), "{\"package\":true}");
    fs.writeFileSync(path.join(src, "herdrmon.svg"), "<svg/>");
    fs.writeFileSync(external, "{\"external\":true}");
    if (!symlinkFileOrSkip(t, external, path.join(dst, "herdrmon.json"))) return;

    assert.throws(
      () => copySelectedFiles(src, dst, ["herdrmon.json", "herdrmon.svg"]),
      /unsafe destination symlink/,
    );
    assert.equal(fs.readFileSync(external, "utf8"), "{\"external\":true}");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("syncDir rejects root and nested destination symlinks without changing external files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-sync-link-"));
  try {
    const src = path.join(root, "src");
    const external = path.join(root, "external");
    const linkedRoot = path.join(root, "linked-root");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(src, "nested", "sentinel.txt"), "package");
    fs.writeFileSync(path.join(external, "sentinel.txt"), "external");
    if (!symlinkDirOrSkip(t, external, linkedRoot)) return;

    assert.throws(() => syncDir(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");

    fs.rmSync(linkedRoot);
    fs.mkdirSync(linkedRoot);
    fs.symlinkSync(external, path.join(linkedRoot, "nested"), process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => syncDir(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("copyMerge rejects root and nested destination symlinks without changing external files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-merge-link-"));
  try {
    const src = path.join(root, "src");
    const external = path.join(root, "external");
    const linkedRoot = path.join(root, "linked-root");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(src, "nested", "sentinel.txt"), "package");
    fs.writeFileSync(path.join(external, "sentinel.txt"), "external");
    if (!symlinkDirOrSkip(t, external, linkedRoot)) return;

    assert.throws(() => copyMerge(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");

    fs.rmSync(linkedRoot);
    fs.mkdirSync(linkedRoot);
    fs.symlinkSync(external, path.join(linkedRoot, "nested"), process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => copyMerge(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("package preflight rejects every operation before an earlier target can be mutated", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-preflight-link-"));
  try {
    const syncSrc = path.join(root, "sync-src");
    const syncDst = path.join(root, "sync-dst");
    const mergeSrc = path.join(root, "merge-src");
    const external = path.join(root, "external");
    const mergeDst = path.join(root, "merge-dst");
    fs.mkdirSync(syncSrc);
    fs.mkdirSync(syncDst);
    fs.mkdirSync(mergeSrc);
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(syncSrc, "main.js"), "new");
    fs.writeFileSync(path.join(syncDst, "main.js"), "old");
    fs.writeFileSync(path.join(mergeSrc, "layout.json"), "new");
    fs.writeFileSync(path.join(external, "layout.json"), "external");
    if (!symlinkDirOrSkip(t, external, mergeDst)) return;

    assert.throws(() => preflightPackageOperations([
      { mode: "syncDir", src: syncSrc, dst: syncDst },
      { mode: "copyMerge", src: mergeSrc, dst: mergeDst },
    ]), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(syncDst, "main.js"), "utf8"), "old");
    assert.equal(fs.readFileSync(path.join(external, "layout.json"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("installer progress prints numbered phases, or JSON lines that child tools inherit", () => {
  const text = [];
  const plain = createProgress({ env: {}, write: (line) => text.push(line) });
  plain.phase("art", 2, 4, "Baking art");
  plain.step("towns", 7, 12);
  plain.step("fetching source");
  plain.step("overworld sprites", 119);
  plain.info("art source: pinned");
  assert.deepEqual(text, ["[2/4] Baking art", "[2/4] Baking art: towns 7/12", "[2/4] Baking art: fetching source", "[2/4] Baking art: overworld sprites 119", "art source: pinned"]);

  const lines = [];
  const json = createProgress({ json: true, env: {}, write: (line) => lines.push(JSON.parse(line)) });
  json.phase("art", 2, 4, "Baking art");
  const env = json.childEnv({});
  assert.equal(env[PROGRESS_ENV], "json");
  assert.deepEqual(parsePhaseEnv(env[PHASE_ENV]), { phase: "art", index: 2, total: 4, label: "Baking art" });

  const child = [];
  const tool = createProgress({ env, write: (line) => child.push(JSON.parse(line)) });
  tool.step("Pokémon", 50, 386);
  json.done(true);
  assert.deepEqual(lines[0], { event: "phase", phase: "art", index: 2, total: 4, label: "Baking art" });
  assert.deepEqual(child[0], { event: "step", phase: "art", label: "Pokémon", done: 50, of: 386 });
  assert.deepEqual(lines.at(-1), { event: "done", phase: "install", ok: true });

  assert.deepEqual(createProgress({ env: {} }).childEnv({ KEEP: "1" }), { KEEP: "1" });
  assert.equal(parsePhaseEnv("garbage"), null);
  assert.deepEqual([1, 2, 50, 51, 100, 386].map((n) => shouldReport(n, 386, 50)), [true, false, true, false, true, true]);
});

test("WSL installs target Herdr's Windows home and write Windows paths into the music index", () => {
  assert.equal(isWsl({ platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" } }), true);
  assert.equal(isWsl({ platform: "linux", env: {}, procVersion: () => "Linux version 6.6.87.2-microsoft-standard-WSL2" }), true);
  assert.equal(isWsl({ platform: "linux", env: {}, procVersion: () => "Linux version 7.3.6-arch" }), false);
  assert.equal(isWsl({ platform: "win32", env: { WSL_DISTRO_NAME: "x" } }), false);

  const winHome = "/mnt/c/Users/ash/AppData/Roaming/herdr-app";
  const dest = (exists, extra = {}) => resolveInstallDest({
    env: {}, platform: "linux", home: "/home/ash", exists, wsl: true,
    windowsAppData: () => "/mnt/c/Users/ash/AppData/Roaming", ...extra,
  });
  assert.equal(dest((p) => p === winHome), winHome);
  assert.equal(dest(() => false), "/home/ash/.config/herdr-app");
  assert.equal(dest((p) => p === winHome, { env: { HERDR_APP_HOME: "/x/home" } }), "/x/home");
  assert.equal(dest(() => true, { windowsAppData: () => null }), "/home/ash/.config/herdr-app");

  const toWin = (p) => p.replace(/^\/mnt\/c\//, "C:\\").replaceAll("/", "\\");
  assert.deepEqual(
    windowsMusicIndex({ mode: "ranges", file: "/mnt/c/m/ost.mp3", tracks: [{ n: 1, from: 0, to: 9 }] }, toWin),
    { mode: "ranges", file: "C:\\m\\ost.mp3", tracks: [{ n: 1, from: 0, to: 9 }] },
  );
  assert.deepEqual(
    windowsMusicIndex({ mode: "files", dir: "/mnt/c/m", tracks: [{ n: 1, file: "/mnt/c/m/001.mp3" }] }, toWin).tracks[0].file,
    "C:\\m\\001.mp3",
  );
});

test("the soundtrack player starts through PowerShell on Windows (powershell.exe under WSL) and sh elsewhere", () => {
  assert.deepEqual(playerRunner("linux", false, "/h"), ["sh", "/h/mods/herdrmon/play.sh"]);
  assert.deepEqual(playerRunner("macos", false, "/h"), ["sh", "/h/mods/herdrmon/play.sh"]);
  assert.equal(playerRunner("windows", false, "C:/h")[0], "powershell");
  assert.equal(playerRunner("windows", true, "C:/h")[0], "powershell.exe");
  assert.equal(playerRunner("windows", true, "C:/h").at(-1), "C:/h/mods/herdrmon/play.ps1");
});

test("the silent MP3 fixture is a run of valid 128 kbps MPEG-1 Layer III frames", () => {
  const mp3 = silentMp3(2);
  assert.equal(mp3.length % 417, 0);
  assert.equal(mp3.length / 417, Math.ceil((2 * 44100) / 1152));
  assert.deepEqual([...mp3.subarray(417, 421)], [0xff, 0xfb, 0x90, 0xc0]);
});

test("agents are connected by default, a no is remembered across updates, and Codex's approval is tracked", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-hook-step-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(import.meta.dirname, ".."), dest = path.join(tmp, "herdr-app"), home = path.join(tmp, "home");
  fs.mkdirSync(dest);
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const savedPath = process.env.PATH;
  process.env.PATH = path.join(tmp, "no-bin"); // only the config folders above count as installed agents
  t.after(() => { process.env.PATH = savedPath; });
  const marker = () => JSON.parse(fs.readFileSync(path.join(dest, "herdrmon", "hooks", "installed.json"), "utf8"));

  // Default: the agents found are connected, and Codex is flagged for approval.
  let step = await agentHooksStep(repo, dest, { home });
  assert.equal(step.off, false);
  assert.deepEqual(step.wired.map((r) => r.agent).sort(), ["claude", "codex"]);
  const codex = step.wired.find((r) => r.agent === "codex");
  assert.equal(codex.changed, true);
  assert.match(codex.approval, /\/hooks/);
  const changedAt = marker().agents.codex.approval.changedAt;
  assert.ok(changedAt);
  assert.equal(marker().agents.claude.approval, undefined);

  // An identical update leaves Codex's hooks, and so its approval, alone.
  step = await agentHooksStep(repo, dest, { home });
  assert.equal(step.wired.find((r) => r.agent === "codex").changed, false);
  assert.equal(marker().agents.codex.approval.changedAt, changedAt);

  // No: the hooks go, the files stay for the settings switch, and updates keep them off.
  step = await agentHooksStep(repo, dest, { home, choice: false });
  assert.equal(step.off, true);
  assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"))).includes("herdrmon"), false);
  assert.ok(fs.existsSync(path.join(dest, "herdrmon", "hooks", "herdrmon-hooks.mjs")));
  step = await agentHooksStep(repo, dest, { home });
  assert.deepEqual(step, { wired: [], off: true });

  // Yes again (--agent-hooks, or the switch) connects them.
  step = await agentHooksStep(repo, dest, { home, choice: true });
  assert.deepEqual(step.wired.map((r) => r.agent).sort(), ["claude", "codex"]);
  assert.equal(fs.existsSync(path.join(dest, "herdrmon", "hooks", "disconnected")), false);
});

test("--agent-hooks copies the hook core out of the checkout, and updates keep the recorded agents and add new ones", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-agent-hooks-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const savedPath = process.env.PATH;
  process.env.PATH = path.join(tmp, "no-bin"); // this computer's real agents stay out of it
  t.after(() => { process.env.PATH = savedPath; });
  const repo = path.join(import.meta.dirname, ".."), dest = path.join(tmp, "herdr-app"), home = path.join(tmp, "home");
  fs.mkdirSync(dest);
  assert.equal(agentHooksInstalled(dest), false);
  const first = await installAgentHooks(repo, dest, { agents: ["claude", "pi"], home });
  assert.deepEqual(first.map((r) => r.agent), ["claude", "pi"]);
  const hooks = path.join(dest, "herdrmon", "hooks");
  assert.ok(fs.existsSync(path.join(hooks, "herdrmon-hook.mjs")) && fs.existsSync(path.join(hooks, "herdrmon-hooks.mjs")));
  assert.equal(agentHooksInstalled(dest), true);
  // The shim and the plugin point at the copy in Herdr's home, never at the checkout.
  const shim = fs.readFileSync(path.join(home, ".claude", "hooks", "herdrmon-subagents"), "utf8");
  assert.ok(shim.includes(path.join(hooks, "herdrmon-hook.mjs")));
  // The extension embeds the path as a JS string literal (backslashes escaped on Windows).
  assert.ok(fs.readFileSync(path.join(home, ".pi", "agent", "extensions", "herdrmon.ts"), "utf8").includes(JSON.stringify(path.join(hooks, "herdrmon-hook.mjs"))));
  // An update without --agents rewires the same agents, plus any installed since.
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  const update = await installAgentHooks(repo, dest, { home });
  assert.deepEqual(update.map((r) => r.agent), ["claude", "codex", "pi"]);
});
