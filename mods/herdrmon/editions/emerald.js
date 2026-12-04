// Pokémon Emerald: Hoenn. Everything an edition decides, as plain data: the build script reads it
// to know which art to bake, the mod reads it to cast the scene. Another edition (Crystal, Red…)
// is another file with the same shape.

import { POKEDEX, EVOLUTIONS } from "./pokedex.js";

export const MAIN_AGENTS = ["claude", "codex", "cursor", "opencode", "gemini", "copilot", "amp", "pi", "grok"];

export default {
  key: "emerald",
  title: "EMERALD",
  region: "HOENN",
  money: "₽",
  pokedex: POKEDEX,
  evolutions: EVOLUTIONS,
  mainAgents: MAIN_AGENTS,

  // Spaces become towns, in the order Herdr first sees them (a space keeps its town).
  towns: [
    { key: "littleroot", name: "LITTLEROOT TOWN", layout: "LAYOUT_LITTLEROOT_TOWN" },
    { key: "oldale", name: "OLDALE TOWN", layout: "LAYOUT_OLDALE_TOWN" },
    { key: "petalburg", name: "PETALBURG CITY", layout: "LAYOUT_PETALBURG_CITY", leader: "norman" },
    { key: "rustboro", name: "RUSTBORO CITY", layout: "LAYOUT_RUSTBORO_CITY", leader: "roxanne" },
    { key: "dewford", name: "DEWFORD TOWN", layout: "LAYOUT_DEWFORD_TOWN", leader: "brawly" },
    { key: "slateport", name: "SLATEPORT CITY", layout: "LAYOUT_SLATEPORT_CITY" },
    { key: "mauville", name: "MAUVILLE CITY", layout: "LAYOUT_MAUVILLE_CITY", leader: "wattson" },
    { key: "verdanturf", name: "VERDANTURF TOWN", layout: "LAYOUT_VERDANTURF_TOWN" },
    { key: "fallarbor", name: "FALLARBOR TOWN", layout: "LAYOUT_FALLARBOR_TOWN" },
    { key: "lavaridge", name: "LAVARIDGE TOWN", layout: "LAYOUT_LAVARIDGE_TOWN", leader: "flannery" },
    { key: "fortree", name: "FORTREE CITY", layout: "LAYOUT_FORTREE_CITY", leader: "winona" },
    { key: "pacifidlog", name: "PACIFIDLOG TOWN", layout: "LAYOUT_PACIFIDLOG_TOWN" },
  ],

  // Activity and interaction locations. These are independent of stable space→town assignment.
  locations: [
    { key: "route117", name: "ROUTE 117 · DAY CARE", layout: "LAYOUT_ROUTE117", encounterMap: "MAP_ROUTE117" },
    {
      key: "gym",
      name: "RUSTBORO GYM",
      layout: "LAYOUT_RUSTBORO_CITY_GYM",
      compact: true,
      interior: true,
      scene: {
        kind: "gym",
        choreography: true,
        allowEncounters: false,
        // Local map coordinates: Roxanne's pinned object and the adjacent platform floor.
        anchors: { leader: [5, 2], player: [5, 3], partner: [4, 3], entrance: [5, 18] },
        unique: ["leader", "player", "partner", "entrance"],
      },
    },
    {
      key: "center",
      name: "POKéMON CENTER",
      layout: "LAYOUT_POKEMON_CENTER_1F",
      compact: true,
      interior: true,
      scene: {
        kind: "center",
        choreography: true,
        allowEncounters: false,
        // Actors derive from the first floor tile in front of the counter; Nurse Joy is offset
        // visually back to her pinned post while keeping her logical base collision-safe.
        anchors: { nurse: [7, 4], partner: [6, 5], player: [8, 5], machineBase: [7, 4], entrance: [7, 7] },
        unique: ["nurse", "partner", "player", "entrance"],
        visualOffsets: { nurse: [0, -64] },
        effects: {
          machineBalls: {
            base: "machineBase",
            baseLocal: [7.5, 4.5],
            offsets: [[-3, -1.9], [-2.25, -1.9], [-1.5, -1.9], [-0.75, -1.9], [0, -1.9], [0.75, -1.9]],
            visualRect: [4, 2, 5, 2],
          },
        },
      },
    },
    {
      key: "house",
      name: "REST HOUSE",
      layout: "LAYOUT_HOUSE_WITH_BED",
      compact: true,
      interior: true,
      scene: {
        kind: "house",
        choreography: true,
        allowEncounters: false,
        anchors: { player: [4, 6], entrance: [5, 7] },
        unique: ["player", "entrance"],
        zones: {
          rest: { rect: [0, 2, 3, 6], min: 5 },
          roam: { rect: [3, 2, 7, 6], min: 30 },
        },
      },
    },
    {
      key: "lab",
      name: "PROF. BIRCH'S LAB",
      layout: "LAYOUT_LITTLEROOT_TOWN_PROFESSOR_BIRCHS_LAB",
      compact: true,
      interior: true,
      scene: { kind: "lab", allowEncounters: false, anchors: { entrance: [6, 11] } },
    },
    {
      key: "mart",
      name: "POKé MART",
      layout: "LAYOUT_MART",
      compact: true,
      interior: true,
      scene: { kind: "mart", allowEncounters: false, anchors: { entrance: [5, 7] } },
    },
    {
      key: "arena",
      name: "BATTLE ARENA",
      layout: "LAYOUT_BATTLE_FRONTIER_BATTLE_ARENA_BATTLE_ROOM",
      compact: true,
      interior: true,
      scene: {
        kind: "arena",
        choreography: true,
        allowEncounters: false,
        anchors: { entrance: [8, 10] },
        zones: {
          player: { rect: [0, 3, 2, 8], min: 16 },
          focused: { rect: [2, 3, 5, 8], min: 40 },
          neutral: { rect: [7, 3, 3, 8], min: 24 },
          opposing: { rect: [10, 3, 5, 8], min: 40 },
        },
      },
    },
    {
      key: "legends",
      encounterMap: "MAP_SOOTOPOLIS_CITY",
      name: "SOOTOPOLIS · LEGENDS",
      layout: "LAYOUT_SOOTOPOLIS_CITY_LEGENDS_BATTLE",
      compact: true,
      scene: {
        kind: "legends",
        choreography: true,
        allowEncounters: false,
        // Canonical Emerald object-event staging from SootopolisCity/map.json. Kyogre's event
        // base (34,44) is a blocked 2×2 shadow, so collision validation uses the water immediately
        // above it and a two-tile visual offset to preserve its exact on-screen position.
        terrainAnchors: {
          groudon: { terrain: "ground", at: [28, 44] },
          observer: { terrain: "water", at: [31, 40] },
          rayquaza: { terrain: "air", at: [31, 41] },
          kyogre: { terrain: "water", at: [34, 42] },
        },
        unique: ["groudon", "rayquaza", "kyogre", "observer"],
        footprints: { groudon: [2, 2], rayquaza: [4, 4], kyogre: [2, 2] },
        visualOffsets: { kyogre: [0, 64] },
      },
    },
  ],
  sanctuaryLocation: "route117",

  // An agent is a trainer with a partner Pokémon. The partner comes from the program and evolves
  // as the agent finishes tasks (its level): [species, level it evolves at, next species, …].
  // The 9 main agents get the 9 Gen 1–3 starters; all other agents get other Gen 1–3 Pokémon.
  partners: {
    // 9 main agents → 9 Gen 1–3 starters
    claude: ["charmander", 16, "charmeleon", 36, "charizard"],
    codex: ["mudkip", 16, "marshtomp", 36, "swampert"],
    cursor: ["treecko", 16, "grovyle", 36, "sceptile"],
    opencode: ["squirtle", 16, "wartortle", 36, "blastoise"],
    gemini: ["bulbasaur", 16, "ivysaur", 32, "venusaur"],
    copilot: ["totodile", 18, "croconaw", 30, "feraligatr"],
    amp: ["cyndaquil", 14, "quilava", 36, "typhlosion"],
    pi: ["torchic", 16, "combusken", 36, "blaziken"],
    grok: ["chikorita", 16, "bayleef", 32, "meganium"],

    // Other agents → other Gen 1–3 Pokémon
    kiro: ["beldum", 20, "metang", 45, "metagross"],
    goose: ["wingull", 25, "pelipper"],
    aider: ["eevee", 25, "espeon"],
    droid: ["porygon", 20, "porygon2"],
    kimi: ["ralts", 20, "kirlia", 30, "gardevoir"],
    hermes: ["pidgey", 18, "pidgeotto", 36, "pidgeot"],
    antigravity: ["dratini", 30, "dragonair", 55, "dragonite"],
    crush: ["larvitar", 30, "pupitar", 55, "tyranitar"],
    omp: ["pichu", 15, "pikachu", 30, "raichu"],
    pig: ["spoink", 32, "grumpig"],
    "dsh-tui": ["magikarp", 20, "gyarados"],
    mastracode: ["abra", 16, "kadabra", 36, "alakazam"],
    qoder: ["aron", 32, "lairon", 42, "aggron"],
    muse: ["swablu", 35, "altaria"],
    "command-code": ["magnemite", 30, "magneton"],
    "prime-agent": ["scyther", 25, "scizor"],
    ollama: ["mareep", 15, "flaaffy", 30, "ampharos"],
    agent: ["kecleon"], // any other agent: the colour-changing Pokémon, which adapts
  },

  // Who the trainer is: agents get trainer classes, plain shells are townsfolk whose look follows
  // what runs in them. Keys are overworld sprites (walkers below).
  trainers: ["brendan", "may", "expert_m", "expert_f", "psychic_m", "hex_maniac", "black_belt", "gentleman", "beauty", "camper", "picnicker", "rich_boy", "school_kid_m", "lass", "bug_catcher", "maniac"],
  townsfolk: ["boy_1", "girl_1", "man_1", "lass", "school_kid_m", "camper", "picnicker"],
  // A shell's program (Herdr's program key, or its name) → who stands there.
  jobs: [
    [/^(cargo|npm|pnpm|yarn|bun|make|gradle|mvn|go|rustc|cmake|ninja|bazel|xcodebuild|vite|webpack|turbo)$/, "hiker"],
    [/^(vitest|jest|pytest|mocha|rspec|playwright|cypress|test)$/, "scientist_1"],
    [/^(nvim|vim|vi|emacs|helix|hx|nano|micro|kak|code)$/, "artist"],
    [/^(tail|less|journalctl|lnav|stern|logs|watch|htop|btop|top)$/, "fisherman"],
    [/^(docker|podman|kubectl|k9s|helm|terraform|ssh|mosh)$/, "sailor"],
    [/^(git|lazygit|tig|gh|jj)$/, "cameraman"],
    [/doctor/, "nurse"],
  ],

  // Sub-agents are the trainer's other Pokémon, sent out of their balls. Wild Pokémon jump out of
  // the tall grass while an agent works. Both are drawn from Hoenn's routes.
  party: ["zigzagoon", "wurmple", "taillow", "lotad", "seedot", "shroomish", "slakoth", "whismur", "makuhita", "azurill",
    "nosepass", "skitty", "sableye", "mawile", "aron", "meditite", "plusle", "minun", "gulpin", "carvanha", "wailmer",
    "numel", "torkoal", "spoink", "trapinch", "cacnea", "zangoose", "seviper", "lunatone", "solrock", "barboach",
    "corphish", "kecleon", "shuppet", "duskull", "tropius", "chimecho", "snorunt", "spheal", "bagon", "feebas", "lileep", "anorith"],
  wild: ["poochyena", "zigzagoon", "wurmple", "taillow", "lotad", "seedot", "ralts", "surskit", "shroomish", "nincada",
    "whismur", "marill", "geodude", "oddish", "electrike", "gulpin", "numel", "spinda", "swablu", "tentacool", "magikarp", "wingull"],

  // The weather of the whole region follows every agent at once.
  //  drought (Groudon): several agents working at the same time;
  //  rain    (Kyogre):  several agents waiting on you;
  //  Rayquaza flies across the sky when all the work is done and the skies clear.
  legendaries: { drought: "groudon", rain: "kyogre", clear: "rayquaza" },
  extraMons: ["rayquaza", "kyogre", "groudon", "latias", "latios", "jirachi", "deoxys"],

  // The soundtrack, for the music player: one long MP3 (this rip, 320 kbps), its tracks as
  // [start in seconds, name], and which track is each town's theme and each moment's (by number, from 1).
  soundtrack: {
    source: "https://www.youtube.com/watch?v=iLd1OoCQNLs",
    match: /emerald.*soundtrack.*\.mp3$/i,
    tracks: [
      [0, "Intro Video"],
      [38, "The Pokemon"],
      [55, "Title Screen"],
      [157, "Game Introduction"],
      [266, "TV Show"],
      [294, "Littleroot Town"],
      [413, "May's Theme"],
      [489, "Help"],
      [514, "Wild Battle"],
      [618, "Battle Won"],
      [657, "Battle Won w/ Intro"],
      [698, "Route 101"],
      [777, "Birch's Lab"],
      [846, "Oldale Town"],
      [934, "Poke Center"],
      [1022, "Boy Encounter"],
      [1063, "Girl Encounter"],
      [1098, "Trainer Battle"],
      [1277, "Trainer Defeated"],
      [1319, "Petalburg City"],
      [1393, "Show me around"],
      [1454, "Route 104"],
      [1544, "Caves and Forests"],
      [1637, "Team Aqua Encounter"],
      [1707, "Team A/M Battle"],
      [1908, "Team A/M Defeated"],
      [1937, "Rustboro City"],
      [2070, "Trainer School"],
      [2156, "Gym"],
      [2235, "Gym Leader Battle"],
      [2386, "Gym Leader Defeated"],
      [2487, "Sailing"],
      [2554, "Dewford Town"],
      [2698, "Tuber Encounter"],
      [2739, "Slateport City"],
      [2914, "Slateport Museum"],
      [3069, "Battle Tent"],
      [3160, "Route 110"],
      [3245, "Trick House"],
      [3343, "Bicycle"],
      [3453, "Casino"],
      [3605, "Reel Time"],
      [3640, "Verdanturf Town"],
      [3744, "Route 113"],
      [3891, "Kid Encounter"],
      [3920, "Fallarbor Town"],
      [4039, "Meteor Falls"],
      [4137, "Hiker Encounter"],
      [4180, "Cablecar"],
      [4195, "Chimney Mountain"],
      [4390, "Desert"],
      [4484, "Surfing"],
      [4637, "Route 119"],
      [4778, "Fortree City"],
      [4854, "Route 120"],
      [4980, "Safari Zone"],
      [5032, "Sailor Encounter"],
      [5079, "Lilycove City"],
      [5202, "Lilycove Museum"],
      [5391, "Brendan's Theme"],
      [5466, "Rival Battle"],
      [5595, "Evolution"],
      [5655, "Contest Lobby"],
      [5730, "Pokemon Contest"],
      [5824, "Contest Results"],
      [5866, "Contest Won"],
      [5897, "Shop"],
      [5992, "Mt. Pyre"],
      [6111, "Electric Encounter"],
      [6150, "Psychic Encounter"],
      [6200, "Mt. Pyre Peak"],
      [6355, "Team A/M Hideout"],
      [6448, "Legend Awakes"],
      [6462, "Team Magma Encounter"],
      [6516, "Team Leader Battle"],
      [6662, "The Drought"],
      [6772, "The Flood"],
      [6855, "Dive"],
      [7015, "Sootopolis City"],
      [7135, "Rayquaza Theme"],
      [7164, "Legendary Battle"],
      [7263, "Swimmer Encounter"],
      [7298, "Evergrande City"],
      [7437, "Sealed Chamber"],
      [7521, "Regi Battle"],
      [7622, "Shipwreck"],
      [7711, "Victory Road"],
      [7821, "Ace Encounter"],
      [7891, "Elite 4 Encounter"],
      [7946, "Elite 4 Battle"],
      [8070, "Champ Encounter"],
      [8139, "Champ Battle"],
      [8271, "Champ Defeated"],
      [8344, "Hall of Fame"],
      [8424, "You're the Champ"],
      [8506, "Ending Credits"],
      [8681, "The End"],
      [8896, "Battle Frontier"],
      [8990, "Battle Tower"],
      [9101, "Battle Dome Lobby"],
      [9146, "Dome Tournament"],
      [9244, "Battle Factory"],
      [9382, "Battle Tube"],
      [9500, "Battle Arena"],
      [9592, "Battle Palace"],
      [9737, "Battle Pyramid"],
      [9892, "Top of the Pyramid"],
      [9925, "Frontier Battle"],
      [10120, "Littleroot Town Test"],
    ],

    towns: { littleroot: 6, oldale: 14, petalburg: 20, rustboro: 27, dewford: 33, slateport: 35, mauville: 40,
      verdanturf: 43, fallarbor: 46, lavaridge: 50, fortree: 54, pacifidlog: 52 },
    moments: { wild: 9, center: 15, evolution: 62, drought: 76, rain: 77, rayquaza: 80, champion: 94 },
  },
};

// Every species an edition shows, for the art build.
export function speciesOf(ed) {
  const set = new Set([...(ed.pokedex ?? []), ...ed.party, ...ed.wild, ...ed.extraMons]);
  for (const line of Object.values(ed.partners)) for (const x of line) if (typeof x === "string") set.add(x);
  return [...set];
}
