// Pure per-space utility-panel state. Kept free of Herdr imports for release tests.

export const PANEL_IDS = Object.freeze({
  files: "utility-files",
  changes: "utility-changes",
  git: "utility-git",
});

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
