// The top bar: the map-name sign the game slides in when you enter a town, the current space's
// tabs, the weather, how many trainers battle or wait, the clock, Herdrmon dropdown (soundtrack,
// sprites, animations, window frame, keys), and Herdr Settings.

import { div, svg } from "gpui-kit";
import { checking, focused, machines, nextCommand, notify, panes, run, setShared, shared, spaces, terminals, window } from "herdr";
import { P, txt, uiFont, uiSz, upper, clip, frame, frameT, animPref, animOn, armOverlayToggle, blockShown, chevron, paneMode, panelFull, setAnimPref, setPaneMode, setPanelFull, cyclePaneMode, toggleOverlay } from "./kit.js";
import { ackBlockedAgent, cast, demoSpaces, demoTown, effectiveSpaces, tabMeta, towns, weather } from "./model.js";
import { COLORWAY_KEYS, colorway } from "./appearance.js";
import { gitStore, netEnabled } from "./git.js";
import { PANEL_SHORTCUTS_KEY, PANEL_STYLE_KEY, panelChildId, panelChoice, readPanelStyle, panelShortcutPresentation, planBarTabs, readPanelState, resolveTabDrop, resolveTabSlotDrop, togglePanelChoice } from "./panels.js";
import { resolveWorldView, resolveWorldWeather } from "./scenes.js";
import { HOENN_MAP, SPACE_SORTS } from "./spaces.js";
import { toggleSanctuarySpace } from "./sanctuary.js";
import { GLOBAL_VIEW_KEY, normalizeGlobalView } from "./pc-model.js";
import { EVOLVING_KEY, LEVELS_KEY, awardLevels } from "./evolution.js";
import { createRng } from "./rng.js";
import { ballFromDraw16 } from "./balls.js";
import { SOOTOPOLIS_DEMO_KEY, sootopolisDemoPlaying } from "./demo-scenes.js";
import {
  AFTER_WORK_KEY, FLIGHT_MS, FLIGHT_START_WINDOW_MS, SKY_FLIGHT_KEY, afterWorkDue, cooldownSky, drawGapMs,
  makeFlight, tickSky,
} from "./rayquaza.js";
import {
  RNG_REPORT_KEY, ROLLS_KEY, agentRollKey, collectRollCandidates, formatRngReport,
  legacyEntries, mergeRolls, pruneRolls, readRolls, reconcileWild, spaceKeyOf,
} from "./rolls.js";
import { trainerId } from "./shiny.js";
import { subagentsStore } from "./subagents.js";
import { syncAgentPolicy } from "./agent-policy.js";
import * as music from "./music.js";
import * as emu from "./emu.js";

const stop = (_e, cx) => cx.stop_propagation();
const PANEL_STATE_KEY = "herdrmon.panels";
const isCaptureCommand = (c) => c === "fly" || c === "sanctuary" || c === "sprites" || c === "emulator"
  || c === "options" || c.startsWith("options:");
function newRollSalt() {
  try {
    if (globalThis.crypto?.getRandomValues) return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  } catch { /* QuickJS may have no usable crypto source. */ }
  return Math.floor(Math.random() * 2 ** 32);
}
const knob = (id, label, onClick, { wide = false, tip = null, active = false, onMouseDown = null } = {}) => div().id(id).flex_none().px(wide ? 8 : 6).py(1).bg(active ? P.pick : P.seaLo).border(2).border_color(active ? P.gold : P.line).rounded(3)
  .cursor_pointer().hover((s) => s.bg(P.sea)).on_mouse_down("left", (e, cx) => { cx.stop_propagation(); onMouseDown?.(e, cx); }).when(!!tip, (e) => e.tooltip(tip)).on_click(onClick)
  .child(div().font_family(uiFont()).text_size(uiSz(13)).text_color(active ? P.line : P.paper).child(label));

export default class Bar {
  init(pr, X, cx) {
    this.X = X; this.demo = !!pr.demo; this.demoView = pr.demoView ?? null; this.index = null; this.track = -1; this.syncTick = 0;
    this.demoCapture = this.demo && pr.demoCapture === true;
    this.signBounds = null; this.optionsBounds = null; this.tabsMoreBounds = null; this.tabsW = null;
    this.tabPressed = null; this.tabDropSlot = null;
    this.barW = 1400;
    this.panelSpace = null;
    this.visible = window()?.visible !== false;
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    // Screenshot layouts can open fixture overlays on demand, with no background work or writes.
    if (this.demoCapture && !checking()) cx.spawn(async (c) => { for (;;) this.command(await nextCommand(), c); });
    if (!this.demo && !checking()) {
      this.rng = createRng();
      this.sky = {};
      this.wasBusy = false;
      this.taskStatus = {}; // address → last raw status, to see tasks finish
      this.ignoredDemoToken = shared(SOOTOPOLIS_DEMO_KEY)?.token ?? null;
      // Capture the pre-upgrade levels before the first finished task is counted.
      if (!shared(ROLLS_KEY)?.migrated) {
        this.legacyState = { levels: shared("herdrmon.levels"), odds: shared("herdrmon.shinyOdds") };
      }
      this.unsubSubs = subagentsStore.subscribe(cx);
      syncAgentPolicy();
      if (!shared(emu.EMU_KEY)?.terminal && shared(emu.EMU_RESTORE_KEY)) {
        emu.restoreWindowQuietMode();
      }
      cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); }); // the clock
      cx.spawn(async (cx) => {
        this.index = await music.loadIndex(X.key);
        this.loaded = true;
        await music.sync(this.index);
        cx.notify();
      });
      // The player runs on its own: redraw only when its track or window visibility changes.
      cx.timer.every(1000, (cx) => {
        const v = window()?.visible !== false;
        const n = this.index ? music.position(this.index).n : -1;
        if (this.index && music.state().playing && (n !== this.track || ++this.syncTick % 10 === 0)) {
          music.sync(this.index).then(() => cx.notify());
        }
        if (shared(emu.EMU_KEY)?.terminal) {
          emu.syncEmulator(this.X).then(() => { try { cx.notify(); } catch {} });
        }
        if (v !== this.visible || n !== this.track) { this.visible = v; this.track = n; cx.notify(); }
      });
      // Key commands (keys.json: "herdrmon.<command>"); README, "Commands".
      cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand(), cx); cx.notify(); } });
      const sync = () => { this.observeLevels(this.reconcileRolls()); this.syncPanels(); };
      cx.timer.after(20, sync);
      cx.timer.every(250, sync);
    }
  }

  reconcileRolls() {
    if (this.demo || checking() || !this.rng) return;
    const now = Date.now(), minute = Math.floor(now / 60000);
    const cur = readRolls(shared(ROLLS_KEY));
    const all = spaces(), terms = terminals();
    const people = cast(this.X, { spaceList: all, terminalList: terms, rolls: cur, now });
    const { live, wild: working } = collectRollCandidates(people);
    const legacy = this.legacyState;
    const entries = legacyEntries(cur, live, legacy?.levels, legacy?.odds, now);
    let batch;
    const draws = () => (batch ??= this.rng.advanceBatch(now));
    for (const [key, space] of live) {
      if (!space || Object.hasOwn(cur.entries, key) || Object.hasOwn(entries, key)) continue;
      entries[key] = { ...draws().method1(), ball: ballFromDraw16(draws().next16()), space, at: now };
    }
    const wild = reconcileWild(cur.wild, working, minute, (spaceKey) => {
      const result = draws().method1();
      return { ...result, draw16: draws().next16(), spaceKey };
    });
    const liveKeys = new Set(live.keys());
    for (const t of terms) if (t.state === "live" && t.address) liveKeys.add(agentRollKey(t.address));
    const unavailable = new Set(machines().filter((m) => m.layout !== "ready").map((m) => m.name ?? null));
    const salt = cur.salt ?? (batch ? newRollSalt() : null);
    const next = pruneRolls(mergeRolls(cur, { salt, migrated: true, entries, wild }), liveKeys, unavailable);
    if (next !== cur) setShared(ROLLS_KEY, next);
    this.legacyState = null;
    this.skyTick(people, now, all);
    return people;
  }

  // Levels, for every space and in every pane mode: the overworld is not drawn in Max panes. Only the
  // Bar writes them, so a finished task counts once however many copies are shown.
  observeLevels(people, now = Date.now()) {
    if (this.demo || checking() || !people) return;
    const next = awardLevels(people, this.taskStatus, {
      levels: shared(LEVELS_KEY), evolving: shared(EVOLVING_KEY), animated: animPref(), now,
    });
    // The evolution goes first, so the first cast at the new level can keep the old form.
    if ("evolving" in next) setShared(EVOLVING_KEY, next.evolving);
    if (next.levels) setShared(LEVELS_KEY, next.levels);
  }

  skyEligible(now, people, all, summary) {
    if (this.demo || checking() || window()?.visible === false || shared(emu.EMU_KEY)?.terminal
      || sootopolisDemoPlaying(shared(SOOTOPOLIS_DEMO_KEY), this.ignoredDemoToken)) return false;
    all ??= spaces();
    const spaceId = this.activeSpaceId(all);
    const flyDestination = shared("herdrmon.flyDestination");
    if (flyDestination?.kind === "sootopolis" && (!flyDestination.spaceId || !spaceId || flyDestination.spaceId === spaceId)) return false;
    const flight = shared(SKY_FLIGHT_KEY), age = now - flight?.at;
    // A visible view can start near the end of the acceptance window and still gets the full flight.
    if (typeof flight?.token === "string" && age >= 0 && age < FLIGHT_MS + FLIGHT_START_WINDOW_MS) return false;

    let worldEligible = false;
    if (blockShown("world")) {
      const focusedAddress = focused()?.terminal ?? people.find((p) => p.focused && p.space === spaceId)?.address ?? null;
      const view = resolveWorldView({ regionCast: people, focusedAddress, spaceId, flyDestination, talk: subagentsStore.talk(now), now });
      const sceneMap = view.id !== "town";
      const interior = this.X.locations?.find((location) => location.key === view.locationKey)?.interior;
      const weatherAllowed = resolveWorldWeather(summary ?? weather(people), { ambientSootopolis: view.ambientSootopolis,
        frame: view, sceneMap, interior }).allowed;
      worldEligible = !sceneMap && weatherAllowed;
    }
    return worldEligible || blockShown("sanctuary");
  }

  skyTick(people, now = Date.now(), all) {
    if (this.demo || checking() || !this.rng) return;
    all ??= spaces();
    const summary = weather(people);
    const afterWork = afterWorkDue(shared(AFTER_WORK_KEY) === true, this.wasBusy, summary);
    this.wasBusy = summary.working > 0;
    const eligible = this.skyEligible(now, people, all, summary);
    this.sky = tickSky(this.sky, now, eligible, () => drawGapMs(this.rng.next16(now)));
    if (eligible && (this.sky.due || afterWork)) this.flySky({ now, all, people, summary, random: this.sky.due });
  }

  flySky({ now = Date.now(), all, people, summary, random = false } = {}) {
    if (this.demo || checking() || !this.rng) return;
    all ??= spaces();
    people ??= cast(this.X, { spaceList: all, now });
    summary ??= weather(people);
    if (!this.skyEligible(now, people, all, summary)) return;
    const cur = readRolls(shared(ROLLS_KEY));
    if (cur.salt == null) setShared(ROLLS_KEY, mergeRolls(cur, { salt: newRollSalt() }));
    const active = this.activeSpaceId(all);
    const spaceKey = spaceKeyOf(all.find((space) => active != null && space.id === active) ?? all.find((space) => space.active));
    setShared(SKY_FLIGHT_KEY, makeFlight({ now, ...this.rng.method1(now), spaceKey, weatherKind: summary.kind }));
    this.sky = random ? { lastAt: now, remainingMs: null } : cooldownSky(this.sky, now);
  }

  reportRng(announce = false) {
    if (this.demo || checking() || !this.rng) return;
    const at = Date.now(), all = spaces(), active = this.activeSpaceId(all);
    const spaceKey = spaceKeyOf(all.find((space) => active != null && space.id === active) ?? all.find((space) => space.active));
    const report = { ...this.rng.snapshot(at), tid: spaceKey ? trainerId(spaceKey) : null, at, announce };
    setShared(RNG_REPORT_KEY, report);
    if (announce && (!blockShown("world") || window()?.visible === false)) {
      notify({ title: "Herdrmon RNG", body: formatRngReport(report) });
    }
  }

  activeSpaceId(all = spaces()) {
    return focused()?.space ?? all.find((space) => space.active)?.id ?? null;
  }

  applyPanelChoice(choice) {
    if (!choice) {
      setPanelFull(false);
      if (blockShown("utility-panel")) run("layout.hide", { id: "utility-panel" });
      return;
    }
    if (paneMode() === "hidden") setPaneMode("split");
    run("layout.select", { stack: "utility-stack", child: panelChildId(choice, shared(PANEL_STYLE_KEY)) });
    if (!blockShown("utility-panel")) run("layout.show", { id: "utility-panel" });
  }

  syncPanels() {
    if (this.demo || checking()) return;
    const all = spaces();
    const spaceId = this.activeSpaceId();
    // A new space, or a new Files / Changes style while a panel is open, re-selects the panel.
    const style = readPanelStyle(shared(PANEL_STYLE_KEY)), restyled = this.panelStyle !== undefined && style !== this.panelStyle;
    this.panelStyle = style;
    if (spaceId && (spaceId !== this.panelSpace || restyled)) {
      this.panelSpace = spaceId;
      this.applyPanelChoice(panelChoice(readPanelState(shared(PANEL_STATE_KEY)), spaceId));
    }
    if (machines().every((machine) => machine.layout !== "loading")) {
      const before = readPanelState(shared(PANEL_STATE_KEY));
      const live = new Set(all.map((space) => space.id));
      const spacesNext = Object.fromEntries(Object.entries(before.spaces).filter(([id]) => live.has(id)));
      const after = { version: 1, spaces: spacesNext };
      if (JSON.stringify(after) !== JSON.stringify(before)) setShared(PANEL_STATE_KEY, after);
    }
  }

  togglePanel(choice) {
    if (this.demo || checking()) return;
    const all = spaces();
    const spaceId = this.activeSpaceId();
    if (!spaceId) return;
    const liveIds = machines().every((machine) => machine.layout !== "loading") ? all.map((space) => space.id) : undefined;
    const state = togglePanelChoice(readPanelState(shared(PANEL_STATE_KEY)), spaceId, choice, liveIds);
    setShared(PANEL_STATE_KEY, state);
    this.panelSpace = spaceId;
    this.applyPanelChoice(panelChoice(state, spaceId));
  }

  command(c, cx) {
    if (checking() || (this.demo && (!this.demoCapture || !isCaptureCommand(c)))) return;
    const ix = this.index, X = this.X;
    if (c === "rng") return this.reportRng(true);
    if (c === "rayquaza") return this.flySky();
    if (c === "frame") setShared("herdrmon.frame", (X.frameN() % 20) + 1);
    if (c === "animations") return setAnimPref(!animPref());
    if (c === "sfx") return setShared("herdrmon.sfx", shared("herdrmon.sfx") !== true);
    if (c === "net") return setShared("herdrmon.net", !netEnabled());
    if (c === "trainer") return setShared("herdrmon.trainerGender", shared("herdrmon.trainerGender") === "may" ? "brendan" : "may");
    if (c === "trainer_color") {
      const cur = colorway(shared("herdrmon.trainerColor")).key;
      const i = COLORWAY_KEYS.indexOf(cur);
      return setShared("herdrmon.trainerColor", COLORWAY_KEYS[(i + 1) % COLORWAY_KEYS.length]);
    }
    if (c === "sort") {
      const cur = shared("herdrmon.sort") ?? "manual";
      const i = Math.max(0, SPACE_SORTS.findIndex((s) => s.key === cur));
      return setShared("herdrmon.sort", SPACE_SORTS[(i + 1) % SPACE_SORTS.length].key);
    }
    if (c === "overworld") return setPaneMode(paneMode() === "hidden" ? "split" : "hidden");
    if (c === "panes") return cyclePaneMode();
    if (c === "files" || c === "changes") return this.togglePanel(c);
    if (c === "panel_full") return setPanelFull(!panelFull());
    if (c === "blocked") {
      const waiting = cast(X, { demo: this.demo }).filter((p) => p.kind === "agent" && p.status === "blocked");
      if (!waiting.length) return;
      const curIdx = waiting.findIndex((p) => p.focused);
      const next = waiting[(curIdx + 1) % waiting.length];
      return run("agent.focus", { terminal: next.address });
    }
    if (c === "tabs") {
      const all = this.demo ? demoSpaces(X).all : spaces();
      const fs = focused();
      const s = all.find((x) => x.id === fs?.space) ?? all.find((x) => x.active);
      return this.openTabs(s?.id);
    }
    if (c === "keys") return this.keyList();
    if (c === "fly") return this.openFly();
    if (c === "sanctuary") return this.openSanctuary();
    if (c === "sanctuary_space") return toggleSanctuarySpace(X, cx);
    if (c === "sprites") return this.openSprites();
    if (c === "fonts") return this.openFonts();
    if (c === "options") return this.openOptions();
    if (c.startsWith("options:")) return this.openOptions(c.slice(8));
    if (c === "emulator") return emu.openEmulatorLauncher(X, { demo: this.demo });
    if (c.startsWith("play_rom:")) return emu.launchRom(X, c.slice(9), { cx });
    if (c.startsWith("play_rom_muted:")) return emu.launchRom(X, c.slice(15), { mute: true, cx });
    if (c.startsWith("play_rom_tab_muted:")) return emu.launchRom(X, c.slice(19), { mode: "tab", mute: true, cx });
    if (c === "emu_mute") return emu.sendCtrl("toggle_mute");
    if (c === "emu_save") return emu.sendCtrl("save:1");
    if (c === "emu_load") return emu.sendCtrl("load:1");
    if (c === "emu_stop") return emu.stopEmulator(X);
    if (!ix) return;
    if (c === "play") music.toggle(ix);
    else if (c === "next") music.skip(ix, 1);
    else if (c === "prev") music.skip(ix, -1);
    else if (c === "stop") music.pause(ix);
    else if (c === "tracks") this.openTracks();
    else if (c === "volume_up") music.setVolume(ix, music.position(ix).vol + 10, cx);
    else if (c === "volume_down") music.setVolume(ix, music.position(ix).vol - 10, cx);
    else if (c === "mute") music.toggleMute(ix);
    else if (c === "theme") {
      const s = spaces().find((x) => x.id === focused()?.space) ?? spaces().find((x) => x.active);
      const t = towns(X, spaces(), gitStore.snapshot())[s?.id], n = t && X.soundtrack.towns[t.key];
      const idx = music.trackIndex(ix, n);
      if (idx >= 0) music.play(ix, idx);
    }
  }

  openFly() {
    const b = this.signBounds;
    const at = b ? { x: Math.round(b.x), y: Math.round(b.y + b.height + 4) } : undefined;
    toggleOverlay("fly", () => ({ mod: "herdrmon", props: { role: "fly", edition: this.X.key, demo: this.demo }, kind: "popup", width: 660, height: 480, ...(at ? { at } : {}) }));
  }

  openTracks() {
    const b = this.optionsBounds;
    const at = b ? { x: Math.max(8, Math.round(b.x + b.width - 380)), y: Math.round(b.y + b.height + 4) } : undefined;
    toggleOverlay("tracks", () => ({ mod: "herdrmon", props: { role: "tracks", edition: this.X.key }, kind: "popup", width: 380, height: 550, ...(at ? { at } : {}) }));
  }

  openOptions(section) {
    const b = this.optionsBounds;
    const at = b ? { x: Math.max(8, Math.round(b.x + b.width - 440)), y: Math.round(b.y + b.height + 4) } : undefined;
    toggleOverlay("options", () => {
      this.reportRng();
      return { mod: "herdrmon", props: { role: "options", edition: this.X.key, demo: this.demo, ...(section ? { section } : {}) }, kind: "popup", width: 440, height: 420, ...(at ? { at } : {}) };
    });
  }

  openTabs(spaceId) {
    const b = this.tabsMoreBounds;
    const at = b ? { x: Math.max(8, Math.round(b.x)), y: Math.round(b.y + b.height + 4) } : undefined;
    toggleOverlay("tabs", () => ({ mod: "herdrmon", props: { role: "tabs", edition: this.X.key, spaceId, demo: this.demo }, kind: "popup", width: 340, height: 380, ...(at ? { at } : {}) }));
  }

  keyList() { toggleOverlay("keys", () => ({ mod: "herdrmon", props: { role: "keys", edition: this.X.key }, kind: "dialog", width: 900, height: 640 })); }

  openSanctuary() { toggleOverlay("sanctuary", () => ({ mod: "herdrmon", props: { role: "sanctuary", edition: this.X.key, demo: this.demo, demoView: this.demo ? this.demoView : null }, kind: "dialog", width: 900, height: 580 })); }

  openSprites() { toggleOverlay("sprites", () => ({ mod: "herdrmon", props: { role: "sprites", edition: this.X.key, demo: this.demo }, kind: "dialog", width: 860, height: 560 })); }

  openFonts() { toggleOverlay("fonts", () => ({ mod: "herdrmon", props: { role: "fonts", edition: this.X.key }, kind: "dialog", width: 820, height: 540 })); }

  // Leaving the layout or quitting Herdr stops the music and emulator (both live in herdr-core).
  async close() {
    this.unsub?.(); this.unsubSubs?.();
    if (!this.demo && !checking()) { await music.stop(); await emu.stopEmulator(this.X); }
  }

  render() {
    const X = this.X, fs = this.demo ? null : focused(), all = this.demo ? [] : effectiveSpaces(), ps = this.demo ? [] : panes();
    const shown = this.demo
      ? demoSpaces(X).all.find((s) => s.active)
      : (all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active));
    const town = this.demo ? demoTown(X) : towns(X, all, gitStore.snapshot(), ps)[shown?.id] ?? X.towns[0];
    const now = Date.now(), list = cast(X, { demo: this.demo, now }), w = weather(list);
    const flyDest = this.demo ? null : shared("herdrmon.flyDestination");
    const worldView = this.demo ? null : resolveWorldView({
      regionCast: list,
      focusedAddress: fs?.terminal ?? list.find((p) => p.focused)?.address ?? null,
      spaceId: shown?.id ?? null,
      flyDestination: flyDest,
      talk: subagentsStore.talk(now),
      now,
    });
    const signTown = worldView?.ambientSootopolis
      ? { name: HOENN_MAP.destinations.sootopolis.name, sub: null }
      : worldView?.id === "legends"
        ? { name: "SOOTOPOLIS · LEGENDS", sub: null }
        : town;
    const waiting = list.filter((p) => p.kind === "agent" && p.status === "blocked");
    const d = new Date(), clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const n = X.frameN(), anim = animOn();
    const activePanel = this.demo ? null : panelChoice(readPanelState(shared(PANEL_STATE_KEY)), shown?.id);
    const panelOpen = !this.demo && blockShown("utility-panel");
    const panelButtons = panelShortcutPresentation(shared(PANEL_SHORTCUTS_KEY), {
      width: this.barW,
      active: panelOpen ? activePanel : null,
    });
    const waitChip = () => {
      const el = div().id("hm-wait").px(6).py(1).bg(P.blocked).border(2).border_color(P.line).cursor_pointer()
        .on_mouse_down("left", stop)
        .on_click(() => {
          ackBlockedAgent(waiting[0]);
          run("agent.focus", { terminal: waiting[0].address });
        })
        .child(txt(`${waiting.length} need${waiting.length > 1 ? "" : "s"} you!`, { size: 14, color: P.paper, shadow: P.line }));
      return anim ? el.loop("opacity", { from: 0.55, to: 1, period: 900 }) : el;
    };
    const wInfo = window();
    const ui = uiFont();
    const macTraffic = wInfo?.platform === "macos" && wInfo?.titlebar === "none" && !wInfo?.fullscreen;
    const leftPad = !blockShown("party") && macTraffic ? 84 : 6;
    return div().id("hm-bar").size_full().flex().items_center().gap(8).pl(leftPad).pr(10).bg(P.versionLo)
      .on_mouse_up("left", (_e, cx) => {
        if (this.tabPressed) { this.tabPressed = null; this.tabDropSlot = null; cx.notify(); }
      })
      .on_size_change((s, cx) => {
        if (Math.abs(this.barW - s.width) > 4) { this.barW = s.width; cx.notify(); }
      })
      .child(div().id("hm-sign").flex_none().relative().h_full().py(0).cursor_pointer()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.signBounds = e.bounds ?? null; if (!this.demo) armOverlayToggle("fly"); })
        .on_click(() => { if (!this.demo) this.openFly(); })
        .tooltip("Town Map · Fly")
        .child(div().relative().h_full().flex().items_center().px(frameT() + 6).children(frame(X, n))
          .child(div().relative().flex().items_center().gap(8)
            .child(txt(`${signTown.name}${signTown.sub ? ` › ${upper(signTown.sub)}` : ""}`, { size: 16 })))))
      .child(this.tabsStrip(shown, list, ps))
      .when(panelButtons.files.visible, (e) => e.child(knob("hm-panel-files", panelButtons.files.compact ? "F" : "Files", () => this.togglePanel("files"), {
        active: panelOpen && activePanel === "files",
        tip: "Files · browse the current space (directory scans may continue after first open)",
      })))
      .when(panelButtons.changes.visible, (e) => e.child(knob("hm-panel-changes", panelButtons.changes.compact ? "Δ" : "Changes", () => this.togglePanel("changes"), {
        active: panelOpen && activePanel === "changes",
        tip: "Changes · review, stage, and commit (actions can modify Git state)",
      })))
      .when(this.barW >= 1100 && !!w.text, (e) => e.child(txt(w.text, { size: 14, color: w.kind === "rain" ? "#a8d0ff" : "#ffd070", shadow: P.line })))
      .when(waiting.length > 0, (e) => e.child(waitChip()))
      .when(!this.demo && !!shared(emu.EMU_KEY)?.terminal, (e) => {
        const curEmu = shared(emu.EMU_KEY);
        return e.child(knob("hm-emu-pill", `${curEmu.muted ? "🔇" : "▶"} ${curEmu.system || "ROM"}`, () => emu.openEmulatorLauncher(X), {
          tip: `Playing ${curEmu.name ?? "ROM"} · click to switch or stop`,
          onMouseDown: () => armOverlayToggle("emulator"),
        }));
      })
      .child(div().id("hm-working").flex_none().px(7).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .cursor_pointer().hover((s) => s.bg(P.sea).border_color(P.gold))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); armOverlayToggle("sanctuary"); })
        .on_click(() => this.openSanctuary())
        .tooltip(normalizeGlobalView(this.demo ? null : shared(GLOBAL_VIEW_KEY)) === "pc"
          ? "Open the PC Boxes (all live agents across spaces)"
          : "Open Pokémon Sanctuary (all live agents across spaces)")
        .child(div().flex().items_center().gap(5).font_family(ui).text_size(uiSz(13)).text_color(P.paper)
          .child(div().w(7).h(7).rounded(4).flex_none().bg(w.working > 0 ? P.working : P.shade))
          .child(this.barW < 900 ? String(w.working) : `${w.working} working`)))
      .when(this.barW >= 1250 && !this.demo && this.loaded && !this.index, (e) => e.child(div().id("hm-no-music").flex_none().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .cursor_pointer().hover((s) => s.bg(P.sea))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.optionsBounds = e.bounds ?? null; armOverlayToggle("tracks"); })
        .on_click(() => this.openTracks())
        .tooltip("No soundtrack indexed — see README (Music) or click for install commands")
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#a8c0d8").child("♪ no soundtrack: see README"))))
      .when(this.barW >= 1000, (e) => e.child(txt(clock, { size: 16, color: P.paper, shadow: P.line })))
      .child(div().id("hm-options").flex_none().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .cursor_pointer().hover((s) => s.bg(P.sea))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.optionsBounds = e.bounds ?? null; armOverlayToggle("options"); })
        .on_click(() => this.openOptions())
        .tooltip("Herdrmon settings (Soundtrack, Sprites, Fonts, Animations, PRs, Frame, Keys)")
        .child(div().flex().items_center().gap(4).font_family(ui).text_size(uiSz(13)).text_color(P.paper)
          .child("Herdrmon")
          .child(chevron(false, { size: 14, color: P.shade }))))
      .when(this.barW >= 1000, (e) => e.child(knob("hm-settings", "Settings", () => run("app.settings", {}), { tip: "Open Herdr settings" })));
  }

  tabsStrip(shown, list, ps = []) {
    const ui = uiFont();
    const tabs = shown?.tabs ?? [];
    const statusColor = { blocked: P.blocked, working: P.working, done: P.done };
    const metas = tabs.map((t, idx) => tabMeta(t, idx, list, ps));
    const availW = this.tabsW ?? Math.max(120, this.barW - 560);
    const plan = planBarTabs({
      tabs,
      availW,
      fontPx: uiSz(12.5),
      titles: metas.map((m) => m.title),
      dots: metas.map((m) => statusColor[m.status] ?? null),
    });

    const canDrag = !this.demo && !plan.dropdown && tabs.length > 1;
    const anim = animOn();
    const dropSlot = canDrag && this.tabPressed && this.tabDropSlot !== null ? this.tabDropSlot : null;
    const renderSlot = (slotIdx) => {
      const activeSlot = dropSlot === slotIdx;
      const baseW = slotIdx === 0 || slotIdx === plan.visible.length ? 4 : 6;
      const slotEl = div().id(`hm-tab-slot-${slotIdx}`).flex_none().h(26).w(activeSlot ? 20 : baseW)
        .flex().items_center().justify_center()
        .on_mouse_move((_e, cx) => {
          if (!this.tabPressed || !canDrag) return;
          const drop = resolveTabSlotDrop(tabs, this.tabPressed, slotIdx);
          const next = drop ? drop.slot : null;
          if (this.tabDropSlot !== next) { this.tabDropSlot = next; cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => {
          const from = this.tabPressed, slot = this.tabDropSlot;
          this.tabPressed = null; this.tabDropSlot = null;
          const moved = canDrag && from && slot !== null ? resolveTabSlotDrop(tabs, from, slot) : null;
          if (moved) run("tab.move", { id: moved.id, index: moved.index });
          cx.notify();
        })
        .when(activeSlot, (e) => e.child(div().w(4).h(26).rounded(2).bg("#ffe858").border(1).border_color(P.line)));
      return anim ? slotEl.transition("width", { duration: 130, easing: "ease-out" }) : slotEl;
    };

    const rowChildren = [];
    for (let i = 0; i < plan.visible.length; i++) {
      rowChildren.push(renderSlot(i));
      const t = plan.visible[i];
      const idx = tabs.indexOf(t);
      const active = !!t.active;
      const meta = metas[idx];
      const dot = statusColor[meta.status] ?? null;
      const label = clip(meta.title, plan.clipLen);

      rowChildren.push(div().id(`hm-tab-${t.id}`).flex_none().flex().items_center().gap(5).px(7).py(2).rounded(4).cursor_pointer()
        .bg(active ? P.seaHi : P.seaLo)
        .border(2).border_color(active ? P.gold : P.line)
        .hover((s) => s.bg(active ? P.seaHi : P.sea))
        .when(canDrag && this.tabPressed === t.id && dropSlot !== null, (e) => e.opacity(0.45))
        .tooltip(meta.tooltip)
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation();
          this.tabPressed = t.id;
          this.tabDropSlot = null;
        })
        .on_mouse_move((_e, cx) => {
          if (!this.tabPressed || !canDrag) return;
          const drop = resolveTabDrop(tabs, this.tabPressed, t.id);
          const next = drop ? drop.slot : null;
          if (this.tabDropSlot !== next) { this.tabDropSlot = next; cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => {
          const from = this.tabPressed, slot = this.tabDropSlot;
          this.tabPressed = null; this.tabDropSlot = null;
          const moved = canDrag && from && slot !== null ? resolveTabSlotDrop(tabs, from, slot) : null;
          if (moved) {
            run("tab.move", { id: moved.id, index: moved.index });
          } else if (from === t.id && !this.demo) {
            run("tab.select", { id: t.id });
          }
          cx.notify();
        })
        .child(svg(meta.icon).size(12).flex_none().text_color(active ? P.gold : "#9ec4ea"))
        .when(!!dot, (e) => e.child(div().w(6).h(6).rounded(3).flex_none().bg(dot)))
        .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(active ? P.paper : "#c8dcf0").child(label))
        .when(tabs.length > 1, (e) => e.child(div().id(`hm-tab-x-${t.id}`).flex_none().px(2).rounded(2)
          .font_family(ui).text_size(uiSz(11)).text_color(active ? "#d8ecff" : "#88a8c8")
          .hover((s) => s.text_color(P.blocked))
          .on_mouse_down("left", stop)
          .on_mouse_up("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); if (!this.demo) run("tab.close", { id: t.id }); })
          .child("×"))));
    }
    if (plan.visible.length > 0) rowChildren.push(renderSlot(plan.visible.length));

    return div().id("hm-tabs").flex_1().min_w(0).flex().items_center().gap(4).overflow_hidden()
      .on_size_change((s, cx) => {
        if (Math.abs((this.tabsW ?? -1) - s.width) > 2) { this.tabsW = s.width; cx.notify(); }
      })
      .child(div().id("hm-tabs-row").min_w(0).py(2).flex().items_center()
        .children(rowChildren))
      .when(plan.dropdown, (e) => e.child(div().id("hm-tabs-more").flex_none().px(plan.compactMore ? 5 : 7).py(2).rounded(4).cursor_pointer()
        .bg(P.seaLo).border(2).border_color(P.line)
        .hover((s) => s.bg(P.sea))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.tabsMoreBounds = e.bounds ?? null; armOverlayToggle("tabs"); })
        .tooltip(`All ${tabs.length} tabs in this space`)
        .on_click(() => this.openTabs(shown?.id))
        .child(div().flex().items_center().gap(3).font_family(ui).text_size(uiSz(12)).text_color(P.gold)
          .child(plan.compactMore ? String(tabs.length) : `Tabs (${tabs.length})`)
          .child(chevron(false, { size: 13, color: P.paper })))))
      .when(!!shown, (e) => e.child(div().id("hm-tab-new").flex_none().px(6).py(2).rounded(4).cursor_pointer()
        .bg(P.seaLo).border(2).border_color(P.line)
        .hover((s) => s.bg(P.sea))
        .on_mouse_down("left", stop)
        .tooltip("New tab")
        .on_click(() => { if (!this.demo) run("tab.new", { space: shown.id }); })
        .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child("+"))));
  }
}
