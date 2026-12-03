// Herdrmon's kit: the palette, pixel text, sprites and window frames every role draws with.
// Art is baked ×4 (tools/build-art.mjs) and drawn ×2: one game pixel is 2 logical px on screen.

import { div, image, svg } from "gpui-kit";
import { checking, closeOverlay, exec, layout, openOverlay, run, setShared, settings, shared, window } from "herdr";
import emerald from "./editions/emerald.js";
import emeraldArt from "./art/emerald/manifest.js";
import { FONT_DEFAULTS, FONT_DESIGN_SIZES, colorway, scaleFontSize } from "./appearance.js";
import { hash, pick } from "./shiny.js";
import { createOverlayTracker } from "./overlay-toggle.js";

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

export const blockShown = (id) => (IS_CHECK ? true : findShown(layout(), id) !== false);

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

export function setPaneMode(mode) {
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
export const shouldHop = (p, anim = true) => (!anim || !p ? false : p.status === "working" ? "fast" : p.status === "blocked" && p.focused);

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

// Overworld sheets (12 frames once baked): 0 down, 1 up, 2 left, 3-4 walking down, 5-6 up,
// 7-8 left, 9 right, 10-11 walking right.
const FACE = { down: [0, 3, 4], up: [1, 5, 6], left: [2, 7, 8], right: [9, 10, 11] };

/** An overworld sprite facing `face`, walking in place when `walk`. */
export function walker(X, key, face = "down", walk = false, id = key, scale = D, opts = {}) {
  const w = X.art.walkers[key] ?? X.art.walkers.boy_1;
  const f = FACE[face] ?? FACE.down, has = w.frames >= 9;
  const period = typeof opts?.period === "number" ? opts.period : 520;
  const draw = (spr, sid) => {
    const n = spr.frames >= 9 ? spr.frames + 3 : spr.frames;
    if (!has) return flick(X, spr.file, spr.fw, spr.fh, n, 0, walk && n > 1 ? 1 : null, period, sid, scale);
    return walk ? flick(X, spr.file, spr.fw, spr.fh, n, f[1], f[2], period, sid, scale) : cell(X, spr.file, spr.fw, spr.fh, n, f[0], sid, scale);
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
  return icon(X, who?.species ?? who, hop, id, scale, !!who?.shiny, face);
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
