// Pure per-space utility-panel state. Kept free of Herdr imports for release tests.

export const PANEL_IDS = Object.freeze({
  files: "utility-files",
  changes: "utility-changes",
});

export const PANEL_SHORTCUTS_KEY = "herdrmon.panelShortcuts";

// How Files / Changes look: Herdr's own panels, a Gen 3 Bag list beside the usual details, or a
// whole-panel Bag screen. The Bag styles live in Herdrmon's own blocks in the same stack.
export const PANEL_STYLE_KEY = "herdrmon.panelStyle";
export const PANEL_STYLES = Object.freeze([
  Object.freeze({ key: "classic", label: "Classic", tip: "Herdr's own Files and Changes panels" }),
  Object.freeze({ key: "bag-list", label: "Bag list", tip: "A Gen 3 Bag list; diffs, previews and commit keep their usual look" }),
  Object.freeze({ key: "bag", label: "Bag", tip: "The whole panel as an Emerald Bag screen" }),
]);
export const BAG_PANEL_IDS = Object.freeze({
  files: "utility-bag-files",
  changes: "utility-bag-changes",
});

export const DEFAULT_PANEL_STYLE = "bag";
export const readPanelStyle = (raw) => (PANEL_STYLES.some(({ key }) => key === raw) ? raw : DEFAULT_PANEL_STYLE);

export function panelChildId(choice, style) {
  return (readPanelStyle(style) === "classic" ? PANEL_IDS : BAG_PANEL_IDS)[choice] ?? null;
}

export function readPanelShortcuts(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    files: source.files === true,
    changes: source.changes === true,
  };
}

export function setPanelShortcut(raw, choice, visible) {
  const next = readPanelShortcuts(raw);
  if (choice === "files" || choice === "changes") next[choice] = visible === true;
  return next;
}

export function panelShortcutPresentation(raw, { width = 1400, active = null } = {}) {
  const prefs = readPanelShortcuts(raw);
  const mode = width >= 1180 ? "full" : width >= 980 ? "compact" : "hidden";
  return Object.fromEntries(["files", "changes"].map((choice) => [
    choice,
    {
      visible: active === choice || (prefs[choice] && mode !== "hidden"),
      compact: mode !== "full",
    },
  ]));
}

const validChoice = (value) => value === null || Object.prototype.hasOwnProperty.call(PANEL_IDS, value);

export function readPanelState(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw.version === 1 && raw.spaces && typeof raw.spaces === "object" && !Array.isArray(raw.spaces) ? raw.spaces : raw)
    : {};
  const spaces = {};
  for (const [spaceId, choice] of Object.entries(source)) {
    if (spaceId === "version" || spaceId === "spaces" || !spaceId || !validChoice(choice)) continue;
    spaces[spaceId] = choice;
  }
  return { version: 1, spaces };
}

export function panelChoice(state, spaceId) {
  if (!spaceId) return null;
  const choice = readPanelState(state).spaces[spaceId];
  return validChoice(choice) ? (choice ?? null) : null;
}

export function setPanelChoice(state, spaceId, choice, liveIds) {
  const current = readPanelState(state);
  const spaces = { ...current.spaces };
  if (spaceId && validChoice(choice)) spaces[spaceId] = choice;
  if (Array.isArray(liveIds)) {
    const live = new Set(liveIds);
    for (const id of Object.keys(spaces)) if (!live.has(id)) delete spaces[id];
  }
  return { version: 1, spaces };
}

export function togglePanelChoice(state, spaceId, choice, liveIds) {
  const next = panelChoice(state, spaceId) === choice ? null : choice;
  return setPanelChoice(state, spaceId, next, liveIds);
}

export function estimateTabWidth(labelLen, { fontPx = 10, hasDot = false, closable = true } = {}) {
  const charW = Math.ceil(Math.max(8, Number(fontPx) || 10) * 0.68);
  const chrome = 18 + 12 + 5 + (hasDot ? 11 : 0) + (closable ? 19 : 0);
  return chrome + Math.max(1, labelLen) * charW;
}

export function planBarTabs({ tabs = [], availW = 520, fontPx = 10, titles = null, dots = null } = {}) {
  if (!tabs.length) {
    return { dropdown: false, visible: [], clipLen: 20, compactMore: false };
  }
  const safeFont = Math.max(8, Number(fontPx) || 10);
  const charW = Math.ceil(safeFont * 0.68);
  const plusW = 36;
  const gap = 6;
  const budget = Math.max(0, Number(availW || 0) - plusW - 10);
  const closable = tabs.length > 1;
  const titleLenOf = (t, i) => {
    const raw = titles?.[i];
    return typeof raw === "string" ? raw.length : String(t?.name ?? "").length || 6;
  };
  const hasDotOf = (t, i) => Boolean(dots?.[i]);

  if (tabs.length === 1) {
    const fixed = 18 + 12 + 5 + (hasDotOf(tabs[0], 0) ? 11 : 0);
    const clipLen = Math.max(4, Math.min(20, Math.floor(Math.max(0, budget - fixed) / charW)));
    return { dropdown: false, visible: tabs, clipLen, compactMore: false };
  }

  const totalWidthFor = (clipLen) => {
    let sum = gap * (tabs.length - 1);
    for (let i = 0; i < tabs.length; i++) {
      const len = Math.min(clipLen, titleLenOf(tabs[i], i));
      sum += estimateTabWidth(len, { fontPx: safeFont, hasDot: hasDotOf(tabs[i], i), closable });
    }
    return sum;
  };

  for (const clipLen of [20, 14]) {
    if (totalWidthFor(clipLen) <= budget) {
      return { dropdown: false, visible: tabs, clipLen, compactMore: false };
    }
  }

  // Dropdown mode: show only the active tab, the dropdown button, and the '+' button.
  const activeIdx = Math.max(0, tabs.findIndex((t) => t.active));
  const activeTab = tabs[activeIdx];
  const moreFullW = 38 + `Tabs (${tabs.length})`.length * charW;
  const moreCompactW = 34 + String(tabs.length).length * charW;
  const compactMore = (budget - moreFullW - gap) < 92;
  const moreW = compactMore ? moreCompactW : moreFullW;
  const activeBudget = Math.max(0, budget - moreW - gap);
  const activeFixed = 18 + 12 + 5 + (hasDotOf(activeTab, activeIdx) ? 11 : 0) + 19;

  if (activeBudget < activeFixed + 3 * charW) {
    return { dropdown: true, visible: [], clipLen: 4, compactMore: true };
  }
  const clipLen = Math.max(4, Math.min(22, Math.floor((activeBudget - activeFixed) / charW)));
  return { dropdown: true, visible: [activeTab], clipLen, compactMore };
}

/** Resolve a tab drag-and-drop onto another tab into a `tab.move` target, edge, and gap slot. */
export function resolveTabDrop(tabs, fromId, overId) {
  if (!Array.isArray(tabs) || !fromId || !overId || fromId === overId) return null;
  const fromIdx = tabs.findIndex((t) => t?.id === fromId);
  const overIdx = tabs.findIndex((t) => t?.id === overId);
  if (fromIdx < 0 || overIdx < 0 || fromIdx === overIdx) return null;
  const after = fromIdx < overIdx;
  return {
    id: fromId,
    index: overIdx + 1,
    edge: after ? "after" : "before",
    slot: after ? overIdx + 1 : overIdx,
  };
}

/** Resolve a tab drag-and-drop onto a gap slot (0..tabs.length) into a `tab.move` target. */
export function resolveTabSlotDrop(tabs, fromId, slot) {
  if (!Array.isArray(tabs) || !fromId || typeof slot !== "number") return null;
  const fromIdx = tabs.findIndex((t) => t?.id === fromId);
  if (fromIdx < 0 || slot < 0 || slot > tabs.length || slot === fromIdx || slot === fromIdx + 1) {
    return null;
  }
  return {
    id: fromId,
    index: slot > fromIdx + 1 ? slot : slot + 1,
    slot,
  };
}
