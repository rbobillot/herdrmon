// Pure navigation metadata shared by the settings and keys views.
// Keep this module free of Herdr imports so release tests can verify the UI inventory.

export const OPTION_SECTIONS = [
  { id: "look", label: "LOOK", species: "kecleon", description: "Trainer, color, sprites, fonts, and frame" },
  { id: "work", label: "WORK", species: "machop", description: "Panes, sorting, top bar, motion, and network" },
  { id: "sound", label: "SOUND", species: "whismur", description: "Music and game sound effects" },
  { id: "tools", label: "TOOLS", species: "porygon", description: "Trainer Card, Rayquaza, demos, and tools" },
];

const command = (label, target) => ({ label, target, kind: "command" });
const toggle = (label, target) => ({ label, target, kind: "toggle" });

export const KEY_GROUPS = [
  {
    id: "navigation",
    label: "NAVIGATION & FOCUS",
    entries: [
      command("Town map (Fly)", "fly"),
      command("Sanctuary or PC Boxes (all agents)", "sanctuary"),
      command("Tabs list", "tabs"),
      command("Next waiting agent", "blocked"),
      command("Quick reply popup", "reply"),
    ],
  },
  {
    id: "world",
    label: "WORLD & LAYOUT",
    entries: [
      command("Overworld-only (hide / split panes)", "overworld"),
      command("Cycle panes (Split / Hidden / Max)", "panes"),
      command("Files panel (BAG)", "files"),
      command("Changes panel (POKéNAV)", "changes"),
      command("Files / Changes fullscreen", "panel_full"),
      toggle("Show / hide the overworld", "world"),
      toggle("Show / hide the left column", "party"),
      command("Cycle space sort", "sort"),
      command("Next window frame", "frame"),
      command("Rayquaza's flyover", "rayquaza"),
    ],
  },
  {
    id: "music",
    label: "MUSIC & SOUND",
    entries: [
      command("Play / pause", "play"),
      command("Next track", "next"),
      command("Previous track", "prev"),
      command("Track list", "tracks"),
      command("Play the town's theme", "theme"),
      command("Volume up", "volume_up"),
      command("Volume down", "volume_down"),
      command("Mute / unmute", "mute"),
      command("Sound effects on / off", "sfx"),
    ],
  },
  {
    id: "settings",
    label: "SETTINGS & TOOLS",
    entries: [
      command("Herdrmon settings", "options"),
      command("Agent sprites", "sprites"),
      command("Fonts & sizes", "fonts"),
      command("Switch trainer (Brendan / May)", "trainer"),
      command("Cycle game color", "trainer_color"),
      command("Animations on / off", "animations"),
      command("PRs & git fetch on / off", "net"),
      command("Play ROM (Emulator)", "emulator"),
      command("This list", "keys"),
    ],
  },
];

export const EMULATOR_KEY_GROUPS = [
  { id: "movement", label: "MOVEMENT", indexes: [0] },
  { id: "actions", label: "BUTTONS", indexes: [1, 2, 3, 4, 5] },
  { id: "system", label: "SAVE, SPEED & CAPTURE", indexes: [6, 7, 8, 9, 10] },
];
