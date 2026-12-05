// Pure model for the PC Boxes, the second region-wide view beside the Sanctuary: which view is
// chosen, how agents fill 6 × 5 Boxes, their wallpapers and markings, and cursor movement.

export const GLOBAL_VIEW_KEY = "herdrmon.globalView";
export const GLOBAL_VIEWS = Object.freeze([
  { key: "sanctuary", label: "Sanctuary", tip: "Route 117 Sanctuary: every agent on one meadow" },
  { key: "pc", label: "PC", tip: "PC Boxes: every agent in 6 × 5 Boxes, like Lanette's PC" },
]);
export const normalizeGlobalView = (value) => GLOBAL_VIEWS.some(({ key }) => key === value) ? value : "sanctuary";

export const BOX_COLS = 6;
export const BOX_ROWS = 5;
export const BOX_SLOTS = BOX_COLS * BOX_ROWS;

// Emerald's default wallpaper for Box 1, 2, … (it repeats after the sixteenth).
export const DEFAULT_WALLPAPERS = Object.freeze(["forest", "city", "desert", "savanna", "crag", "volcano", "snow",
  "cave", "beach", "seafloor", "river", "sky", "polkadot", "pokecenter", "machine", "plain"]);
// A town's Box wears the wallpaper closest to its terrain.
export const TOWN_WALLPAPERS = Object.freeze({
  littleroot: "forest", oldale: "savanna", petalburg: "plain", rustboro: "city", dewford: "beach",
  slateport: "polkadot", mauville: "machine", verdanturf: "river", fallarbor: "crag", lavaridge: "volcano",
  fortree: "sky", pacifidlog: "seafloor",
});

const needsYou = (person) => person?.status === "blocked" || person?.status === "error";

/**
 * Fill Boxes from the Sanctuary's groups: one Box per group (more when a group passes 30).
 * Ungrouped Boxes are BOX 1, BOX 2… on the default wallpapers; a space or town Box takes the
 * wallpaper of its first agent's town.
 */
export function pcBoxes(groups, grouping = "none") {
  const boxes = [];
  for (const group of groups ?? []) {
    const people = group.people ?? [];
    const chunks = Math.max(1, Math.ceil(people.length / BOX_SLOTS));
    for (let part = 0; part < chunks; part++) {
      const members = people.slice(part * BOX_SLOTS, (part + 1) * BOX_SLOTS);
      const index = boxes.length;
      const name = grouping === "none" ? `BOX ${index + 1}` : `${group.label}${part ? ` ${part + 1}` : ""}`;
      const town = grouping === "none" ? null : people[0]?.townKey;
      boxes.push({
        key: `${group.key}:${part}`,
        name: String(name).toUpperCase(),
        wallpaper: TOWN_WALLPAPERS[town] ?? DEFAULT_WALLPAPERS[index % DEFAULT_WALLPAPERS.length],
        slots: Array.from({ length: BOX_SLOTS }, (_, slot) => members[slot] ?? null),
        count: members.length,
        needs: members.filter(needsYou).length,
      });
    }
  }
  return boxes.length ? boxes : [{ key: "empty", name: "BOX 1", wallpaper: DEFAULT_WALLPAPERS[0],
    slots: Array(BOX_SLOTS).fill(null), count: 0, needs: 0 }];
}

/** Gen 3 markings, read as status: ● working, ▲ needs you, ■ done, ♥ shiny. */
export function pcMarks(person) {
  return [
    { glyph: "●", on: person?.status === "working", tip: "Working" },
    { glyph: "▲", on: needsYou(person), tip: "Needs you" },
    { glyph: "■", on: person?.status === "done", tip: "Done" },
    { glyph: "♥", on: !!person?.shiny, tip: "Shiny" },
  ];
}

/**
 * Move the hand. Left of the first column and right of the last scroll to the previous or next
 * Box (like the game's Box title arrows); up and down stop at the edges.
 */
export function pcMove(slot, direction, boxCount = 1) {
  const col = slot % BOX_COLS, row = Math.floor(slot / BOX_COLS);
  if (direction === "up") return { slot: Math.max(0, row - 1) * BOX_COLS + col, box: 0 };
  if (direction === "down") return { slot: Math.min(BOX_ROWS - 1, row + 1) * BOX_COLS + col, box: 0 };
  if (direction === "left") {
    if (col > 0) return { slot: slot - 1, box: 0 };
    return boxCount > 1 ? { slot: row * BOX_COLS + BOX_COLS - 1, box: -1 } : { slot, box: 0 };
  }
  if (direction === "right") {
    if (col < BOX_COLS - 1) return { slot: slot + 1, box: 0 };
    return boxCount > 1 ? { slot: row * BOX_COLS, box: 1 } : { slot, box: 0 };
  }
  return { slot, box: 0 };
}

/** The Box and slot holding an agent, or null. */
export function pcFind(boxes, address) {
  for (let box = 0; box < (boxes ?? []).length; box++) {
    const slot = boxes[box].slots.findIndex((person) => person?.address === address);
    if (slot >= 0) return { box, slot };
  }
  return null;
}
