// Where Emerald's art comes from in the pokeemerald decompilation.
import ed, { speciesOf } from "../../mods/herdrmon/editions/emerald.js";

const P = "graphics/object_events/pics";
const people = [...new Set([...ed.trainers, ...ed.townsfolk, "hiker", "scientist_1", "artist", "fisherman", "sailor", "cameraman", "nurse", "steven", "prof_birch", "archie", "maxie"])];
const where = { brendan: `${P}/people/brendan/walking.png`, may: `${P}/people/may/walking.png`, archie: `${P}/people/team_aqua/archie.png`, maxie: `${P}/people/team_magma/maxie.png` };
for (const t of ed.towns) if (t.leader) where[t.leader] = `${P}/people/gym_leaders/${t.leader}.png`;
const walkers = Object.fromEntries([...people, ...ed.towns.filter((t) => t.leader).map((t) => t.leader)].map((k) => [k, where[k] ?? `${P}/people/${k}.png`]));

export default {
  ...ed,
  decomp: {
    name: "pokeemerald",
    url: "https://github.com/pret/pokeemerald",
    paths: [
      "/data/layouts/layouts.json",
      ...ed.towns.map((t) => `/data/layouts/${t.layout.replace(/^LAYOUT_/, "").toLowerCase().replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase())}/`),
      "/data/tilesets/primary/general/", "/data/tilesets/secondary/",
      "!/data/tilesets/**/anim/",
      "/src/data/object_events/", "/src/event_object_movement.c", "/src/pokemon_icon.c",
      `/${P}/people/`, `/${P}/pokemon/`, "/graphics/object_events/palettes/",
      "/graphics/pokemon/", "!/graphics/pokemon/**/footprint.png", "!/graphics/pokemon/**/back.png", "!/graphics/pokemon/**/shiny.pal",
      "!/graphics/pokemon/unown/[b-z]/**", "!/graphics/pokemon/unown/*_mark/**",
      "/graphics/text_window/", "/graphics/field_effects/pics/",
    ],
  },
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
  },
  species: () => speciesOf(ed),
};
