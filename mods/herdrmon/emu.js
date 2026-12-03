// GB / GBC / GBA emulator launcher, framed floating window, and ROM manager.
// Runs the optional Rust `herdrmon-emu` binary inside a Herdr terminal (Kitty graphics
// + Kitty keyboard protocol) framed by the active text window frame (`Frame N`).
// All battery saves, save states, and screenshots stay under `<appHome()>/herdrmon/saves/`.

import { div } from "gpui-kit";
import { appHome, checking, closeOverlay, exec, focused, hc, keys, openOverlay, panes, pickFiles, props, readTextFile, run, setShared, shared, spaces, terminals, window, writeTextFile } from "herdr";
import { P, animPref, armOverlayToggle, clip, frame, frameT, paneMode, setPaneMode, toggleOverlay, txt, uiFont, uiSz, upper } from "./kit.js";
import * as music from "./music.js";

export const EMU_KEY = "herdrmon.emu";
export const EMU_RECENT_KEY = "herdrmon.emuRecent";
export const EMU_PREFS_KEY = "herdrmon.emuPrefs";
export const EMU_PAUSED_MUSIC_KEY = "herdrmon.emuPausedMusic";
export const EMU_RESTORE_KEY = "herdrmon.emuRestore";
export const EMU_WINDOW_KEY = "herdrmon-emu";
export const EMU_TERM_NAME = "herdrmon-emu";

const BTN_DEFAULTS = Object.freeze({
  up: "up",
  down: "down",
  left: "left",
  right: "right",
  a: "x",
  b: "z",
  start: "enter",
  select: "tab",
  l: "a",
  r: "s",
});

const PALETTES = [
  { key: "green", label: "Emerald", swatch: "#88c070" },
  { key: "gray", label: "DMG Gray", swatch: "#aaaaaa" },
  { key: "pocket", label: "Pocket", swatch: "#a89f94" },
];

const stop = (_e, cx) => cx.stop_propagation();

export const binName = () => (window()?.platform === "windows" ? "herdrmon-emu.exe" : "herdrmon-emu");
export const installedBinPath = () => `${appHome()}/herdrmon/bin/${binName()}`;
export const saveDir = () => `${appHome()}/herdrmon/saves`;
export const ctrlPath = () => `${saveDir()}/.ctrl`;
export const statusPath = () => `${saveDir()}/.status.json`;

let _binCache = undefined; // undefined = unknown, string = path, null = missing

export async function findEmulatorBin(force = false) {
  if (!force && _binCache !== undefined) return _binCache;
  if (checking()) return null;
  for (const candidate of [installedBinPath(), binName()]) {
    try {
      const r = await exec(candidate, ["--help"], { timeout: 3000 });
      if (r?.code === 0) {
        _binCache = candidate;
        return candidate;
      }
    } catch { /* try next */ }
  }
  _binCache = null;
  return null;
}

export function emuPrefs() {
  const raw = shared(EMU_PREFS_KEY);
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? { palette: "green", colorCorrect: false, swapAB: false, muted: false, keys: {}, ...raw }
    : { palette: "green", colorCorrect: false, swapAB: false, muted: false, keys: {} };
}

export function setEmuPrefs(patch) {
  setShared(EMU_PREFS_KEY, { ...emuPrefs(), ...patch });
}

export function recentRoms() {
  const raw = shared(EMU_RECENT_KEY);
  return Array.isArray(raw) ? raw : [];
}

function recordRecent(romPath, name, system) {
  const list = recentRoms().filter((r) => r?.path !== romPath);
  setShared(EMU_RECENT_KEY, [{ path: romPath, name, system, at: Date.now() }, ...list].slice(0, 10));
}

export function systemOf(romPath) {
  const ext = String(romPath ?? "").split(".").pop().toLowerCase();
  if (ext === "gba") return "GBA";
  if (ext === "gbc") return "GBC";
  return "GB";
}

export function romTitleOf(romPath) {
  const file = String(romPath ?? "").split(/[/\\]/).pop() ?? "ROM";
  return file.replace(/\.(gba|gbc|gb)$/i, "");
}

/** Resolve effective button -> key bindings (defaults + swapAB + prefs + keys.json overrides). */
export function resolveEmuKeys(prefs = emuPrefs()) {
  const map = { ...BTN_DEFAULTS };
  if (prefs.swapAB) {
    map.a = "z";
    map.b = "x";
  }
  if (prefs.keys && typeof prefs.keys === "object") {
    for (const [btn, key] of Object.entries(prefs.keys)) {
      if (btn in map && typeof key === "string" && key.trim()) map[btn] = key.trim().toLowerCase();
    }
  }
  // Honor any `herdrmon.emu_<btn>` binding configured in ~/.config/herdr-app/keys.json
  if (!checking()) {
    for (const b of keys() ?? []) {
      const act = typeof b.action === "string" ? b.action : "";
      const m = /^herdrmon\.emu_(up|down|left|right|a|b|start|select|l|r)$/.exec(act);
      if (m && b.keys) map[m[1]] = String(b.keys).toLowerCase();
    }
  }
  return map;
}

export function emuControlRows(prefs = emuPrefs()) {
  const k = resolveEmuKeys(prefs);
  const fmtKey = (s) => String(s ?? "").toUpperCase();
  return [
    ["D-Pad", `${fmtKey(k.up)} / ${fmtKey(k.down)} / ${fmtKey(k.left)} / ${fmtKey(k.right)}`],
    ["A button", fmtKey(k.a)],
    ["B button", fmtKey(k.b)],
    ["Start", fmtKey(k.start)],
    ["Select", fmtKey(k.select)],
    ["L / R (GBA)", `${fmtKey(k.l)} / ${fmtKey(k.r)}`],
    ["Save / Load state", "1–0 / ⇧1–0"],
    ["Speed (0.5×–4×)", "+ / −"],
    ["Mute / Rewind", "M / ⌫"],
    ["Screenshot / Clip", "P / R"],
    ["Pause Menu", "ESC"],
  ];
}

async function clearCtrl() {
  if (checking()) return;
  try {
    const cur = await readTextFile(ctrlPath());
    if (cur !== null && cur !== "") await writeTextFile(ctrlPath(), "", cur);
  } catch { /* ignore */ }
}

let _ctrlQueue = Promise.resolve();

export function sendCtrl(cmd) {
  if (checking()) return Promise.resolve();
  const job = async () => {
    const p = ctrlPath();
    for (let i = 0; i < 5; i++) {
      let cur = null;
      try { cur = await readTextFile(p); } catch { cur = null; }
      try {
        const next = cur ? `${cur.trimEnd()}\n${cmd}\n` : `${cmd}\n`;
        await writeTextFile(p, next, cur);
        return;
      } catch { /* retry if herdrmon-emu just consumed the file */ }
    }
  };
  const next = _ctrlQueue.then(job, job);
  _ctrlQueue = next.catch(() => {});
  return next;
}

const NAMED_CTRL_KEYS = new Set(["up", "down", "left", "right", "enter", "return", "tab", "backtab", "space", "backspace", "escape"]);

function ctrlKeyToken(e) {
  const mods = e?.modifiers;
  if (mods?.platform || mods?.control || mods?.alt) return null;
  const k = String(e?.key ?? "").toLowerCase();
  if (NAMED_CTRL_KEYS.has(k)) {
    if (k === "return") return "enter";
    if (k === "backtab") return "tab";
    return k;
  }
  const ch = typeof e?.key_char === "string" && e.key_char.length === 1 && e.key_char !== " " ? e.key_char : null;
  if (mods?.shift && /^[0-9]$/.test(ch ?? k)) return `shift+${ch ?? k}`;
  if (ch) return ch;
  if (k.length === 1) return k;
  return null;
}

export async function readStatus() {
  if (checking()) return null;
  try {
    const raw = await readTextFile(statusPath());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function pauseSoundtrackForEmu(X, muted) {
  if (muted) return;
  const ms = music.state();
  if (!ms.playing) return;
  const idx = await music.loadIndex(X.key);
  await music.pause(idx);
  setShared(EMU_PAUSED_MUSIC_KEY, true);
}

export async function restoreSoundtrackIfPaused(X) {
  if (!shared(EMU_PAUSED_MUSIC_KEY)) return;
  setShared(EMU_PAUSED_MUSIC_KEY, null);
  const ms = music.state();
  if (ms.playing || ms.muted) return;
  const idx = await music.loadIndex(X.key);
  if (idx) await music.play(idx, ms.n ?? 0, ms.at ?? 0);
}

function enterWindowQuietMode() {
  if (checking()) return;
  if (!shared(EMU_RESTORE_KEY)) {
    setShared(EMU_RESTORE_KEY, { paneMode: paneMode(), anim: animPref() });
  }
  if (paneMode() !== "hidden") setPaneMode("hidden");
  if (animPref()) setShared("herdrmon.animations", false);
}

export function restoreWindowQuietMode({ forTab = false } = {}) {
  if (checking()) return;
  const prev = shared(EMU_RESTORE_KEY);
  if (!prev || typeof prev !== "object") {
    if (forTab && paneMode() === "hidden") setPaneMode("split");
    return;
  }
  setShared(EMU_RESTORE_KEY, null);
  const targetPane = forTab && prev.paneMode === "hidden" ? "split" : prev.paneMode;
  if (targetPane && paneMode() !== targetPane) setPaneMode(targetPane);
  if (typeof prev.anim === "boolean" && animPref() !== prev.anim) {
    setShared("herdrmon.animations", prev.anim);
  }
}

export async function stopEmulator(X, { restore = true } = {}) {
  const cur = shared(EMU_KEY);
  if (cur?.terminal) {
    await sendCtrl("quit");
    try { await hc(["kill", cur.terminal]); } catch { /* exited */ }
    try { await hc(["rm", cur.terminal]); } catch { /* removed */ }
  }
  await clearCtrl();
  if (cur?.overlayId) {
    try { closeOverlay(cur.overlayId); } catch { /* already closed */ }
  }
  setShared(EMU_KEY, null);
  if (restore) restoreWindowQuietMode();
  await restoreSoundtrackIfPaused(X);
}

export async function syncEmulator(X) {
  const cur = shared(EMU_KEY);
  if (!cur?.terminal || checking()) return;
  try {
    const res = await hc(["get", cur.terminal, "--json"]);
    let info = null;
    try { info = res?.stdout ? JSON.parse(res.stdout) : null; } catch {}
    const gone = res?.code === 3 || info?.error?.kind === "not_found" || (info?.state && info.state !== "live");
    if (gone) {
      if (cur.overlayId) {
        try { closeOverlay(cur.overlayId); } catch {}
      }
      setShared(EMU_KEY, null);
      restoreWindowQuietMode();
      await restoreSoundtrackIfPaused(X);
      return;
    }
    const st = await readStatus();
    if (st && (st.muted !== cur.muted || st.speed !== cur.speed || st.paused !== cur.paused)) {
      if (cur.muted && !st.muted) await pauseSoundtrackForEmu(X, false);
      setShared(EMU_KEY, { ...cur, muted: !!st.muted, speed: Number(st.speed ?? 1), paused: !!st.paused });
    }
  } catch { /* ignore transient hc error */ }
}

function openFramedWindow(X, addr, system) {
  // GBA is 3:2 (240x160), GB/GBC is 10:9 (160x144). Size window cleanly with 34px bar + 16px Frame borders.
  const width = system === "GBA" ? 752 : 592;
  const height = system === "GBA" ? 530 : 542;
  return openOverlay({
    kind: "window",
    frame: "none",
    key: EMU_WINDOW_KEY,
    width,
    height,
    layout: {
      type: "column",
      children: [
        { type: "block", size: { px: 34 }, content: { mod: "herdrmon", props: { role: "emu-bar", edition: X.key } } },
        {
          type: "row",
          children: [
            { type: "block", size: { px: 16 }, content: { mod: "herdrmon", props: { role: "frame", edition: X.key, side: "left" } } },
            { type: "block", content: { terminal: addr } },
            { type: "block", size: { px: 16 }, content: { mod: "herdrmon", props: { role: "frame", edition: X.key, side: "right" } } },
          ],
        },
        { type: "block", size: { px: 16 }, content: { mod: "herdrmon", props: { role: "frame", edition: X.key, side: "bottom" } } },
      ],
    },
  });
}

async function waitForTerminal(addr, cx, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (terminals().some((t) => t.address === addr && t.state === "live")) return true;
    if (cx?.sleep) await cx.sleep(60);
    else await hc(["get", addr, "--json"]);
  }
  return false;
}

export async function launchRom(X, romPath, { mode = "window", mute, cx } = {}) {
  const bin = await findEmulatorBin();
  if (!bin) return { ok: false, reason: "not_installed" };
  await stopEmulator(X, { restore: mode !== "window" });
  await clearCtrl();

  const prefs = emuPrefs();
  const muted = mute ?? !!prefs.muted;
  const sys = systemOf(romPath);
  const title = romTitleOf(romPath);
  const k = resolveEmuKeys(prefs);
  const keySpec = Object.entries(k).map(([btn, key]) => `${btn}=${key}`).join(",");
  const args = [
    bin,
    "--save-dir", saveDir(),
    "--ctrl", ctrlPath(),
    "--status", statusPath(),
    "--palette", prefs.palette || "green",
    "--keys", keySpec,
    ...(muted ? ["--mute"] : []),
    ...(prefs.colorCorrect ? ["--color-correct"] : []),
  ];
  args.push(romPath);

  await pauseSoundtrackForEmu(X, muted);
  recordRecent(romPath, title, sys);

  // Launch in herdr-core and either dock into a tab or host inside our Frame N window overlay.
  try { await hc(["rm", EMU_TERM_NAME]); } catch { /* not present */ }
  const res = await hc(["run", "--bg", "--no-parent", "--no-notify", "--rm", "--name", EMU_TERM_NAME, "--json", "--", ...args]);
  let info = null;
  try { info = res?.stdout ? JSON.parse(res.stdout) : null; } catch {}
  const addr = info?.address || EMU_TERM_NAME;

  if (mode === "tab") {
    if (paneMode() === "hidden") setPaneMode("split");
    await waitForTerminal(addr, cx);
    run("terminal.keep", { terminal: addr, place: "tab" });
    setShared(EMU_KEY, { terminal: addr, rom: romPath, name: title, system: sys, overlayId: null, mode: "tab", muted, speed: 1, paused: false });
    return { ok: true, terminal: addr };
  }

  enterWindowQuietMode();
  const overlayId = openFramedWindow(X, addr, sys);
  setShared(EMU_KEY, { terminal: addr, rom: romPath, name: title, system: sys, overlayId, mode: "window", muted, speed: 1, paused: false });
  return { ok: true, terminal: addr, overlayId };
}

export async function dockToTab(X) {
  const cur = shared(EMU_KEY);
  if (!cur?.terminal) return;
  await sendCtrl("release_all");
  const overlayId = cur.overlayId;
  if (overlayId) closeOverlay(overlayId);
  restoreWindowQuietMode({ forTab: true });
  run("terminal.keep", { terminal: cur.terminal, place: "tab" });
  setShared(EMU_KEY, { ...cur, overlayId: null, mode: "tab" });
}

export async function undockToWindow(X) {
  const cur = shared(EMU_KEY);
  if (!cur?.terminal) return;
  await sendCtrl("release_all");
  run("terminal.park", { terminal: cur.terminal });
  enterWindowQuietMode();
  const overlayId = openFramedWindow(X, cur.terminal, cur.system);
  setShared(EMU_KEY, { ...cur, overlayId, mode: "window" });
}

export function openEmulatorLauncher(X, { demo = false } = {}) {
  toggleOverlay("emulator", () => ({ mod: "herdrmon", props: { role: "emulator", edition: X.key, demo }, kind: "dialog", modal: true, width: 640, height: 560 }));
}

export function openEmuKeys(X) {
  toggleOverlay("keys", () => ({ mod: "herdrmon", props: { role: "keys", edition: X.key, scope: "emu" }, kind: "dialog", width: 660, height: 560 }));
}

export function renderEmuControls(X, cur, { demo = false, inTab = false, pane = null, zoomed = false, onFocus = null } = {}) {
  const ui = uiFont();
  const idPfx = inTab ? `hm-emu-tab-${pane ?? "p"}` : "hm-emu";
  const keepFocus = () => {
    if (demo) return;
    if (onFocus) return onFocus();
    if (inTab && cur?.terminal && focused()?.terminal !== cur.terminal && panes().some((p) => p.terminal === cur.terminal)) {
      run("pane.focus", { terminal: cur.terminal });
    }
  };
  const btn = (id, label, onClick, { tip = null, active = false, onMouseDown = null } = {}) => div().id(id).flex_none().px(6).py(1).rounded(3)
    .bg(active ? P.pick : P.seaLo).border(1).border_color(active ? P.gold : P.line).cursor_pointer()
    .hover((s) => s.bg(active ? P.pick : P.sea).border_color(P.gold))
    .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); onMouseDown?.(e, cx); })
    .when(!!tip, (e) => e.tooltip(tip))
    .on_click(onClick)
    .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child(label));
  const sendAndSync = (cmd) => (_e, c) => {
    if (demo) return;
    keepFocus();
    c.spawn(async (ac) => {
      await sendCtrl(cmd);
      await ac.sleep(120);
      await syncEmulator(X);
      try { ac.notify(); } catch {}
    });
  };

  return div().flex().items_center().gap(4).flex_none()
    .child(btn(`${idPfx}-rom`, "ROM", () => { if (!demo) openEmulatorLauncher(X); }, { tip: "Switch ROM or emulator settings", onMouseDown: () => { if (!demo) armOverlayToggle("emulator"); } }))
    .child(btn(`${idPfx}-save`, "Save", () => { if (!demo) { keepFocus(); sendCtrl("save:1"); } }, { tip: "Quick save state (slot 1)" }))
    .child(btn(`${idPfx}-load`, "Load", () => { if (!demo) { keepFocus(); sendCtrl("load:1"); } }, { tip: "Quick load state (slot 1)" }))
    .child(btn(`${idPfx}-spd`, `${cur.speed || 1}×`, sendAndSync("speed_up"), { tip: "Cycle speed (+ / - in game)" }))
    .child(btn(`${idPfx}-mute`, cur.muted ? "🔇" : "🔊", sendAndSync("toggle_mute"), { active: !!cur.muted, tip: cur.muted ? "Unmute" : "Mute" }))
    .child(btn(`${idPfx}-keys`, "Keys", () => { if (!demo) openEmuKeys(X); }, { tip: "View emulator controls", onMouseDown: () => { if (!demo) armOverlayToggle("keys"); } }))
    .when(!inTab, (e) => e.child(btn(`${idPfx}-tab`, "⧉ Tab", () => { if (!demo) dockToTab(X); }, { tip: "Move game into a tab next to your agents" })))
    .when(inTab, (e) => e.child(btn(`${idPfx}-win`, "⧉ Win", () => { if (!demo) undockToWindow(X); }, { tip: "Pop out into a floating Frame N window" })))
    .when(inTab && !!pane, (e) => e.child(btn(`${idPfx}-zoom`, zoomed ? "▫" : "□", () => { if (!demo) run("pane.zoom", { pane }); }, { tip: zoomed ? "Restore split view" : "Zoom emulator pane" })))
    .child(btn(`${idPfx}-close`, "✕", () => { if (!demo) stopEmulator(X); }, { tip: "Save & close emulator" }));
}

// ---- Role: "emu-bar" (draggable Frame N top bar on the floating emulator window) ----------------

export class EmuBar {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.focus = cx.focus_handle();
    this._downKeys = new Map();
    this._hadFocus = false;
    this._tick = 0;
    if (!this.demo && !checking()) {
      this.focus.focus();
      this._hadFocus = true;
      cx.spawn(async (ac) => {
        await ac.sleep(60);
        const cur = shared(EMU_KEY);
        if (cur?.terminal && focused()?.terminal !== cur.terminal && !this.focus.is_focused()) {
          this.focus.focus();
          this._hadFocus = true;
          try { ac.notify(); } catch {}
        }
      });
      cx.timer.every(250, async (c) => {
        const barFocused = this.focus.is_focused();
        if (!barFocused && this._downKeys.size > 0) {
          this._downKeys.clear();
          sendCtrl("release_all");
        }
        const cur = shared(EMU_KEY);
        const nowFocus = barFocused || (!!cur?.terminal && focused()?.terminal === cur.terminal);
        const focusChanged = nowFocus !== this._hadFocus;
        this._hadFocus = nowFocus;
        if (++this._tick % 4 === 0) await syncEmulator(this.X);
        if (focusChanged || this._tick % 4 === 0) {
          try { c.notify(); } catch { /* overlay closed */ }
        }
      });
    }
  }

  onKeyDown(e, cx) {
    if (this.demo) return;
    const token = ctrlKeyToken(e);
    if (!token) return;
    cx.stop_propagation();
    const rawKey = String(e?.key ?? "").toLowerCase();
    if (e.is_held && this._downKeys.has(rawKey)) return;
    this._downKeys.set(rawKey, token);
    sendCtrl(`key_down:${token}`);
  }

  onKeyUp(e, cx) {
    if (this.demo) return;
    const rawKey = String(e?.key ?? "").toLowerCase();
    const token = this._downKeys.get(rawKey);
    if (!token) return;
    cx.stop_propagation();
    this._downKeys.delete(rawKey);
    sendCtrl(`key_up:${token}`);
  }

  async close() {
    if (this._downKeys.size > 0) {
      this._downKeys.clear();
      await sendCtrl("release_all");
    }
  }

  render() {
    const X = this.X;
    const ui = uiFont();
    const cur = this.demo
      ? { name: "Pokemon - Version Emeraude", system: "GBA", muted: false, speed: 1 }
      : (shared(EMU_KEY) ?? { name: "Emulator", system: "GBA", muted: false, speed: 1 });
    const hasFocus = this.demo || !!this.focus?.is_focused() || (!!cur.terminal && focused()?.terminal === cur.terminal);
    const t = frameT();

    return div().id("hm-emu-bar").size_full().relative().overflow_hidden().bg(P.versionLo)
      .track_focus(this.focus)
      .on_key_down((e, c) => this.onKeyDown(e, c))
      .on_key_up((e, c) => this.onKeyUp(e, c))
      .on_mouse_down("left", () => { if (!this.demo) this.focus.focus(); })
      // Top frame strip matching the user's Frame N across the whole width
      .child(div().absolute().left(0).right(0).top(0).h(4 * t).children(frame(X, X.frameN(), { fill: false })))
      .child(div().relative().size_full().pt(4).px(10).flex().items_center().justify_between().gap(8)
        .child(div().flex().items_center().gap(6).min_w(0).flex_1()
          .child(div().flex_none().px(5).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.gold)
            .child(div().font_family(ui).text_size(uiSz(10)).text_color(P.gold).child(cur.system || "GBA")))
          .child(div().min_w(0).truncate().child(txt(clip(upper(cur.name || "GAME"), 26), { size: 13, color: P.paper, shadow: P.line })))
          .when(!hasFocus, (e) => e.child(div().id("hm-emu-focus-tip").flex_none().px(5).py(1).rounded(3).bg("#6b4c00").border(1).border_color(P.gold)
            .tooltip("Click the emulator window or bar to send keyboard controls to the game")
            .child(div().font_family(ui).text_size(uiSz(10)).text_color(P.gold).child("Click to focus")))))
        .child(renderEmuControls(X, cur, { demo: this.demo, inTab: false, onFocus: () => { if (!this.demo) this.focus.focus(); } })));
  }
}

// ---- Role: "emulator" (ROM picker, setup check, recent ROMs & options dialog) ------------------

export default class Emulator {
  init(pr, X, cx) {
    this.X = X;
    this.cx = cx;
    this.overlayId = props()?.overlay ?? null;
    this.demo = !!pr.demo;
    this.bin = this.demo ? "/demo/herdrmon-emu" : undefined;
    this.error = null;
    this.busy = false;
    this.focus = cx.focus_handle();
    if (!this.demo) this.focus.focus();
    if (!checking() && !this.demo) {
      cx.spawn(async (ac) => {
        this.bin = await findEmulatorBin(true);
        try { ac.notify(); } catch { /* closed */ }
      });
    }
  }

  pickAndPlay(mode = "window") {
    if (this.demo || this.busy || !this.cx) return;
    this.error = null;
    this.cx.spawn(async (ac) => {
      try {
        const files = await pickFiles({ prompt: "Load GB / GBC / GBA ROM" });
        if (!files?.length) return;
        const rom = files[0];
        if (!/\.(gb|gbc|gba)$/i.test(rom)) {
          this.error = "Please select a .gb, .gbc, or .gba ROM file.";
          try { ac.notify(); } catch { /* closed */ }
          return;
        }
        await this.launchAndClose(rom, mode, ac);
      } catch (e) {
        this.error = String(e?.message ?? e);
        try { ac.notify(); } catch { /* closed */ }
      }
    });
  }

  startRom(rom, mode = "window") {
    if (this.demo || this.busy || !this.cx) return;
    this.cx.spawn(async (ac) => {
      await this.launchAndClose(rom, mode, ac);
    });
  }

  async launchAndClose(rom, mode, ac) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    try { ac.notify(); } catch { /* closed */ }
    try {
      const res = await launchRom(this.X, rom, { mode, cx: ac });
      if (!res.ok) {
        this.error = "Emulator binary not found. Run `sh tools/install.sh --emulator` first.";
      } else {
        const id = this.overlayId ?? props()?.overlay;
        if (id) closeOverlay(id);
      }
    } catch (e) {
      this.error = String(e?.message ?? e);
    } finally {
      this.busy = false;
      try { ac.notify(); } catch { /* closed */ }
    }
  }

  render() {
    const X = this.X;
    const ui = uiFont();
    if (checking()) {
      return div().id("hm-emulator").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().px(12).py(8).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("POKéMON EMULATOR", { size: 16, color: P.paper, shadow: P.line })))
        .child(div().id("hm-check-emulator").m(12).p(10).rounded(6).bg(P.seaLo).border(2).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper)
            .child("GB · GBC · GBA · compact check fixture")));
    }
    const prefs = emuPrefs();
    const recent = this.demo
      ? [
          { path: "/demo/Pokemon - Version Emeraude (France).gba", name: "Pokemon - Version Emeraude (France)", system: "GBA" },
          { path: "/demo/Pokemon - Version Bleue (France).gb", name: "Pokemon - Version Bleue (France)", system: "GB" },
        ]
      : recentRoms();
    const cur = this.demo ? null : shared(EMU_KEY);
    const controls = checking() ? [] : emuControlRows(prefs);
    const pill = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id).flex_none()
      .px(8).py(3).rounded(4).border(2).border_color(active ? P.gold : P.line).cursor_pointer()
      .bg(active ? P.pick : P.seaLo)
      .hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(label));

    const overlay = this.overlayId ?? props()?.overlay;

    return div().id("hm-emulator").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e) => { if (e.key === "escape" && overlay) closeOverlay(overlay); })
      .child(div().flex_none().flex().items_center().justify_between().px(12).py(8).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(8)
          .child(txt("POKéMON EMULATOR", { size: 16, color: P.paper, shadow: P.line }))
          .child(div().px(5).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.line)
            .child(div().font_family(ui).text_size(uiSz(10)).text_color(P.gold).child("GB · GBC · GBA"))))
        .child(div().flex().items_center().gap(6)
          .when(Boolean(cur), (e) => e.child(pill("hm-emu-stop", "Stop game", () => this.cx?.spawn(async (ac) => { await stopEmulator(X); try { ac.notify(); } catch {} }))))
          .when(Boolean(overlay), (e) => e.child(pill("hm-emu-x", "✕", () => closeOverlay(overlay))))))
      .child(this.bin === undefined
        ? div().flex_1().flex().items_center().justify_center()
            .child(div().font_family(ui).text_size(uiSz(13)).text_color(P.paper).child("Checking emulator binary…"))
        : this.bin === null
          ? div().flex_1().flex().flex_col().justify_center().gap(10).p(18)
              .child(txt("OPTIONAL EMULATOR NOT INSTALLED", { size: 15, color: P.gold, shadow: P.line }))
              .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).whitespace_normal()
                .child("Build the pure-Rust GB/GBC/GBA emulator (no BIOS or ROMs included; writes saves only under Herdr home):"))
              .child(div().px(10).py(8).rounded(4).bg(P.seaLo).border(2).border_color(P.line)
                .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.gold).child("sh tools/install.sh --emulator")))
              .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#c8dcf0").whitespace_normal()
                .child("Requires Rust / Cargo. After running it, click Recheck below and load your own .gb, .gbc, or .gba ROM."))
              .child(div().flex().gap(8).mt(4)
                .child(pill("hm-emu-recheck", "Recheck", () => this.cx?.spawn(async (ac) => { this.bin = await findEmulatorBin(true); try { ac.notify(); } catch {} }), { active: true })))
          : div().flex_1().min_h(0).flex().flex_col().gap(10).p(12).overflow_y_scroll()
              .when(!!this.error, (e) => e.child(div().px(10).py(6).rounded(4).bg(P.blocked).border(2).border_color(P.line)
                .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).whitespace_normal().child(this.error))))
              // Load ROM buttons
              .child(div().flex().items_center().justify_between().gap(8).p(10).rounded(6).bg(P.seaLo).border(2).border_color(P.line)
                .child(div().flex().flex_col().gap(2).min_w(0).flex_1()
                  .child(txt("LOAD YOUR OWN ROM", { size: 14, color: P.paper, shadow: P.line }))
                  .child(div().font_family(ui).text_size(uiSz(11)).text_color("#c8dcf0").whitespace_normal()
                    .child(`Saves & states stored in ${this.demo ? "~/.config/herdr-app/herdrmon/saves" : saveDir()}`)))
                .child(div().flex().items_center().gap(6).flex_none()
                  .child(pill("hm-emu-pick-win", this.busy ? "Launching…" : "Open ROM…", () => this.pickAndPlay("window"), { active: true, tip: "Play inside a draggable Frame N window" }))
                  .child(pill("hm-emu-pick-tab", "Open in Tab…", () => this.pickAndPlay("tab"), { tip: "Play in a tab next to your agents" }))))
              // Recent ROMs
              .when(recent.length > 0, (e) => e.child(div().flex().flex_col().gap(4)
                .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.gold).child("RECENT ROMS"))
                .children(recent.map((r, i) => div().id(`hm-emu-rec-${i}`)
                  .flex().items_center().justify_between().gap(8).px(8).py(5).rounded(4).bg("#24578c").border(1).border_color("#4a88c8")
                  .hover((s) => s.bg(P.seaHi).border_color(P.gold)).cursor_pointer()
                  .on_click(() => this.startRom(r.path, "window"))
                  .child(div().flex().items_center().gap(6).min_w(0).flex_1()
                    .child(div().flex_none().px(5).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.line)
                      .child(div().font_family(ui).text_size(uiSz(9.5)).text_color(P.gold).child(r.system || "ROM")))
                    .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).truncate().child(r.name)))
                  .child(div().flex().items_center().gap(4).flex_none()
                    .child(pill(`hm-emu-rec-w-${i}`, "Window", (_ev, c) => { c.stop_propagation(); this.startRom(r.path, "window"); }))
                    .child(pill(`hm-emu-rec-t-${i}`, "Tab", (_ev, c) => { c.stop_propagation(); this.startRom(r.path, "tab"); })))))))
              // Preferences
              .child(div().flex().flex_col().gap(6).p(10).rounded(6).bg(P.seaLo).border(2).border_color(P.line)
                .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.gold).child("OPTIONS"))
                .child(div().flex().items_center().justify_between().gap(8)
                  .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("GB Palette"))
                  .child(div().flex().items_center().gap(4)
                    .children(PALETTES.map((pal) => pill(`hm-emu-pal-${pal.key}`, pal.label, (_e, c) => { setEmuPrefs({ palette: pal.key }); c.notify(); }, { active: prefs.palette === pal.key })))))
                .child(div().flex().items_center().justify_between().gap(8)
                  .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("A / B Buttons"))
                  .child(div().flex().items_center().gap(4)
                    .child(pill("hm-emu-ab-norm", "X=A · Z=B", (_e, c) => { setEmuPrefs({ swapAB: false }); c.notify(); }, { active: !prefs.swapAB }))
                    .child(pill("hm-emu-ab-swap", "Z=A · X=B (Swap)", (_e, c) => { setEmuPrefs({ swapAB: true }); c.notify(); }, { active: !!prefs.swapAB }))))
                .child(div().flex().items_center().justify_between().gap(8)
                  .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("GBA Color Correction"))
                  .child(pill("hm-emu-cc", prefs.colorCorrect ? "On" : "Off", (_e, c) => { setEmuPrefs({ colorCorrect: !prefs.colorCorrect }); c.notify(); }, { active: !!prefs.colorCorrect })))
                .child(div().flex().items_center().justify_between().gap(8)
                  .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("Start Muted"))
                  .child(pill("hm-emu-sm", prefs.muted ? "On" : "Off", (_e, c) => { setEmuPrefs({ muted: !prefs.muted }); c.notify(); }, { active: !!prefs.muted }))))
              // Controls summary
              .child(div().flex().flex_col().gap(3).p(10).rounded(6).bg(P.seaLo).border(2).border_color(P.line)
                .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.gold).child("CONTROLS (also in Keys dialog)"))
                .children(controls.map(([label, keysText]) => div().flex().items_center().justify_between()
                  .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child(label))
                  .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.gold).child(keysText))))));
  }
}
