// Pure visual preferences shared by runtime rendering and Node regression tests.
// Colorway keys stay green/red/blue because the baked trainer sprites use those names.

export const COLORWAYS = Object.freeze({
  green: Object.freeze({
    key: "green",
    label: "Emerald",
    bright: "#38b870",
    chrome: "#186840",
    dim: "#1b5839",
  }),
  red: Object.freeze({
    key: "red",
    label: "Ruby",
    bright: "#e84838",
    chrome: "#883028",
    dim: "#682820",
  }),
  blue: Object.freeze({
    key: "blue",
    label: "Sapphire",
    bright: "#3888f8",
    chrome: "#184878",
    dim: "#183860",
  }),
});

export const COLORWAY_KEYS = Object.freeze(["green", "red", "blue"]);

export function colorway(value) {
  return COLORWAYS[COLORWAY_KEYS.includes(value) ? value : "green"];
}

export const COMPACT_COLOR_PICKER_MIN_UI_SIZE = 15;
export const needsCompactColorPicker = (size) => Number(size) >= COMPACT_COLOR_PICKER_MIN_UI_SIZE;

export const FONT_DEFAULTS = Object.freeze({
  region: Object.freeze({ family: "Silkscreen", size: 15 }),
  pixel: Object.freeze({ family: "Silkscreen", size: 13 }),
  ui: Object.freeze({ family: "JetBrains Mono", size: 10 }),
});

// Existing component sizes were authored against these bases. Keep them stable when defaults change.
export const FONT_DESIGN_SIZES = Object.freeze({ pixel: 16, ui: 12 });

export function scaleFontSize(size, preference, designSize, minimum = 8) {
  return Math.max(minimum, Math.round((size * preference) / designSize));
}
