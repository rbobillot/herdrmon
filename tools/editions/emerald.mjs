// Where Emerald's art comes from in the pokeemerald decompilation.
import ed, { speciesOf } from "../../mods/herdrmon/editions/emerald.js";
import { isWaterMon } from "../../mods/herdrmon/editions/pokedex.js";
import { isTerrainTile } from "../../mods/herdrmon/scene-choreography.js";
import { BALL_WEIGHTS } from "../../mods/herdrmon/balls.js";

const P = "graphics/object_events/pics";
const people = [...new Set([...ed.trainers, ...ed.townsfolk, "hiker", "scientist_1", "artist", "fisherman", "sailor", "cameraman", "nurse", "steven", "prof_birch", "archie", "maxie", "swimmer_m", "swimmer_f"])];
const where = { brendan: `${P}/people/brendan/walking.png`, may: `${P}/people/may/walking.png`, archie: `${P}/people/team_aqua/archie.png`, maxie: `${P}/people/team_magma/maxie.png` };
const leaders = [...new Set([...ed.towns, ...ed.locations].flatMap((entry) => [entry.leader, entry.coLeader]).filter(Boolean))];
for (const leader of leaders) where[leader] = `${P}/people/gym_leaders/${leader}.png`;
const walkers = Object.fromEntries([...people, ...leaders].map((k) => [k, where[k] ?? `${P}/people/${k}.png`]));

export const SURF_RATES = [60, 30, 5, 4, 1];
export const encounterMapOf = (entry) => entry.encounterMap ?? entry.layout.replace(/^LAYOUT_/, "MAP_");

export function readWaterWild(source, entries = [...ed.towns, ...ed.locations]) {
  const headers = source.wild_encounter_groups?.find(({ label, for_maps }) => label === "gWildMonHeaders" && for_maps);
  const rates = headers?.fields?.find(({ type }) => type === "water_mons")?.encounter_rates;
  if (!Array.isArray(headers?.encounters) || String(rates) !== String(SURF_RATES)) {
    throw new Error("wild_encounters.json: invalid gWildMonHeaders water fields");
  }
  const required = new Set(entries.map(encounterMapOf));
  const byMap = new Map();
  for (const { map, water_mons: water } of headers.encounters) {
    if (!required.has(map) || !water) continue;
    if (!Array.isArray(water.mons) || water.mons.length !== SURF_RATES.length || byMap.has(map)) {
      throw new Error(`invalid water encounter table: ${map}`);
    }
    const slots = water.mons.map(({ species: symbol, min_level: min, max_level: max }, i) => {
      const species = String(symbol).replace(/^SPECIES_/, "").toLowerCase();
      if (!isWaterMon(species) || !Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 100) {
        throw new Error(`invalid water encounter slot: ${map}[${i}] ${symbol}`);
      }
      return { species, min, max, rate: SURF_RATES[i] };
    });
    byMap.set(map, { slots });
  }
  return byMap;
}

export function sparseMapPaths(layouts, edition = ed) {
  const byId = new Map((layouts ?? []).map((layout) => [layout.id, layout]));
  const paths = new Set();
  for (const entry of [...(edition.towns ?? []), ...(edition.locations ?? [])]) {
    const layout = byId.get(entry.layout);
    if (!layout) throw new Error(`layout metadata not found: ${entry.layout}`);
    for (const file of [layout.blockdata_filepath, layout.border_filepath]) {
      if (!file) throw new Error(`layout path missing for ${entry.layout}`);
      paths.add(`/${String(file).replace(/\/[^/]+$/, "")}/`);
    }
  }
  return [...paths];
}

export function assertRequiredMapWalks(manifest, edition = ed) {
  const strictScenes = Number(manifest?.sceneVer) >= 2;
  for (const [bucket, entries] of [["towns", edition.towns ?? []], ["locations", edition.locations ?? []]]) {
    for (const entry of entries) {
      const map = manifest?.[bucket]?.[entry.key];
      if (!map) throw new Error(`baked map missing: ${bucket}.${entry.key}`);
      if (!Array.isArray(map.walk) || map.walk.length === 0) {
        throw new Error(`baked map walk component is empty: ${bucket}.${entry.key}`);
      }
      if (!strictScenes || !entry.scene) continue;
      if (map.scene?.kind !== entry.scene.kind) {
        throw new Error(`compiled scene missing: ${bucket}.${entry.key}.${entry.scene.kind}`);
      }
      const walk = new Set(map.walk.map(([x, y]) => `${x},${y}`));
      for (const name of Object.keys(entry.scene.anchors ?? {})) {
        if (!map.scene.anchors?.[name]) {
          throw new Error(`compiled scene anchor missing: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const [name, anchor] of Object.entries(map.scene.anchors ?? {})) {
        if (!walk.has(`${anchor.x},${anchor.y}`)) {
          throw new Error(`compiled scene anchor is not walkable: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const name of Object.keys(entry.scene.terrainAnchors ?? {})) {
        if (!map.scene.terrainAnchors?.[name]) {
          throw new Error(`compiled scene terrain anchor missing: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const [name, anchor] of Object.entries(map.scene.terrainAnchors ?? {})) {
        if (!isTerrainTile(map, anchor.terrain, anchor)) {
          throw new Error(`compiled scene anchor is not ${anchor.terrain}: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const name of Object.keys(entry.scene.zones ?? {})) {
        if (!map.scene.zones?.[name]) {
          throw new Error(`compiled scene zone missing: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const [name, zone] of Object.entries(map.scene.zones ?? {})) {
        const min = entry.scene.zones?.[name]?.min ?? 1;
        if (!Array.isArray(zone) || zone.length < min || zone.some(({ x, y }) => !walk.has(`${x},${y}`))) {
          throw new Error(`compiled scene zone is invalid: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const name of Object.keys(entry.scene.effects ?? {})) {
        if (!map.scene.effects?.[name]) {
          throw new Error(`compiled scene effect missing: ${bucket}.${entry.key}.${name}`);
        }
      }
      for (const [name, effectSpec] of Object.entries(map.scene.effects ?? {})) {
        if (!walk.has(`${effectSpec.base?.x},${effectSpec.base?.y}`)) {
          throw new Error(`compiled scene effect anchor is not walkable: ${bucket}.${entry.key}.${name}`);
        }
      }
    }
  }
  return true;
}

export default {
  ...ed,
  decomp: {
    name: "pokeemerald",
    url: "https://github.com/pret/pokeemerald",
    revision: "3dfc6a03000c10c66923850a0e8b38539349a284",
    paths: [
      "/data/layouts/layouts.json",
      "/data/tilesets/primary/general/", "/data/tilesets/primary/building/", "/data/tilesets/secondary/",
      "!/data/tilesets/**/anim/",
      "/src/data/object_events/", "/src/data/wild_encounters.json", "/src/data/field_effects/", "/src/event_object_movement.c", "/src/pokemon_icon.c",
      `/${P}/people/`, `/${P}/pokemon/`, "/graphics/object_events/palettes/",
      "/graphics/pokemon/", "!/graphics/pokemon/**/footprint.png", "!/graphics/pokemon/**/back.png",
      "!/graphics/pokemon/unown/[b-z]/**", "!/graphics/pokemon/unown/*_mark/**",
      "/graphics/text_window/", "/graphics/field_effects/pics/", "/graphics/balls/",
      "/graphics/bag/bag_male.png", "/graphics/bag/bag.pal", "/graphics/items/icons/", "/graphics/items/icon_palettes/",
      "/graphics/pokemon_storage/wallpapers/", "!/graphics/pokemon_storage/wallpapers/icons/",
      "/graphics/pokemon_storage/hand_cursor.png",
    ],
  },
  surfVariants: {
    encounters: "src/data/wild_encounters.json",
    pools: { towns: ["petalburg", "dewford", "slateport", "pacifidlog"], locations: ["route117", "legends"] },
    faces: { down: [0], up: [2], left: [4], right: ["flip", 4], mount_down: [1], mount_up: [3], mount_left: [5], mount_right: ["flip", 5] },
    blob: { file: "graphics/field_effects/pics/surf_blob.png", faces: { down: [0], up: [1], left: [2], right: ["flip", 2] } },
  },
  sparseMapPaths: (layouts) => sparseMapPaths(layouts, ed),
  walkers,
  balls: Object.fromEntries(Object.keys(BALL_WEIGHTS).map((ball) => [ball, `graphics/balls/${ball}.png`])),
  ballFrame: { w: 16, h: 16, closed: 0, half: 1, open: 2 },
  // Bag screen (Files / Changes "Bag" styles): the Bag sprite sheet and item icons recoloured with
  // their own palettes. [icon, palette] per baked key.
  bag: { sheet: "graphics/bag/bag_male.png", pal: "graphics/bag/bag.pal", frame: 64 },
  // PC Boxes: Emerald's sixteen standard wallpapers (in the game's default box order) and the hand.
  // [frame, bg] tile counts are graphics_file_rules.mk's -num_tiles (null keeps the whole sheet).
  pc: {
    dir: "graphics/pokemon_storage/wallpapers",
    wallpapers: {
      forest: [55, null], city: [52, null], desert: [null, null], savanna: [45, 23],
      crag: [49, null], volcano: [56, null], snow: [57, null], cave: [55, null],
      beach: [46, 23], seafloor: [54, null], river: [51, 11], sky: [45, null],
      polkadot: [54, null], pokecenter: [35, null], machine: [33, null], plain: [18, null],
    },
    hand: { sheet: "graphics/pokemon_storage/hand_cursor.png", frame: 32 },
  },
  items: Object.fromEntries([
    ["potion"], ["poke_ball"], ["escape_rope"], ["full_heal"], ["tm_case"],
    ...["normal", "fire", "water", "grass", "electric", "psychic", "ice", "dragon", "dark", "steel", "rock", "ground", "poison", "fighting", "flying", "ghost"]
      .map((type) => [`tm_${type}`, "tm", `${type}_tm_hm`]),
  ].map(([key, icon = key, palette = key]) => [key, [`graphics/items/icons/${icon}.png`, `graphics/items/icon_palettes/${palette}.pal`]])),
  ballOpen: "graphics/balls/open.png",
  // Bigger overworld sprites: [file, frame width, frame height, optional facing metadata].
  bigWalkers: {
    rayquaza: [`${P}/pokemon/rayquaza.png`, 64, 64],
    kyogre: [`${P}/pokemon/kyogre.png`, 32, 32, { faces: { down: [0, 1], up: [0, 1], left: [2, 3], right: ["flip", 2, 3] } }],
    groudon: [`${P}/pokemon/groudon.png`, 32, 32, { faces: { down: [0, 1], up: [0, 1], left: [2, 3], right: ["flip", 2, 3] } }],
    wingull: [`${P}/pokemon/wingull.png`, 16, 16],
  },
  // Field effects: [file, frame width].
  effects: {
    exclamation: ["graphics/field_effects/pics/emotion_exclamation.png", 16],
    question: ["graphics/field_effects/pics/emotion_question.png", 16],
    heart: ["graphics/field_effects/pics/emotion_heart.png", 16],
    tall_grass: ["graphics/field_effects/pics/tall_grass.png", 16],
    water_surfacing: ["graphics/field_effects/pics/water_surfacing.png", 16],
    ripple: ["graphics/field_effects/pics/ripple.png", 16],
    sparkle: ["graphics/field_effects/pics/sparkle.png", 16],
    pokeball_glow: ["graphics/field_effects/pics/pokeball_glow.png", 8],
    fly_bird: ["graphics/field_effects/pics/bird.png", 32],
  },
  // Player trainer (Brendan / May): walking + running sheets in Red, Green, and Blue outfits,
  // plus type-colored Running Shoes overlays for non-Fire/Grass/Water Pokémon.
  playerVariants: {
    brendan: {
      walk: `${P}/people/brendan/walking.png`,
      run: `${P}/people/brendan/running.png`,
      surf: `${P}/people/brendan/surfing.png`,
      palRed: "graphics/object_events/palettes/ruby_sapphire_brendan.pal",
      palBase: "graphics/object_events/palettes/brendan.pal",
    },
    may: {
      walk: `${P}/people/may/walking.png`,
      run: `${P}/people/may/running.png`,
      surf: `${P}/people/may/surfing.png`,
      palRed: "graphics/object_events/palettes/ruby_sapphire_may.pal",
      palBase: "graphics/object_events/palettes/may.pal",
    },
  },
  shoePalettes: {
    normal: [[216, 208, 176], [152, 144, 112]],
    fighting: [[208, 64, 48], [144, 36, 24]],
    flying: [[168, 144, 240], [112, 88, 184]],
    poison: [[184, 80, 184], [128, 48, 136]],
    ground: [[224, 192, 104], [168, 136, 56]],
    rock: [[184, 160, 56], [128, 112, 32]],
    bug: [[168, 184, 32], [112, 128, 16]],
    ghost: [[144, 104, 192], [88, 64, 136]],
    steel: [[184, 184, 208], [120, 120, 152]],
    electric: [[248, 208, 48], [184, 136, 16]],
    psychic: [[248, 88, 136], [184, 48, 96]],
    ice: [[136, 224, 240], [72, 168, 192]],
    dragon: [[128, 80, 248], [80, 40, 184]],
    dark: [[104, 88, 80], [64, 52, 48]],
  },
  species: () => speciesOf(ed),
};
