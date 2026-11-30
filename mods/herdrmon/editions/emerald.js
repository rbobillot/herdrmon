// Pokémon Emerald: Hoenn. Everything an edition decides, as plain data: the build script reads it
// to know which art to bake, the mod reads it to cast the scene. Another edition (Crystal, Red…)
// is another file with the same shape.

export default {
  key: "emerald",
  title: "EMERALD",
  region: "HOENN",
  money: "₽",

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

  // An agent is a trainer with a partner Pokémon. The partner comes from the program and evolves
  // as the agent finishes tasks (its level): [species, level it evolves at, next species, …].
  partners: {
    claude: ["torchic", 16, "combusken", 36, "blaziken"],
    codex: ["mudkip", 16, "marshtomp", 36, "swampert"],
    gemini: ["treecko", 16, "grovyle", 36, "sceptile"],
    opencode: ["ralts", 20, "kirlia", 30, "gardevoir"],
    cursor: ["nincada", 20, "ninjask"],
    amp: ["electrike", 26, "manectric"],
    copilot: ["swablu", 35, "altaria"],
    aider: ["zigzagoon", 20, "linoone"],
    goose: ["wingull", 25, "pelipper"],
    kiro: ["beldum", 20, "metang", 45, "metagross"],
    droid: ["baltoy", 36, "claydol"],
    grok: ["absol"],
    pi: ["spinda"],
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
};

// Every species an edition shows, for the art build.
export function speciesOf(ed) {
  const set = new Set([...ed.party, ...ed.wild, ...ed.extraMons]);
  for (const line of Object.values(ed.partners)) for (const x of line) if (typeof x === "string") set.add(x);
  return [...set];
}
