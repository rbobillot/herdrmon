// Herdrmon's kit: the palette, pixel text, sprites and window frames every role draws with.
// Art is baked ×4 (tools/build-art.mjs) and drawn ×2: one game pixel is 2 logical px on screen.

import { div, image, svg } from "gpui-kit";
import { TextView } from "gpui-base";
import { checking, closeOverlay, exec, layout, openOverlay, panes, run, setShared, settings, shared, spaces, window } from "herdr";
import emerald from "./editions/emerald.js";
import emeraldArt from "./art/emerald/manifest.js";
import { FONT_DEFAULTS, FONT_DESIGN_SIZES, colorway, scaleFontSize } from "./appearance.js";
import { hash, pick } from "./shiny.js";
import { ballFxFrame } from "./balls.js";
import { EVO_BURST_END, EVOLVING_KEY, evolutionFrame, evolutionIsStationary, evolutionWake } from "./evolution.js";
import { fieldPresentation } from "./field.js";
import { SURF_PARTNER_SCALE, SURF_RISE, surfPartnerOffset } from "./interactions.js";
import { createOverlayTracker } from "./overlay-toggle.js";
import { sanctuarySpace } from "./spaces.js";
import { walkerCols, walkerFrames } from "./walker-frames.js";

export { hash, pick };

const overlayTracker = createOverlayTracker({ openOverlay, closeOverlay });
export const registerOverlay = (role, id) => overlayTracker.register(role, id);
export const unregisterOverlay = (role, id) => overlayTracker.unregister(role, id);
export const armOverlayToggle = (role) => overlayTracker.arm(role);
export const toggleOverlay = (role, buildSpec) => overlayTracker.toggle(role, buildSpec);
export const isOverlayOpen = (role) => overlayTracker.isOpen(role);

export const chevron = (collapsed = false, { size = 14, color = "#c8dcf0" } = {}) =>
  svg(collapsed ? "mods/herdrmon/icons/chevron-right.svg" : "mods/herdrmon/icons/chevron-down.svg")
    .size(size).flex_none().text_color(color);

export const animPref = () => shared("herdrmon.animations") !== false;
export function setAnimPref(enabled) {
  if (checking()) return;
  if (!enabled && shared(EVOLVING_KEY)) setShared(EVOLVING_KEY, null);
  return setShared("herdrmon.animations", enabled);
}

function findShown(node, id, parentHidden = false) {
  if (!node || typeof node !== "object") return null;
  const hidden = parentHidden || !!node.hidden;
  if (node.id === id) return !hidden;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const r = findShown(c, id, hidden);
      if (r !== null) return r;
    }
  }
  return null;
}

export function findLayoutNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const r = findLayoutNode(c, id);
      if (r !== null) return r;
    }
  }
  return null;
}

export function sanctuaryTabShown() {
  if (!blockShown("middle")) return false;
  const own = sanctuarySpace(spaces());
  const tab = own?.active && own.tabs?.find((item) => item.active);
  if (!tab) return false;
  const activePanes = panes().filter((pane) => pane.tab === tab.id);
  const zoomed = activePanes.find((pane) => pane.zoomed);
  return zoomed ? zoomed.mod === "herdrmon" : activePanes.some((pane) => pane.mod === "herdrmon");
}

export function blockShown(id) {
  if (IS_CHECK) return true;
  const shown = findShown(layout(), id);
  // Sanctuary is usually an overlay or a dedicated tab, not a layout node.
  if (id === "sanctuary") return shown === true || isOverlayOpen(id) || sanctuaryTabShown();
  if (id === "world") return shown === true;
  return shown !== false;
}

export function paneMode() {
  if (IS_CHECK) return "split";
  const l = layout();
  const mid = findShown(l, "middle") !== false, wrd = findShown(l, "world") !== false;
  if (!mid && wrd) return "hidden";
  if (mid && !wrd) return "maximized";
  return "split";
}

function saveWorldPx() {
  if (!blockShown("middle") || !blockShown("world")) return;
  const w = findLayoutNode(layout(), "world");
  if (w?.size?.px && Number.isFinite(w.size.px) && w.size.px >= 160) {
    setShared("herdrmon.worldPx", Math.round(w.size.px));
  }
}

// Files / Changes fullscreen, like a magnifier: the overworld steps aside and the panel shares the
// full height half and half with the terminal panes. The snapshot (whether the overworld was
// shown, the panel's width) restores the previous layout exactly.
export const PANEL_FULL_KEY = "herdrmon.panelFull";
export const panelFull = () => !!shared(PANEL_FULL_KEY);

export function setPanelFull(on) {
  const saved = shared(PANEL_FULL_KEY);
  if (on) {
    if (saved || !blockShown("utility-panel")) return;
    const px = Number(findLayoutNode(layout(), "utility-panel")?.size?.px);
    setShared(PANEL_FULL_KEY, { world: blockShown("world"), px: Number.isFinite(px) && px >= 280 ? Math.round(px) : 368 });
    if (blockShown("world")) run("layout.hide", { id: "world" });
    if (!blockShown("arena")) run("layout.show", { id: "arena" });
    run("layout.resize", { id: "utility-panel", weight: 1 });
    run("layout.resize", { id: "arena", weight: 1 });
    return;
  }
  if (!saved) return;
  setShared(PANEL_FULL_KEY, null);
  run("layout.resize", { id: "utility-panel", px: Number(saved.px) >= 280 ? saved.px : 368 });
  if (saved.world && !blockShown("world")) run("layout.show", { id: "world" });
}

export function setPaneMode(mode) {
  setPanelFull(false);
  if (mode === "hidden") {
    saveWorldPx();
    if (!blockShown("world")) run("layout.show", { id: "world" });
    if (blockShown("middle")) run("layout.hide", { id: "middle" });
    run("layout.resize", { id: "world", weight: 1 });
    return;
  }
  if (mode === "maximized") {
    saveWorldPx();
    if (!blockShown("middle")) run("layout.show", { id: "middle" });
    if (blockShown("world")) run("layout.hide", { id: "world" });
    return;
  }
  const saved = Number(shared("herdrmon.worldPx"));
  const px = Number.isFinite(saved) && saved >= 160 ? Math.round(saved) : 340;
  run("layout.resize", { id: "world", px });
  if (!blockShown("middle")) run("layout.show", { id: "middle" });
  if (!blockShown("world")) run("layout.show", { id: "world" });
}

export function cyclePaneMode() {
  const cur = paneMode();
  setPaneMode(cur === "split" ? "hidden" : cur === "hidden" ? "maximized" : "split");
}
export const animOn = (block) => animPref() && window()?.visible !== false && (!block || blockShown(block));
export const shouldHop = (p, anim = true) => (!anim || !p || p.evolving ? false : p.status === "working" ? "fast" : p.status === "blocked" && p.focused);

export function clearEvolutionWake(view) {
  view.evoWake?.timer?.cancel?.();
  view.evoWake = null;
}

// Keep one absolute deadline per surface. An unrelated redraw may change the remaining delay,
// but must not move that deadline or duplicate its callback.
export function syncEvolutionWake(view, cx, people, now, { visible, coarse = false, demo = view.demo }) {
  const enabled = () => !demo && !checking() && animOn() && visible();
  const next = enabled() ? evolutionWake(people, now, coarse) : null;
  const pending = view.evoWake;
  if (next && pending?.wakeToken === next.wakeToken && (pending.deadline === next.deadline
    || (!coarse && pending.deadline > now && pending.deadline < next.deadline))) return;
  clearEvolutionWake(view);
  if (!next) return;
  view.evoWake = next;
  next.timer = cx.timer.after(next.nextDelay, (c) => {
    if (view.evoWake !== next) return;
    view.evoWake = null;
    if (enabled()) c.notify();
  });
}

export const EDITIONS = { emerald: { ed: emerald, art: emeraldArt } };
export const D = 2; // logical px per game pixel
export const DEFAULT_REGION_FONT = FONT_DEFAULTS.region.family;
export const DEFAULT_REGION_SIZE = FONT_DEFAULTS.region.size;
export const DEFAULT_PIXEL_FONT = FONT_DEFAULTS.pixel.family;
export const DEFAULT_PIXEL_SIZE = FONT_DEFAULTS.pixel.size;
export const DEFAULT_UI_FONT = FONT_DEFAULTS.ui.family;
export const DEFAULT_UI_SIZE = FONT_DEFAULTS.ui.size;
export const DEFAULT_TERM_FONT = "JetBrains Mono";
export const DEFAULT_TERM_SIZE = 14;
export const FONT = DEFAULT_PIXEL_FONT;
export const UI = DEFAULT_UI_FONT;

const IS_CHECK = checking();
const _prefCache = { at: 0, vals: {} };
export function invalidateFontPrefs() { _prefCache.at = 0; _prefCache.vals = {}; }
function cachedShared(key) {
  const now = Date.now();
  if (now - _prefCache.at > 200) { _prefCache.at = now; _prefCache.vals = {}; }
  if (!(key in _prefCache.vals)) _prefCache.vals[key] = shared(key);
  return _prefCache.vals[key];
}
const fontPref = (key, fallback) => {
  if (IS_CHECK) return fallback;
  const v = cachedShared(key);
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
};
const sizePref = (key, fallback, min, max) => {
  if (IS_CHECK) return fallback;
  const v = Number(cachedShared(key));
  return Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback;
};
export const regionFont = () => (IS_CHECK ? DEFAULT_REGION_FONT : fontPref("herdrmon.fontRegion", DEFAULT_REGION_FONT));
export const regionSize = () => (IS_CHECK ? DEFAULT_REGION_SIZE : sizePref("herdrmon.fontRegionSize", DEFAULT_REGION_SIZE, 8, 28));
export const pixelFont = () => (IS_CHECK ? DEFAULT_PIXEL_FONT : fontPref("herdrmon.fontPixel", DEFAULT_PIXEL_FONT));
export const pixelSize = () => (IS_CHECK ? DEFAULT_PIXEL_SIZE : sizePref("herdrmon.fontPixelSize", DEFAULT_PIXEL_SIZE, 10, 24));
export const uiFont = () => (IS_CHECK ? DEFAULT_UI_FONT : fontPref("herdrmon.fontUi", DEFAULT_UI_FONT));
export const uiSize = () => (IS_CHECK ? DEFAULT_UI_SIZE : sizePref("herdrmon.fontUiSize", DEFAULT_UI_SIZE, 9, 20));
export const pxSz = (n) => (IS_CHECK ? n : scaleFontSize(n, pixelSize(), FONT_DESIGN_SIZES.pixel));
export const uiSz = (n) => (IS_CHECK ? n : scaleFontSize(n, uiSize(), FONT_DESIGN_SIZES.ui));

export function edition(key) {
  const e = EDITIONS[key] ?? EDITIONS.emerald;
  return { ...e.ed, art: e.art, dir: `mods/herdrmon/art/${e.ed.key}` };
}

const activeColorway = () => colorway(IS_CHECK ? "green" : shared("herdrmon.trainerColor"));

// The game's interface colours: white text windows with dark grey text and a light shadow,
// the blue party screen, the selected game colorway, HP colours and status condition tags.
export const P = {
  paper: "#f8f8f8", ink: "#484848", shade: "#d0d0c8", line: "#303030",
  sea: "#286098", seaHi: "#3878b8", seaLo: "#183c68", slot: "#2a5890", slotLo: "#163460",
  pick: "#f87050", pickLo: "#a83820", cream: "#f8f8d8", creamLo: "#b8b088",
  hp: "#58d080", hpHi: "#70f8a8", hpMid: "#f8d038", hpLow: "#f85838", hpBack: "#506858",
  get version() { return activeColorway().bright; },
  get versionLo() { return activeColorway().chrome; },
  get versionDim() { return activeColorway().dim; },
  night: "#0e1e1a", gold: "#f8d038",
  working: "#58d080", blocked: "#f85838", done: "#f8d038", idle: "#9098b0",
};

// Status conditions, as the party screen shows them. Waiting on you: paralysed, it can't move.
// Idle: asleep. Done: it grew a level.
export const COND = {
  blocked: { tag: "PAR", bg: "#c8a818", fg: "#f8f8f8" },
  idle: { tag: "SLP", bg: "#8890a8", fg: "#f8f8f8" },
  done: { tag: "LV↑", bg: "#3890f8", fg: "#f8f8f8" },
};

/** Text with the games' drop shadow, one game pixel down and right. */
export function txt(s, { size = 16, color = P.ink, shadow = P.shade, font, scale = true } = {}) {
  const t = String(s ?? "");
  const sz = IS_CHECK || !scale ? size : pxSz(size);
  return div().relative().flex_none().font_family(font ?? (IS_CHECK ? DEFAULT_PIXEL_FONT : pixelFont())).text_size(sz).text_color(color).whitespace_nowrap()
    .when(!!shadow, (e) => e.child(div().absolute().left(D).top(D).text_color(shadow).child(t)))
    .child(div().relative().child(t));
}

/** Text a person can select and copy (Ctrl/Cmd+C): plain words, shown in the UI font unless
 *  `font` is given. Never put it inside an element with on_click: selecting would fight the click.
 *  `id` must be unique in the window. */
export function copyText(id, s, { size = 11, color = P.paper, font, wrap = true } = {}) {
  const lines = String(s ?? "").split("\n").map((line) => line.replace(/[\\`*_{}[\]<>()#+\-.!|~]/g, "\\$&"));
  const box = div().min_w(0).font_family(font ?? uiFont()).text_size(uiSz(size)).text_color(color);
  if (IS_CHECK || !TextView) return box.when(wrap, (e) => e.whitespace_normal()).child(String(s ?? ""));
  return box.child(TextView.markdown(id, lines.join("  \n")).selectable(true).raw_html(false));
}

export const upper = (s) => String(s ?? "").toUpperCase();
export const clip = (s, n) => { const t = String(s ?? ""); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Open an external URL in the default browser on macOS, Linux, or Windows. */
export function openUrl(url) {
  if (!url) return;
  const plat = window()?.platform;
  if (plat === "windows") return exec("cmd", ["/c", "start", "", url]).catch(() => null);
  if (plat === "linux") return exec("xdg-open", [url]).catch(() => null);
  return exec("open", [url]).catch(() => exec("xdg-open", [url]).catch(() => null));
}

// ---- sprites ------------------------------------------------------------------------------------

// Two layers swapped by opacity loops that clamp: each shows for half the period, no timer.
const on = (el, period) => el.loop("opacity", { from: -6, to: 7, period, easing: "linear" });
const off = (el, period) => el.loop("opacity", { from: 7, to: -6, period, easing: "linear" });

/** Frame `i` of a sheet laid out in a row, as a box of the frame's size. */
export function cell(X, file, fw, fh, count, i, id, scale = D) {
  const w = fw * scale, h = fh * scale;
  return div().id(id).relative().w(w).h(h).flex_none().overflow_hidden()
    .child(image(`${X.dir}/${file}`).absolute().left(-i * w).top(0).w(count * w).h(h));
}

/** Frames a and b of a sheet, alternating every period / 2 ms (b = null: still on a). */
export function flick(X, file, fw, fh, count, a, b, period, id, scale = D) {
  const one = cell(X, file, fw, fh, count, a, `${id}-a`, scale);
  if (b == null) return one;
  return div().relative().w(fw * scale).h(fh * scale).flex_none()
    .child(off(cell(X, file, fw, fh, count, a, `${id}-a`, scale).absolute().left(0).top(0), period))
    .child(on(cell(X, file, fw, fh, count, b, `${id}-b`, scale).absolute().left(0).top(0), period));
}

/** An overworld sprite facing `face`, walking in place when `walk`. */
export function walker(X, key, face = "down", walk = false, id = key, scale = D, opts = {}) {
  const w = X.art.walkers[key] ?? X.art.walkers.boy_1;
  const period = typeof opts?.period === "number" ? opts.period : 520;
  const draw = (spr, sid) => {
    const [stand, a, b] = walkerFrames(spr, face);
    return flick(X, spr.file, spr.fw, spr.fh, walkerCols(spr), walk ? a : stand, walk ? b : null, period, sid, scale);
  };
  const base = draw(w, id);
  const shoe = opts?.shoeKey ? X.art.walkers[opts.shoeKey] : null;
  if (!shoe) return base;
  return div().relative().w(w.fw * scale).h(w.fh * scale).flex_none()
    .child(base.absolute().left(0).top(0))
    .child(draw(shoe, `${id}-sh`).absolute().left(0).top(0));
}
export const walkerSize = (X, key) => { const w = X.art.walkers[key] ?? X.art.walkers.boy_1; return { w: w.fw * D, h: w.fh * D }; };

/** A Pokémon's party icon (32×32, two frames, left+right columns when baked), hopping when `hop` (faster when `hop === "fast"`). */
export function icon(X, species, hop = false, id = species, scale = D, shiny = false, face = "left") {
  const m = X.art.mons[species] ?? X.art.mons.kecleon;
  const file = shiny && m.iconShiny ? m.iconShiny : m.icon;
  const cols = m.iconCols ?? 1;
  const col = face === "right" && cols > 1 ? 1 : 0;
  // Icons are 32×64 (two frames stacked) or 64×64 (left + right columns).
  const w = 32 * scale, frame = (i, sid) => div().id(sid).relative().w(w).h(w).flex_none().overflow_hidden()
    .child(image(`${X.dir}/${file}`).absolute().left(-col * w).top(-i * w).w(cols * w).h(2 * w));
  if (!hop) return frame(0, `${id}-a`);
  const period = hop === "fast" ? 260 : 540;
  return div().relative().w(w).h(w).flex_none()
    .child(off(frame(0, `${id}-a`).absolute().left(0).top(0), period))
    .child(on(frame(1, `${id}-b`).absolute().left(0).top(0), period));
}

/** A Pokémon's battle sprite, `size` logical px square. */
export const front = (X, species, size = 64 * D, shiny = false) => {
  const m = X.art.mons[species] ?? X.art.mons.kecleon;
  const file = shiny && m.frontShiny ? m.frontShiny : m.front;
  return image(`${X.dir}/${file}`).w(size).h(size).flex_none();
};

/** A custom uploaded sprite image, fitted inside `size` logical px square, bobbing when `hop`. */
export function customSprite(file, size = 32 * D, hop = false, id = "custom") {
  const img = image(file).w(size).h(size).flex_none();
  if (!hop) return div().id(id).w(size).h(size).flex_none().flex().items_center().justify_center().child(img);
  const period = hop === "fast" ? 260 : 540;
  return div().id(id).relative().w(size).h(size).flex_none()
    .child(div().absolute().left(0).top(0).w(size).h(size).flex().items_center().justify_center().child(img)
      .loop("top", { from: 0, to: -Math.max(2, Math.round(size / 10)), period }));
}

/** A partner's icon: either a custom uploaded sprite or its Pokémon party icon. */
export function partnerIcon(X, who, hop = false, id = "partner", scale = D, face = "left") {
  if (who?.customFile) return customSprite(who.customFile, 32 * scale, hop, id);
  if (who?.evoDisplay?.phase === "flash") {
    const w = 32 * scale;
    const white = silhouette(X, { species: who.evoDisplay.to }, face, w, w, `${id}-evo-white`);
    if (white) return white;
  }
  return icon(X, who?.visualSpecies ?? who?.species ?? who, !who?.evolving && hop, id, scale, !!who?.shiny, face);
}

export function silhouette(X, who, face, w, h, id) {
  const mon = X.art.mons[who?.species ?? who] ?? X.art.mons.kecleon;
  if (who?.customFile || !mon?.iconWhite) return null;
  const col = face === "right" ? 1 : 0;
  return div().id(id).relative().w(w).h(h).flex_none().overflow_hidden()
    .child(image(`${X.dir}/${mon.iconWhite}`).absolute().left(-col * w).top(0).w(2 * w).h(h));
}

export function renderEvolution(X, who, hop, id, scale = D, face = "left") {
  const display = who.evoDisplay;
  if (!evolutionIsStationary(display)) return partnerIcon(X, who, hop, id, scale, face);
  const f = evolutionFrame(display.elapsed), w = 32 * scale;
  const species = display[f.sprite];
  const mon = icon(X, species, false, `${id}-evo-color`, scale, !!who.shiny, face);
  const white = f.white ? silhouette(X, { species }, face, w, w, `${id}-evo-white`) : null;
  const light = (dx, dy, size, opacity, index) => {
    const n = Math.round(size * scale);
    return div().id(`${id}-evo-light-${index}`).absolute()
      .left(Math.round(w / 2 + dx * scale - n / 2)).top(Math.round(w * 0.62 + dy * scale - n / 2))
      .w(n).h(n).rounded(Math.max(1, Math.floor(n / 2))).bg("#ffffec").opacity(opacity);
  };
  const sparkle = display.phase === "reveal" && display.elapsed < EVO_BURST_END && who.shiny
    ? shinySparkle(X, `${id}-evo-shiny`, true, scale) : null;
  return div().id(`${id}-evolution`).relative().w(w).h(w).flex_none()
    .child(mon.absolute().left(0).top(0))
    .when(!!white, (e) => e.child(white.absolute().left(0).top(0).opacity(f.white)))
    .when(f.flash > 0, (e) => e.child(light(0, 0, 15 + f.flash * 16, f.flash * (white ? 0.55 : 0.75), "flash")))
    .children(f.particles.map(({ dx, dy, size, opacity }, i) => light(dx, dy, size, opacity, i)))
    .when(!!sparkle, (e) => e.child(div().absolute().left(0).top(0).child(sparkle)));
}

const femaleTrainers = new Set(["may", "lass", "beauty", "picnicker", "hex_maniac", "nurse", "roxanne", "flannery", "winona"]);
const femaleTrainer = (key = "") => femaleTrainers.has(key) || /_f$|^girl_/.test(key);
export const swimmerKey = (X, key) => {
  const swimmer = femaleTrainer(key) ? "swimmer_f" : "swimmer_m";
  return X.art.walkers[swimmer] ? swimmer : key;
};

/** Place the rider, original navy blob and front passenger in a single bobbing layer. */
export function surfStack(X, who, face, { id, anim = false, evolving = false, scale = D, look = {}, player = false } = {}) {
  const gender = player ? look?.gender : femaleTrainer(who?.trainer) ? "may" : "brendan";
  const colors = ["red", "green", "blue"].filter((color) => color !== look?.color);
  const color = player ? look?.color : pick(colors, `${who?.address}:surf`);
  const key = `${gender}_surf_${color}`, blob = X.art.effects.surf_blob;
  const partner = evolving ? renderEvolution : partnerIcon;
  if (!blob || !X.art.walkers[key]) {
    return who ? partner(X, who, false, `${id}-partner`, scale, face) : walker(X, look?.walkKey, face, false, `${id}-rider`, scale);
  }
  const w = 32 * scale, rise = SURF_RISE * scale, size = w * SURF_PARTNER_SCALE;
  const offset = surfPartnerOffset(face, scale);
  let layer = div().absolute().left(0).top(0).w(w).h(w + rise)
    .child(cell(X, blob.file, blob.fw, blob.fh, walkerCols(blob), blob.faces[face]?.[0] ?? 0, `${id}-blob`, scale)
      .absolute().left(0).top(rise))
    .child(walker(X, key, face, false, `${id}-rider`, scale).absolute().left(0).top(0))
    .when(!!who, (e) => e.child(partner(X, who, false, `${id}-partner`, scale * SURF_PARTNER_SCALE, face)
      .absolute().left(w / 2 + offset.x - size / 2).top(w / 2 + offset.y - size / 2)));
  if (anim && !evolving) layer = layer.loop("top", { from: 0, to: -2 * scale, period: 840, easing: "ease-in-out" });
  return div().relative().w(w).h(w + rise).child(layer);
}

export function waterRipple(X, id, anim, scale = D, frame = null, key = "ripple") {
  const sheet = X.art.effects[key];
  if (!sheet) return div();
  if (frame != null) return cell(X, sheet.file, sheet.fw, sheet.fh, sheet.frames, frame, id, scale);
  return flick(X, sheet.file, sheet.fw, sheet.fh, sheet.frames, anim ? 0 : 2, anim ? 2 : null, 640, id, scale);
}

export function fieldPartner(X, who, spot, face, { id, anim = false, evolving = false, hop = false, look, scale = D } = {}) {
  const presentation = fieldPresentation(who, spot);
  if (presentation === "surf") return surfStack(X, who, face, { id, anim, evolving, look, scale });
  const partner = (evolving ? renderEvolution : partnerIcon)(X, who, hop, id, scale, face);
  if (presentation === "land") return partner;
  return div().relative().w(32 * scale).h(32 * scale)
    .child(partner.absolute().left(0).top(0))
    .child(waterRipple(X, `${id}-ripple`, anim && !evolving, scale).absolute().left(8 * scale).bottom(-3 * scale));
}

/** A non-interactive send-out or recall layer. All sprites share one foot anchor. */
export function renderBallFx(X, fx, now, prefix) {
  const { actor: { id: actorId, who: actor }, spot, ball, at, kind } = fx;
  const who = spot.roleSpecies ? { species: spot.roleSpecies }
    : actor.evoDisplay ? { ...actor, evoDisplay: null, visualSpecies: null } : actor;
  const f = ballFxFrame(kind, now - at), id = `${prefix}-ball-${actorId}`;
  const { x, y, face = "left", scale = D, terrain, waterScale = scale, offsetX = 0, offsetY = 0, footOffset = 4 } = spot;
  const cx = x * 16 * D + 8 * D + offsetX, feet = (y + 1) * 16 * D + footOffset + offsetY;
  const u = terrain === "water" ? scale : D;
  const position = (node, x, y, opacity) => node.absolute().left(Math.round(x)).top(Math.round(y)).opacity(opacity);
  const spriteSize = 32 * scale;
  const layers = [];
  if (terrain === "water") {
    layers.push(position(waterRipple(X, `${id}-ripple`, false, waterScale, Math.min(4, Math.floor(Math.max(0, now - at) / 100))),
      (x * 16 + 8) * D - 8 * waterScale, (y + 1) * 16 * D + footOffset - 13 * waterScale, 0.85));
  }
  if (f.white) {
    const size = Math.max(1, Math.round(spriteSize * f.size));
    const white = silhouette(X, who, face, size, size, `${id}-white`);
    const shape = white ?? partnerIcon(X, who, false, `${id}-shape`, size / 32, face);
    layers.push(position(shape, cx - size / 2, feet - size, f.white * (white ? 1 : 0.75)));
  }
  if (f.sprite) {
    layers.push(position(partnerIcon(X, who, false, `${id}-sprite`, scale, face), cx - spriteSize / 2, feet - spriteSize, f.sprite));
  }
  if (f.beam) {
    const h = Math.round(Math.max(4 * u, (spriteSize - 12 * u) * f.size));
    layers.push(position(div().w(6 * u).h(h).bg("#F83018")
      .child(div().absolute().left(2 * u).w(2 * u).h_full().bg("#f8b090")), cx - 3 * u, feet - 7 * u - h, f.beam));
  }
  const spec = X.art.ballFrame, file = X.art.balls?.[ball];
  if (f.ball && spec && file) {
    layers.push(position(cell(X, file, spec.w, spec.h, 3, spec[f.ball], `${id}-sheet`, u),
      cx - spec.w * u / 2 + f.x * u, feet - spec.h * u + f.y * u, f.opacity));
  }
  if (f.flash) {
    const flash = X.art.effects.ball_open ? "ball_open" : "pokeball_glow";
    if (X.art.effects[flash]) {
      const { fw, fh } = X.art.effects[flash];
      layers.push(position(effect(X, flash, `${id}-flash`, 500, false, u), cx - fw * u / 2, feet - fh * u, f.flash));
    }
    if (X.art.effects.sparkle) {
      const drift = (now - at - 200) / 50;
      for (const dir of [-1, 1]) {
        layers.push(position(effect(X, "sparkle", `${id}-spark-${dir}`, 500, false, u),
          cx - 8 * u + dir * (9 + 9 * drift) * u, feet - (19 + 6 * drift) * u, f.flash));
      }
    }
  }
  return div().absolute().left(0).top(0).children(layers);
}

/** Render declarative type attack layers (native GPUI loops when `anim`). */
export function renderAttack(move, anim = true, id = "atk", { scale = 1, mirrorX = false, vertical = 0, outline = null, minSize = 0, minOpacity = null } = {}) {
  if (!move?.layers?.length) return [];
  const sc = (v) => (Array.isArray(v) ? v.map((n) => Math.round(n * scale)) : Math.round(v * scale));
  const mapVal = (v, fn) => (Array.isArray(v) ? [fn(v[0]), fn(v[1])] : fn(v));
  const pair = (a, b, fn) => {
    const a0 = Array.isArray(a) ? a[0] : a, a1 = Array.isArray(a) ? a[1] : a;
    const b0 = Array.isArray(b) ? b[0] : b, b1 = Array.isArray(b) ? b[1] : b;
    const r0 = fn(a0, b0), r1 = fn(a1, b1);
    return Array.isArray(a) || Array.isArray(b) ? [r0, r1] : r0;
  };
  const val = (v) => (Array.isArray(v) ? (anim ? v[0] : Math.round((v[0] + v[1]) / 2)) : v);
  const oval = (v) => (Array.isArray(v) ? (anim ? v[0] : Math.max(0, Math.min(1, (v[0] + v[1]) / 2))) : v);
  return move.layers.map((L, i) => {
    let vx = L.x, vy = L.y, vw = L.w, vh = L.h;
    if (vertical) {
      const rx = mapVal(vy, (n) => Math.round(n + 5));
      const ryBase = mapVal(vx, (n) => Math.round((n * 46) / 56));
      const rw = vh, rh = vw;
      const ry = vertical < 0 ? pair(ryBase, rh, (p, s) => 46 - p - s) : ryBase;
      vx = rx; vy = ry; vw = rw; vh = rh;
    } else if (mirrorX) {
      vx = pair(vx, vw, (p, s) => 56 - p - s);
    }
    const clampSz = (v) => (minSize > 0 ? mapVal(v, (n) => Math.max(minSize, n)) : v);
    const xs = sc(vx), ys = sc(vy), ws = clampSz(sc(vw)), hs = clampSz(sc(vh));
    let op = L.o;
    if (minOpacity != null && Array.isArray(op) && op[0] >= 0.8 && op[1] <= 0.25 && op[1] >= -0.25) {
      op = [op[0], Math.max(minOpacity, op[1])];
    }
    let el = div().id(`${id}-${i}`).absolute()
      .left(val(xs)).top(val(ys)).w(val(ws)).h(val(hs))
      .bg(L.bg);
    if (L.r || minSize > 0) el = el.rounded(Math.max(1, Math.round((L.r ?? 1) * scale)));
    const bd = outline ?? L.bd;
    if (bd) el = el.border(1).border_color(bd);
    if (op != null) el = el.opacity(oval(op));
    if (anim) {
      const p = L.p ?? 500, e = L.e ?? "ease-in-out";
      if (Array.isArray(xs)) el = el.loop("left", { from: xs[0], to: xs[1], period: p, easing: e });
      if (Array.isArray(ys)) el = el.loop("top", { from: ys[0], to: ys[1], period: p, easing: e });
      if (Array.isArray(ws)) el = el.loop("width", { from: ws[0], to: ws[1], period: p, easing: e });
      if (Array.isArray(hs)) el = el.loop("height", { from: hs[0], to: hs[1], period: p, easing: e });
      if (Array.isArray(op)) el = el.loop("opacity", { from: op[0], to: op[1], period: p, easing: e });
    }
    return el;
  });
}

/** Circling dizzy stars above a KO'd Pokémon. */
export function koStars(id, anim = true, scale = 1) {
  const star = (sid, fromX, toX, fromY, toY, color) => {
    const s = Math.max(3, Math.round(4 * scale));
    let el = div().id(sid).absolute().left(anim ? fromX : Math.round((fromX + toX) / 2)).top(fromY)
      .w(s).h(s).rounded(Math.max(1, Math.floor(s / 2))).bg(color).border(1).border_color(P.line);
    if (anim) {
      el = el.loop("left", { from: fromX, to: toX, period: 820, easing: "ease-in-out" })
        .loop("top", { from: fromY, to: toY, period: 410, easing: "ease-in-out" });
    }
    return el;
  };
  const r = Math.round(7 * scale), dy = Math.round(3 * scale);
  return [
    star(`${id}-s1`, -r, r, 0, dy, P.gold),
    star(`${id}-s2`, r, -r, dy, 0, P.blocked),
  ];
}

/** A field effect (emote, grass, sparkle), animated between two frames when it has them. */
export function effect(X, key, id, period = 500, animate = true, scale = D) {
  const e = X.art.effects[key];
  return flick(X, e.file, e.fw, e.fh, e.frames, 0, animate && e.frames > 1 ? 1 : null, period, id, scale);
}

/** Twinkling shiny sparkle using Emerald's sparkle sheet (frames 2 and 3). */
export function shinySparkle(X, id, anim = true, scale = D) {
  const sp = X.art.effects.sparkle;
  if (!sp) return null;
  const el = flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim && sp.frames > 3 ? 3 : null, 420, id, scale);
  return anim ? el.loop("top", { from: 0, to: -4, period: 900 }) : el;
}

// The overworld Rayquaza sprite is coiled; both sky surfaces use the flying battle pose.
export function rayquazaSprite(X, id, shiny, anim) {
  const sparkle = shiny ? shinySparkle(X, `${id}-sparkle`, anim) : null;
  return div().relative().child(front(X, "rayquaza", 64 * D, shiny))
    .when(!!sparkle, (e) => e.child(div().absolute().right(6).top(10).child(sparkle)));
}

// ---- window frames --------------------------------------------------------------------------------

/** Frame thickness in layout px, snapped to whole zoomed px so 256:1 edge strips never drift under object-fit: contain. */
export const frameT = () => {
  const z = Number(settings()?.zoom ?? 1) || 1;
  return Math.round(8 * D * z) / z;
};

/** The game's text window frame `n` (1-20), as absolute layers for a `.relative()` box. */
export function frame(X, n, { fill = true } = {}) {
  const f = X.art.frames[n] ?? X.art.frames[1], t = frameT(), L = 256 * t;
  const strip = (file, w, h) => image(`${X.dir}/${file}`).absolute().left(0).top(0).w(w).h(h);
  return [
    fill && div().absolute().left(t).right(t).top(t).bottom(t).bg(f.fill),
    div().absolute().left(t).right(t).top(0).h(t).overflow_hidden().child(strip(f.top, L, t)),
    div().absolute().left(t).right(t).bottom(0).h(t).overflow_hidden().child(strip(f.bottom, L, t)),
    div().absolute().top(t).bottom(t).left(0).w(t).overflow_hidden().child(strip(f.left, t, L)),
    div().absolute().top(t).bottom(t).right(0).w(t).overflow_hidden().child(strip(f.right, t, L)),
    image(`${X.dir}/${f.tl}`).absolute().left(0).top(0).size(t),
    image(`${X.dir}/${f.tr}`).absolute().right(0).top(0).size(t),
    image(`${X.dir}/${f.bl}`).absolute().left(0).bottom(0).size(t),
    image(`${X.dir}/${f.br}`).absolute().right(0).bottom(0).size(t),
  ].filter(Boolean);
}
export const FRAME_T = 8 * D;

/** A white text window (the message box), holding `content`. */
export const textWindow = (X, n, content) => div().relative().p(frameT() + 4).children(frame(X, n)).child(div().relative().child(content));

/** An HP bar: `ratio` 0..1, the game's green, yellow and red. */
export function hpBar(ratio, w = 96) {
  const c = ratio > 0.5 ? P.hp : ratio > 0.2 ? P.hpMid : P.hpLow;
  return div().flex().items_center().gap(2).flex_none()
    .child(div().font_family(pixelFont()).text_size(pxSz(11)).text_color(P.gold).child("HP"))
    .child(div().relative().w(w).h(8).bg(P.line).p(1)
      .child(div().h_full().bg(P.hpBack).child(div().h_full().w(Math.round((w - 2) * ratio)).bg(c))));
}

// What each status means, in words, and its colour.
export const STATE = {
  working: { word: "Working", color: P.working },
  blocked: { word: "Needs you!", color: P.blocked },
  done: { word: "Done", color: P.done },
  idle: { word: "Idle", color: P.idle },
};
export const stateWord = (status, size = 12) => {
  const s = STATE[status] ?? STATE.idle;
  return div().flex_none().flex().items_center().gap(4)
    .child(div().w(8).h(8).rounded(4).bg(s.color))
    .child(div().font_family(uiFont()).text_size(uiSz(size)).text_color(s.color).child(s.word));
};

/** Compact animated (or static when `anim` is false) Emerald status badge for SPACES / Fly rows. */
export function spaceStatus(X, status, id, anim = true) {
  const s = STATE[status];
  if (!s) return null;
  const box = div().id(id).relative().w(22).h(18).flex_none().flex().items_center().justify_center().tooltip(s.word);
  if (status === "blocked") {
    const b = div().id(`${id}-ex`).relative().child(effect(X, "exclamation", `${id}-e`, 500, anim, 1));
    return box.child(div().mt(1).child(anim ? b.loop("top", { from: 1, to: -2, period: 460 }) : b));
  }
  if (status === "working") {
    const tg = X.art.effects.tall_grass;
    if (!tg) return box.child(div().w(8).h(8).rounded(4).bg(P.working));
    return box.child(flick(X, tg.file, tg.fw, tg.fh, tg.frames, 1, anim ? 2 : null, 460, `${id}-tg`, 1));
  }
  if (status === "done") {
    const sp = X.art.effects.sparkle;
    const b = div().id(`${id}-ht`).relative().child(effect(X, "heart", `${id}-h`, 500, anim, 1));
    return box
      .child(div().mt(1).child(anim ? b.loop("top", { from: 1, to: -2, period: 700 }) : b))
      .when(!!sp, (e) => e.child(div().absolute().right(-1).top(-1)
        .child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `${id}-sp`, 0.75))));
  }
  const zzz = div().id(`${id}-z`).relative().child(txt("zZz", { size: 10, color: P.idle, shadow: P.line, scale: false }));
  return box.child(anim
    ? zzz.loop("top", { from: 1, to: -2, period: 1600 }).loop("opacity", { from: 0.5, to: 0.95, period: 1600 })
    : zzz.opacity(0.75));
}

export function condTag(status) {
  const c = COND[status];
  if (!c) return null;
  return div().flex_none().px(3).bg(c.bg).border(1).border_color(P.line).child(txt(c.tag, { size: 11, color: c.fg, shadow: null }));
}
