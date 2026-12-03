// Where Emerald's art comes from in the pokeemerald decompilation.
import ed, { speciesOf } from "../../mods/herdrmon/editions/emerald.js";
import { isTerrainTile } from "../../mods/herdrmon/scene-choreography.js";

const P = "graphics/object_events/pics";
const people = [...new Set([...ed.trainers, ...ed.townsfolk, "hiker", "scientist_1", "artist", "fisherman", "sailor", "cameraman", "nurse", "steven", "prof_birch", "archie", "maxie"])];
const where = { brendan: `${P}/people/brendan/walking.png`, may: `${P}/people/may/walking.png`, archie: `${P}/people/team_aqua/archie.png`, maxie: `${P}/people/team_magma/maxie.png` };
for (const t of ed.towns) if (t.leader) where[t.leader] = `${P}/people/gym_leaders/${t.leader}.png`;
const walkers = Object.fromEntries([...people, ...ed.towns.filter((t) => t.leader).map((t) => t.leader)].map((k) => [k, where[k] ?? `${P}/people/${k}.png`]));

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
      "/src/data/object_events/", "/src/event_object_movement.c", "/src/pokemon_icon.c",
      `/${P}/people/`, `/${P}/pokemon/`, "/graphics/object_events/palettes/",
      "/graphics/pokemon/", "!/graphics/pokemon/**/footprint.png", "!/graphics/pokemon/**/back.png",
      "!/graphics/pokemon/unown/[b-z]/**", "!/graphics/pokemon/unown/*_mark/**",
      "/graphics/text_window/", "/graphics/field_effects/pics/",
    ],
  },
  sparseMapPaths: (layouts) => sparseMapPaths(layouts, ed),
  walkers,
  // Bigger overworld sprites: [file, frame width, frame height].
  bigWalkers: {
    rayquaza: [`${P}/pokemon/rayquaza.png`, 64, 64],
    kyogre: [`${P}/pokemon/kyogre.png`, 32, 32],
    groudon: [`${P}/pokemon/groudon.png`, 32, 32],
    wingull: [`${P}/pokemon/wingull.png`, 16, 16],
  },
  // Field effects: [file, frame width].
  effects: {
    exclamation: ["graphics/field_effects/pics/emotion_exclamation.png", 16],
    question: ["graphics/field_effects/pics/emotion_question.png", 16],
    heart: ["graphics/field_effects/pics/emotion_heart.png", 16],
    tall_grass: ["graphics/field_effects/pics/tall_grass.png", 16],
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
      palRed: "graphics/object_events/palettes/ruby_sapphire_brendan.pal",
      palBase: "graphics/object_events/palettes/brendan.pal",
    },
    may: {
      walk: `${P}/people/may/walking.png`,
      run: `${P}/people/may/running.png`,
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
