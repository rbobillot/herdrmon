// Herdrmon settings dropdown popup (opened from the top bar's "Herdrmon ▾" button).
// Groups Soundtrack (current track + transport/volume + full list), Agent sprites,
// Animations toggle, Window frame selector, and Key bindings in one menu.

import { div } from "gpui-kit";
import { checking, closeOverlay, focused, openOverlay, props, run, setShared, shared, spaces } from "herdr";
import { P, animPref, blockShown, clip, copyText, icon, paneMode, setAnimPref, setPaneMode, txt, uiFont, uiSize, uiSz, upper, walker } from "./kit.js";
import { COLORWAYS, COLORWAY_KEYS, colorway, needsCompactColorPicker } from "./appearance.js";
import { EVO_DEMO_KEY } from "./evolution.js";
import { SOOTOPOLIS_DEMO_KEY } from "./demo-scenes.js";
import { netEnabled } from "./git.js";
import { HOOKS_HELP, WORKTREES_KEY, agentHookState, agentLabel, installedHookAgents, loadHookAgents, setAgentsConnected, setWorktrees, worktreesEnabled } from "./agent-policy.js";
import { PANEL_SHORTCUTS_KEY, PANEL_STYLES, PANEL_STYLE_KEY, readPanelShortcuts, readPanelStyle, setPanelShortcut } from "./panels.js";
import { GLOBAL_VIEWS, GLOBAL_VIEW_KEY, normalizeGlobalView } from "./pc-model.js";
import { shinyOdds } from "./model.js";
import { AFTER_WORK_KEY } from "./rayquaza.js";
import { RNG_REPORT_KEY, formatRngPosition, formatTrainerId, spaceKeyOf } from "./rolls.js";
import { SPACE_SORTS } from "./spaces.js";
import { OPTION_SECTIONS } from "./settings-model.js";
import { SHINY_ODDS, trainerId } from "./shiny.js";
import * as music from "./music.js";
import * as emu from "./emu.js";

const stop = (_e, cx) => cx.stop_propagation();
const SHINY_PRESETS = [
  { odds: SHINY_ODDS, label: "1/128" },
  { odds: 8192, label: "Emerald 1/8192" },
  { odds: 0, label: "Off" },
];
const RNG_TIP = "Emerald starts at seed 0x0 and advances at 60 Hz plus draws. Click here or run herdrmon.rng to sample the live frame and seed, then time a new pane's appearance.";
const DEMO_RNG = { tid: 0, frame: 0, seed: 0 };

export default class Options {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.section = OPTION_SECTIONS.some(({ id }) => id === pr?.section) ? pr.section : "look";
    this.index = null;
    this.loaded = false;
    this.track = -1;
    this.focus = cx.focus_handle();
    this.focus.focus();
    if (!this.demo && !checking()) {
      cx.spawn(async (cx) => { await loadHookAgents(); cx.notify(); });
      cx.spawn(async (cx) => {
        this.index = await music.loadIndex(X.key);
        this.loaded = true;
        await music.sync(this.index);
        cx.notify();
      });
      cx.timer.every(1000, (cx) => {
        if (!this.index) return;
        const n = music.position(this.index).n;
        if (n !== this.track) { this.track = n; cx.notify(); }
      });
    }
  }

  setPreference(key, value) {
    if (this.demo || checking()) return;
    if (key === "herdrmon.animations") setAnimPref(value);
    else if (key === WORKTREES_KEY) setWorktrees(value);
    else setShared(key, value);
  }

  trainerCard() {
    const ui = uiFont(), staticCard = this.demo || checking();
    const all = staticCard ? [] : spaces(), active = staticCard ? null : focused()?.space;
    const key = spaceKeyOf(all.find((space) => active != null && space.id === active) ?? all.find((space) => space.active));
    const tid = staticCard ? DEMO_RNG.tid : key ? trainerId(key) : null;
    const report = staticCard ? DEMO_RNG : shared(RNG_REPORT_KEY);
    return div().id("hm-opt-trainer-card").flex().items_center().justify_between().gap(8).px(10).py(6).bg(P.sea)
      .when(!staticCard, (e) => e.cursor_pointer().hover((s) => s.bg(P.seaHi)).on_click(() => run("herdrmon.rng", {})))
      .tooltip(RNG_TIP)
      .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child("Trainer Card"))
      .child(div().flex().flex_col().items_end().font_family(ui).text_size(uiSz(11)).text_color(P.gold)
        .child(div().child(formatTrainerId(tid)))
        .child(div().text_color("#d4e8fc").child(report ? formatRngPosition(report) : "Run herdrmon.rng to sample")));
  }

  openTracks() {
    if (this.demo || checking()) return;
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "tracks", edition: this.X.key }, kind: "popup", width: 380, height: 550 });
  }

  openSprites() {
    if (this.demo || checking()) return;
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "sprites", edition: this.X.key }, kind: "dialog", width: 860, height: 560 });
  }

  openFonts() {
    if (this.demo || checking()) return;
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "fonts", edition: this.X.key }, kind: "dialog", width: 820, height: 540 });
  }

  openKeys() {
    if (this.demo || checking()) return;
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "keys", edition: this.X.key }, kind: "dialog", width: 900, height: 640 });
  }

  openEmulator() {
    if (this.demo || checking()) return;
    const id = props()?.overlay;
    closeOverlay(id);
    emu.openEmulatorLauncher(this.X);
  }

  startSootopolisDemo() {
    if (this.demo || checking()) return;
    const cur = shared(SOOTOPOLIS_DEMO_KEY), evolution = shared(EVO_DEMO_KEY);
    const restorePaneMode = cur?.restorePaneMode ?? evolution?.restorePaneMode ?? (!blockShown("world") && paneMode() === "maximized" ? "maximized" : null);
    if (!blockShown("world") && paneMode() === "maximized") setPaneMode("split");
    setShared(SOOTOPOLIS_DEMO_KEY, {
      action: "play",
      token: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      restorePaneMode,
    });
    if (evolution) setShared(EVO_DEMO_KEY, null);
    closeOverlay(props()?.overlay);
  }

  startEvolutionDemo() {
    if (this.demo || checking()) return;
    const cur = shared(EVO_DEMO_KEY), sootopolis = shared(SOOTOPOLIS_DEMO_KEY);
    const maximized = !blockShown("world") && paneMode() === "maximized";
    const restorePaneMode = cur?.restorePaneMode ?? sootopolis?.restorePaneMode ?? (maximized ? "maximized" : null);
    if (maximized) setPaneMode("split");
    setShared(EVO_DEMO_KEY, { action: "play", token: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, restorePaneMode });
    closeOverlay(props()?.overlay);
  }

  stopSootopolisDemo() {
    if (this.demo || checking()) return;
    const cur = shared("herdrmon.sootopolisDemo");
    if (cur?.restorePaneMode) setPaneMode(cur.restorePaneMode);
    setShared("herdrmon.sootopolisDemo", null);
  }

  render() {
    const X = this.X;
    const ui = uiFont();
    if (checking()) {
      const checkRow = (id, label, value) => div().id(id).flex().items_center().justify_between().px(10).py(6).bg(P.sea)
        .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child(label))
        .child(div().px(6).py(1).rounded(3).border(1).border_color(P.line).bg(P.seaLo)
          .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.gold).child(value)));
      return div().id("hm-options-menu").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().px(10).py(5).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("HERDRMON SETTINGS", { size: 13, color: P.paper, shadow: P.line })))
        .child(div().id("hm-opt-music-empty").px(10).py(6).bg(P.sea)
          .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child("Soundtrack · No soundtrack")))
        .when(this.section === "tools", (e) => e.child(this.trainerCard())
          .child(checkRow("hm-opt-ray-after-work", "Rayquaza after work", "Off")))
        .child(checkRow("hm-opt-net", "PRs & git fetch", "Off"))
        .child(checkRow("hm-opt-frame", "Window frame", "1 / 20"));
    }
    const n = X.frameN?.() ?? 1;
    const pref = animPref();
    const sfxOn = shared("herdrmon.sfx") === true;
    const netOn = netEnabled();
    const worktreesOn = worktreesEnabled();
    const hookAgents = this.demo ? null : installedHookAgents();
    const noHooks = Array.isArray(hookAgents) && hookAgents.length === 0;
    const hooks = agentHookState();
    const connected = !noHooks && Array.isArray(hookAgents);
    const toggleAgents = (cx) => {
      if (this.demo || checking() || this.connecting) return;
      this.connecting = true;
      cx.notify();
      cx.spawn(async (cx) => {
        await setAgentsConnected(!connected);
        this.connecting = false;
        cx.notify();
      });
    };
    const agentNames = (hookAgents ?? []).map(agentLabel).join(", ");
    const agentsNote = connected
      ? [`Connected: ${agentNames}. Herdrmon shows what they and their helpers are doing. Restart agents that were already open.`,
        ...hooks.pending.map(({ agent, hint }) => `${agentLabel(agent)}: ${hint}`)].join("\n")
      : hooks.available || this.demo
        ? "Off. Turn it on so Herdrmon can show your agents' helpers and pass them the worktree rule below."
        : "Run the Herdrmon installer once to add this.";
    const panelShortcuts = readPanelShortcuts(shared(PANEL_SHORTCUTS_KEY));
    const gender = shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
    const currentTrainerColor = colorway(shared("herdrmon.trainerColor"));
    const trainerColor = currentTrainerColor.key;
    const TRAINER_COLORS = COLORWAY_KEYS.map((key) => COLORWAYS[key]);
    const compactColorPicker = needsCompactColorPicker(uiSize());
    const stepTrainerColor = (delta = 1) => {
      const idx = TRAINER_COLORS.findIndex((x) => x.key === trainerColor);
      this.setPreference("herdrmon.trainerColor", TRAINER_COLORS[(idx + delta + TRAINER_COLORS.length) % TRAINER_COLORS.length].key);
    };
    const sortKey = shared("herdrmon.sort") ?? "manual";
    const sortIdx = Math.max(0, SPACE_SORTS.findIndex((s) => s.key === sortKey));
    const sortCur = SPACE_SORTS[sortIdx];
    const stepSort = (delta) => this.setPreference("herdrmon.sort", SPACE_SORTS[(sortIdx + delta + SPACE_SORTS.length) % SPACE_SORTS.length].key);
    const PANE_MODES = [
      { key: "hidden", label: "Hidden", tip: "Hide terminal panes (overworld only)" },
      { key: "split", label: "Split", tip: "Show terminal panes and overworld together" },
      { key: "maximized", label: "Max", tip: "Maximize terminal panes (hide overworld)" },
    ];
    const curPaneMode = paneMode();
    const panelStyle = readPanelStyle(shared(PANEL_STYLE_KEY));
    const globalView = normalizeGlobalView(shared(GLOBAL_VIEW_KEY));
    const stepPanelStyle = () => {
      const i = PANEL_STYLES.findIndex(({ key }) => key === panelStyle);
      this.setPreference(PANEL_STYLE_KEY, PANEL_STYLES[(i + 1) % PANEL_STYLES.length].key);
    };
    const stepPaneMode = () => {
      if (this.demo || checking()) return;
      const idx = PANE_MODES.findIndex((m) => m.key === curPaneMode);
      setPaneMode(PANE_MODES[(idx + 1) % PANE_MODES.length].key);
    };
    const pill = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id)
      .px(6).py(1).rounded(3).border(1).border_color(active ? P.gold : P.line).cursor_pointer()
      .bg(active ? P.pick : P.seaLo)
      .hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(11)).text_color(active ? P.line : P.paper).child(label));

    const row = (id, label, right, onClick) => div().id(id)
      .flex().items_center().justify_between().gap(8).px(10).py(6).cursor_pointer()
      .bg(P.sea).hover((s) => s.bg(P.seaHi))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child(label))
      .when(!!right, (e) => e.child(right));

    const trainerPill = (key, label) => {
      const sprite = X.art.walkers[`${key}_${trainerColor}`] ? `${key}_${trainerColor}` : `${key}_green`;
      const preview = walker(X, sprite, "down", false, `hm-opt-tr-${key}-preview`, 1);
      return div().id(`hm-opt-tr-${key}`)
        .w(38).h(38).flex().items_center().justify_center().rounded(4).border(1)
        .border_color(gender === key ? P.gold : P.line).cursor_pointer()
        .bg(gender === key ? P.pick : P.seaLo)
        .hover((s) => s.bg(gender === key ? P.pick : P.seaHi).border_color(P.gold))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.trainerGender", key); })
        .tooltip(label)
        .child(preview);
    };

    const colorChoice = (tc) => div().id(`hm-opt-tc-${tc.key}`)
      .flex().items_center().gap(4).px(6).py(1).rounded(3).border(1)
      .border_color(trainerColor === tc.key ? P.gold : P.line).cursor_pointer()
      .bg(trainerColor === tc.key ? P.pick : P.seaLo)
      .hover((s) => s.bg(trainerColor === tc.key ? P.pick : P.seaHi).border_color(P.gold))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.trainerColor", tc.key); })
      .child(div().w(7).h(7).rounded(4).bg(tc.bright).border(1).border_color(P.line))
      .child(div().font_family(ui).text_size(uiSz(11)).text_color(trainerColor === tc.key ? P.line : P.paper).child(tc.label));

    const gameColorControls = compactColorPicker
      ? div().flex().items_center().gap(3)
        .child(pill("hm-opt-tc-prev", "◂", (_e, cx) => { cx.stop_propagation(); stepTrainerColor(-1); }, { tip: "Previous game color" }))
        .child(div().id("hm-opt-tc-current").flex().items_center().gap(4).px(6).py(1).rounded(3)
          .bg(P.seaLo).border(1).border_color(P.gold)
          .child(div().w(7).h(7).rounded(4).bg(currentTrainerColor.bright).border(1).border_color(P.line))
          .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child(currentTrainerColor.label)))
        .child(pill("hm-opt-tc-next", "▸", (_e, cx) => { cx.stop_propagation(); stepTrainerColor(1); }, { tip: "Next game color" }))
      : div().flex().items_center().gap(3).children(TRAINER_COLORS.map(colorChoice));

    const musicBlock = () => {
      const ix = this.index;
      if (!ix) {
        return div().id("hm-opt-music-empty").px(10).py(6).bg(P.sea).flex().items_center().justify_between().gap(8)
          .when(this.loaded, (e) => e.cursor_pointer().hover((s) => s.bg(P.seaHi)).on_click(() => this.openTracks())
            .tooltip("Click to see how to add your soundtrack (single file, --tracks, or folder)"))
          .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child("Soundtrack"))
          .child(div().font_family(ui).text_size(uiSz(11)).text_color(this.loaded ? P.gold : "#a8c0d8")
            .child(this.loaded ? "No soundtrack: see README ›" : "Loading…"));
      }
      const p = music.position(ix), t = ix.tracks[p.n];
      const muted = p.muted || p.vol === 0;
      const speaker = muted ? "🔇" : p.vol < 50 ? "🔈" : "🔊";
      return div().id("hm-opt-music").flex().flex_col().gap(5).px(10).py(6).bg(P.sea)
        .child(div().id("hm-opt-music-open").flex().items_center().justify_between().gap(6).cursor_pointer()
          .rounded(4).px(6).py(3).bg(P.seaLo).border(1).border_color("#4a88c8")
          .hover((s) => s.bg(P.seaHi).border_color(P.gold))
          .on_click(() => this.openTracks())
          .tooltip("Open full soundtrack list")
          .child(div().flex().items_center().gap(5).min_w(0).flex_1()
            .child(div().font_family(ui).text_size(uiSz(11)).text_color(p.playing ? P.gold : "#a8c0d8").child(p.playing ? "▶" : "⏸"))
            .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).truncate()
              .child(`${String(t.n).padStart(3, "0")} ${clip(upper(t.name), 22)}`)))
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.gold).flex_none().child("Tracks ›")))
        .child(div().flex().items_center().justify_between().gap(6)
          .child(div().flex().items_center().gap(3)
            .child(pill("hm-opt-tr-prev", "⏮", (e, cx) => { cx.stop_propagation(); music.skip(ix, -1); }, { tip: "Previous track" }))
            .child(pill("hm-opt-tr-play", p.playing ? "⏸" : "▶", (e, cx) => { cx.stop_propagation(); music.toggle(ix); }, { active: p.playing, tip: p.playing ? "Pause" : "Play" }))
            .child(pill("hm-opt-tr-next", "⏭", (e, cx) => { cx.stop_propagation(); music.skip(ix, 1); }, { tip: "Next track" })))
          .child(div().flex().items_center().gap(3)
            .child(pill("hm-opt-tr-mute", speaker, (e, cx) => { cx.stop_propagation(); music.toggleMute(ix); }, { tip: muted ? "Unmute" : "Mute" }))
            .child(pill("hm-opt-tr-vdown", "−", (e, c) => { c.stop_propagation(); music.setVolume(ix, p.vol - 10, c); }, { tip: "Volume down" }))
            .child(div().w(34).flex().justify_center().font_family(ui).text_size(uiSz(11)).text_color(muted ? "#88a8c8" : P.paper).child(`${p.vol}%`))
            .child(pill("hm-opt-tr-vup", "+", (e, c) => { c.stop_propagation(); music.setVolume(ix, p.vol + 10, c); }, { tip: "Volume up" }))));
    };

    const separator = () => div().h(1).bg(P.seaLo);
    const sectionTab = (section) => {
      const active = this.section === section.id;
      return div().id(`hm-opt-section-${section.id}`).flex_1().min_w(0)
        .flex().items_center().justify_center().gap(4).px(4).py(5)
        .bg(active ? P.pick : P.seaLo).border(1).border_color(active ? P.gold : P.line)
        .cursor_pointer().hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.section = section.id; cx.notify(); })
        .tooltip(section.description)
        .child(icon(X, section.species, false, `hm-opt-section-${section.id}-icon`, 0.5))
        .child(div().min_w(0).truncate().font_family(ui).text_size(uiSz(10.5))
          .text_color(active ? P.line : P.paper).child(section.label));
    };

    const sections = {
      look: [
        row("hm-opt-trainer", "Trainer",
          div().flex().items_center().gap(3)
            .child(trainerPill("brendan", "Brendan"))
            .child(trainerPill("may", "May")),
          () => this.setPreference("herdrmon.trainerGender", gender === "brendan" ? "may" : "brendan"))
          .tooltip("Player trainer in the overworld (Brendan or May)"),
        separator(),
        row("hm-opt-trainer-color", "Game color", gameColorControls, () => stepTrainerColor(1))
          .tooltip("Emerald, Ruby, or Sapphire colors for the trainer outfit and Herdrmon chrome"),
        separator(),
        row("hm-opt-sprites", "Agent sprites…",
          div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child("Gen 1–3 / custom"),
          () => this.openSprites()),
        separator(),
        row("hm-opt-fonts", "Fonts…",
          div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child("Region / Pixel / UI / Term"),
          () => this.openFonts()),
        separator(),
        row("hm-opt-frame", "Window frame",
          div().flex().items_center().gap(4)
            .child(pill("hm-opt-fr-prev", "◂", (_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.frame", ((n + 18) % 20) + 1); }))
            .child(div().w(48).flex().justify_center().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(`${n} / 20`))
            .child(pill("hm-opt-fr-next", "▸", (_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.frame", (n % 20) + 1); })),
          () => this.setPreference("herdrmon.frame", (n % 20) + 1)),
      ],
      work: [
        row("hm-opt-panes", "Panes",
          div().flex().items_center().gap(3)
            .children(PANE_MODES.map((m) => pill(`hm-opt-pane-${m.key}`, m.label, (_e, cx) => {
              cx.stop_propagation();
              if (!this.demo && !checking()) setPaneMode(m.key);
            }, { active: curPaneMode === m.key, tip: m.tip }))),
          stepPaneMode).tooltip("Terminal panes layout: Hidden (overworld only), Split (both), or Max (panes only)"),
        separator(),
        row("hm-opt-sort", "Sort spaces",
          div().flex().items_center().gap(4)
            .child(pill("hm-opt-sort-prev", "◂", (_e, cx) => { cx.stop_propagation(); stepSort(-1); }))
            .child(div().w(56).flex().justify_center().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(sortCur.label))
            .child(pill("hm-opt-sort-next", "▸", (_e, cx) => { cx.stop_propagation(); stepSort(1); })),
          () => stepSort(1)).tooltip("Order of spaces: Manual, Recent, Name, or Status (pinned always stay first)"),
        separator(),
        row("hm-opt-panel-shortcuts", "Top-bar panels",
          div().flex().items_center().gap(3)
            .child(pill("hm-opt-panel-files", "Files", (_e, cx) => {
              cx.stop_propagation();
              this.setPreference(PANEL_SHORTCUTS_KEY, setPanelShortcut(panelShortcuts, "files", !panelShortcuts.files));
            }, { active: panelShortcuts.files, tip: "Show Files in the top bar" }))
            .child(pill("hm-opt-panel-changes", "Changes", (_e, cx) => {
              cx.stop_propagation();
              this.setPreference(PANEL_SHORTCUTS_KEY, setPanelShortcut(panelShortcuts, "changes", !panelShortcuts.changes));
            }, { active: panelShortcuts.changes, tip: "Show Changes in the top bar" })),
          () => {}).tooltip("Optional shortcuts only; ctrl-shift-1/2 keep working when hidden"),
        // Their look only matters once a top-bar panel is on, so it sits right below them.
        ...(panelShortcuts.files || panelShortcuts.changes ? [
          separator(),
          row("hm-opt-panel-style", "Files & Changes",
            div().flex().items_center().gap(3)
              .children(PANEL_STYLES.map((style) => pill(`hm-opt-panel-style-${style.key}`, style.label, (_e, cx) => {
                cx.stop_propagation();
                this.setPreference(PANEL_STYLE_KEY, style.key);
              }, { active: panelStyle === style.key, tip: style.tip }))),
            stepPanelStyle).tooltip("How the Files and Changes panels look: Classic, a Bag list, or a whole Bag screen"),
        ] : []),
        separator(),
        row("hm-opt-global-view", "Global view",
          div().flex().items_center().gap(3)
            .children(GLOBAL_VIEWS.map((view) => pill(`hm-opt-global-view-${view.key}`, view.label, (_e, cx) => {
              cx.stop_propagation();
              this.setPreference(GLOBAL_VIEW_KEY, view.key);
            }, { active: globalView === view.key, tip: view.tip }))),
          () => this.setPreference(GLOBAL_VIEW_KEY, globalView === "pc" ? "sanctuary" : "pc"))
          .tooltip("What N working (ctrl-shift-v) opens: the Route 117 Sanctuary or the PC Boxes"),
        separator(),
        row("hm-opt-anim", "Animations",
          pill("hm-opt-anim-pill", pref ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.animations", !pref); }, { active: pref }),
          () => this.setPreference("herdrmon.animations", !pref)),
        separator(),
        row("hm-opt-net", "PRs & git fetch",
          pill("hm-opt-net-pill", netOn ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.net", !netOn); }, { active: netOn, tip: netOn ? "PR checks & git fetch enabled" : "PR checks & git fetch disabled" }),
          () => this.setPreference("herdrmon.net", !netOn)),
        separator(),
        row("hm-opt-agents", "Connect my agents",
          pill("hm-opt-agents-pill", this.connecting ? "…" : connected ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); toggleAgents(cx); },
            { active: connected, tip: connected ? "Remove Herdrmon's hooks from your agents" : "Add Herdrmon's hooks to the agents on this computer" }),
          (_e, cx) => toggleAgents(cx)),
        div().id("hm-opt-agents-note").px(10).pb(6).bg(P.sea)
          .child(copyText("hm-opt-agents-text", agentsNote, { size: 10.5, color: hooks.pending.length && connected ? P.gold : "#d4e8fc" })),
        separator(),
        row("hm-opt-worktrees", "Agents use worktrees",
          div().flex().items_center().gap(6)
            .when(noHooks, (e) => e.child(div().id("hm-opt-worktrees-nohooks").font_family(ui).text_size(uiSz(11)).text_color(P.gold).child("Connect agents first")))
            .child(pill("hm-opt-worktrees-pill", worktreesOn ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); this.setPreference(WORKTREES_KEY, !worktreesOn); }, { active: worktreesOn && !noHooks, tip: noHooks ? `No agent hooks are installed, so no agent gets this. ${HOOKS_HELP}` : worktreesOn ? "Agents do feature work in a git worktree" : "Agents work wherever they are started" })),
          () => this.setPreference(WORKTREES_KEY, !worktreesOn)),
        div().id("hm-opt-worktrees-note").px(10).pb(6).bg(P.sea)
          .child(copyText("hm-opt-worktrees-text", noHooks
            ? "Agents do feature and fix work in their own git worktree, under Herdr's worktree folder. Needs Connect my agents."
            : "Agents do feature and fix work in their own git worktree, under Herdr's worktree folder. New sessions get it; OpenCode and Pi at their next prompt.",
          { size: 10.5, color: "#d4e8fc" })),
      ],
      sound: [
        musicBlock(),
        separator(),
        row("hm-opt-sfx", "Sound effects",
          pill("hm-opt-sfx-pill", sfxOn ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); this.setPreference("herdrmon.sfx", !sfxOn); }, { active: sfxOn, tip: "Play Herdr attention sounds (done / blocked) on agent events" }),
          () => this.setPreference("herdrmon.sfx", !sfxOn)),
      ],
      tools: () => {
        const odds = this.demo ? SHINY_ODDS : shinyOdds();
        const afterWork = !this.demo && shared(AFTER_WORK_KEY) === true;
        const toggleAfterWork = () => this.setPreference(AFTER_WORK_KEY, !afterWork);
        const activeEmu = this.demo ? null : shared(emu.EMU_KEY);
        const preset = SHINY_PRESETS.findIndex((entry) => entry.odds === odds);
        const stepOdds = () => this.setPreference("herdrmon.shinyOdds", SHINY_PRESETS[(preset + 1) % SHINY_PRESETS.length].odds);
        return [
          this.trainerCard(),
          separator(),
          row("hm-opt-shiny-odds", "Shiny odds",
            pill("hm-opt-shiny-preset", SHINY_PRESETS[preset]?.label ?? `Custom 1/${odds}`, (_e, c) => {
              c.stop_propagation(); stepOdds();
            }), stepOdds).tooltip("Cycle 1/128 → Emerald 1/8192 → Off. Changes apply to existing PID rolls."),
          separator(),
          row("hm-opt-ray-after-work", "Rayquaza after work",
            pill("hm-opt-ray-after-work-pill", afterWork ? "On" : "Off", (_e, c) => {
              c.stop_propagation(); toggleAfterWork();
            }, { active: afterWork }), toggleAfterWork)
            .tooltip("Also summon Rayquaza when the last working agent stops and nobody is blocked."),
          separator(),
          row("hm-opt-evolution-demo", "Play evolution demo",
            pill("hm-opt-evolution-play", "Play", (_e, cx) => {
              cx.stop_propagation();
              this.startEvolutionDemo();
            }, { active: true, tip: "Preview shiny Treecko evolving into Grovyle" }), () => this.startEvolutionDemo())
            .tooltip("Preview an evolution without modifying any live partners"),
          separator(),
          row("hm-opt-sootopolis-demo", "Play Sootopolis demo",
            (() => {
              const demoActive = !this.demo && shared("herdrmon.sootopolisDemo")?.action === "play";
              return div().flex().items_center().gap(4)
                .child(pill("hm-opt-sootopolis-play", demoActive ? "Replay" : "Play", (_e, cx) => {
                  cx.stop_propagation();
                  this.startSootopolisDemo();
                }, { active: true, tip: "Play the deterministic Groudon / Kyogre / Rayquaza Sootopolis sequence" }))
                .when(demoActive, (e) => e.child(pill("hm-opt-sootopolis-stop", "Stop", (_e, cx) => {
                  cx.stop_propagation();
                  this.stopSootopolisDemo();
                }, { tip: "Exit the Sootopolis demo and restore your previous view" })));
            })(),
            () => this.startSootopolisDemo())
            .tooltip("Play the lore-accurate Sootopolis Legends demo without changing live terminals"),
          separator(),
          row("hm-opt-emu", "Play ROM…",
            div().font_family(ui).text_size(uiSz(11)).text_color(activeEmu?.terminal ? P.gold : "#d4e8fc")
              .child(activeEmu?.terminal ? `${activeEmu.system}: ${clip(activeEmu.name, 16)}` : "GB · GBC · GBA"),
            () => this.openEmulator()).tooltip("Play your own .gb / .gbc / .gba ROM inside Herdrmon"),
          separator(),
          row("hm-opt-keys", "Key bindings…",
            div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child("Grouped shortcuts"),
            () => this.openKeys()),
        ];
      },
    };
    const selected = OPTION_SECTIONS.find(({ id }) => id === this.section) ?? OPTION_SECTIONS[0];

    return div().id("hm-options-menu").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props()?.overlay); })
      .child(div().px(10).py(5).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt("HERDRMON SETTINGS", { size: 13, color: P.paper, shadow: P.line })))
      .child(div().flex().gap(4).p(5).bg(P.seaLo).border_b(2).border_color(P.line)
        .children(OPTION_SECTIONS.map(sectionTab)))
      .child(div().flex().items_center().gap(6).px(10).py(4).bg(P.versionLo).border_b(1).border_color(P.line)
        .child(icon(X, selected.species, false, `hm-opt-heading-${selected.id}`, 0.5))
        .child(div().flex_1().min_w(0).child(copyText(`hm-opt-desc-${selected.id}`, selected.description, { size: 10.5, color: "#d4e8fc" }))))
      .child(div().flex_1().min_h(0).overflow_y_scroll().children(selected.id === "tools" ? sections.tools() : sections[selected.id]));
  }
}
