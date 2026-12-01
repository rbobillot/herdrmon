// The top bar: the map-name sign the game slides in when you enter a town (the shown space's town
// and tab), the soundtrack player, the weather, how many trainers battle or wait, the clock, and
// OPTION, which cycles the window frame through the game's 20 frame types as its options menu does,
// and Keys, which lists the key bindings.

import { div } from "gpui-kit";
import { checking, focused, nextCommand, openOverlay, panes, run, setShared, spaces, window } from "herdr";
import { P, UI, txt, upper, clip, frame, frameT, animPref, animOn, blockShown } from "./kit.js";
import { cast, demoTown, towns, weather } from "./model.js";
import { gitStore } from "./git.js";
import * as music from "./music.js";

const stop = (_e, cx) => cx.stop_propagation();
const knob = (id, label, onClick, { wide = false, tip = null } = {}) => div().id(id).flex_none().px(wide ? 8 : 6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
  .cursor_pointer().hover((s) => s.bg(P.sea)).on_mouse_down("left", stop).when(!!tip, (e) => e.tooltip(tip)).on_click(onClick)
  .child(div().font_family(UI).text_size(13).text_color(P.paper).child(label));

export default class Bar {
  init(pr, X, cx) {
    this.X = X; this.demo = !!pr.demo; this.index = null; this.track = -1; this.trackBounds = null;
    this.signBounds = null; this.optionsBounds = null;
    this.visible = window()?.visible !== false;
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); }); // the clock
    cx.spawn(async (cx) => { this.index = await music.loadIndex(X.key); this.loaded = true; cx.notify(); });
    // The player runs on its own: redraw only when its track or window visibility changes.
    cx.timer.every(1000, (cx) => {
      const v = window()?.visible !== false;
      const n = this.index ? music.position(this.index).n : -1;
      if (v !== this.visible || n !== this.track) { this.visible = v; this.track = n; cx.notify(); }
    });
    // Key commands (keys.json: "herdrmon.<command>"); README, "Commands".
    if (!checking()) cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand(), cx); cx.notify(); } });
  }

  command(c, cx) {
    const ix = this.index, X = this.X;
    if (c === "frame") setShared("herdrmon.frame", (X.frameN() % 20) + 1);
    if (c === "animations") return setShared("herdrmon.animations", !animPref());
    if (c === "keys") return this.keyList();
    if (c === "fly") return this.openFly();
    if (c === "sprites") return this.openSprites();
    if (c === "options") return this.openOptions();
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
      if (n) music.play(ix, n - 1);
    }
  }

  openFly() {
    const b = this.signBounds;
    const at = b ? { x: Math.round(b.x), y: Math.round(b.y + b.height + 4) } : undefined;
    openOverlay({ mod: "herdrmon", props: { role: "fly", edition: this.X.key, demo: this.demo }, kind: "popup", width: 660, height: 480, ...(at ? { at } : {}) });
  }

  openTracks() {
    const b = this.trackBounds;
    const at = b ? { x: Math.round(b.x), y: Math.round(b.y + b.height + 4) } : undefined;
    openOverlay({ mod: "herdrmon", props: { role: "tracks", edition: this.X.key }, kind: "popup", width: 380, height: 550, ...(at ? { at } : {}) });
  }

  openOptions() {
    const b = this.optionsBounds;
    const at = b ? { x: Math.max(8, Math.round(b.x + b.width - 256)), y: Math.round(b.y + b.height + 4) } : undefined;
    openOverlay({ mod: "herdrmon", props: { role: "options", edition: this.X.key }, kind: "popup", width: 256, height: 196, ...(at ? { at } : {}) });
  }

  keyList() { openOverlay({ mod: "herdrmon", props: { role: "keys", edition: this.X.key }, kind: "popup", width: 360, height: 420 }); }

  openSprites() { openOverlay({ mod: "herdrmon", props: { role: "sprites", edition: this.X.key }, kind: "dialog", width: 860, height: 560 }); }

  // Leaving the layout or quitting Herdr stops the music (the player lives in herdr-core).
  async close() { this.unsub?.(); await music.stop(); }

  render() {
    const X = this.X, fs = focused(), all = this.demo ? [] : spaces(), ps = this.demo ? [] : panes();
    const shown = all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    const town = this.demo ? demoTown(X) : towns(X, all, gitStore.snapshot(), ps)[shown?.id] ?? X.towns[0];
    const tab = this.demo ? "fix login" : shown?.tabs.find((t) => t.active)?.name ?? "";
    const list = cast(X, { demo: this.demo }), w = weather(list);
    const waiting = list.filter((p) => p.kind === "agent" && p.status === "blocked");
    const d = new Date(), clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const n = X.frameN(), anim = animOn(), pref = animPref();
    const waitChip = () => {
      const el = div().id("hm-wait").px(6).py(1).bg(P.blocked).border(2).border_color(P.line).cursor_pointer()
        .on_mouse_down("left", stop)
        .on_click(() => run("agent.focus", { terminal: waiting[0].address }))
        .child(txt(`${waiting.length} need${waiting.length > 1 ? "" : "s"} you!`, { size: 14, color: P.paper, shadow: P.line }));
      return anim ? el.loop("opacity", { from: 0.55, to: 1, period: 900 }) : el;
    };
    const leftPad = blockShown("party") ? 6 : 84;
    return div().id("hm-bar").size_full().flex().items_center().gap(8).pl(leftPad).pr(10).bg(P.emeraldLo)
      .child(div().id("hm-sign").flex_none().relative().h_full().py(0).cursor_pointer()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.signBounds = e.bounds ?? null; })
        .on_click(() => { if (!this.demo) this.openFly(); })
        .tooltip("Town Map · Fly")
        .child(div().relative().h_full().flex().items_center().px(frameT() + 6).children(frame(X, n))
          .child(div().relative().flex().items_center().gap(8)
            .child(txt(`${town.name}${town.sub ? ` › ${upper(town.sub)}` : ""}`, { size: 16 }))
            .when(!!tab, (e) => e.child(txt(`· ${clip(upper(tab), 18)}`, { size: 14, color: "#707070" }))))))
      .child(this.player(town))
      .child(div().flex_1())
      .when(!!w.text, (e) => e.child(txt(w.text, { size: 14, color: w.kind === "rain" ? "#a8d0ff" : "#ffd070", shadow: P.line })))
      .when(waiting.length > 0, (e) => e.child(waitChip()))
      .child(div().font_family(UI).text_size(13).text_color(P.paper).child(`${w.working} working`))
      .child(txt(clock, { size: 16, color: P.paper, shadow: P.line }))
      .child(div().id("hm-options").flex_none().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .cursor_pointer().hover((s) => s.bg(P.sea))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.optionsBounds = e.bounds ?? null; })
        .on_click(() => this.openOptions())
        .tooltip("Herdrmon settings (Sprites, Animations, Frame, Keys)")
        .child(div().flex().items_center().gap(4).font_family(UI).text_size(13).text_color(P.paper)
          .child("Herdrmon")
          .child(div().text_size(11).text_color(P.shade).child("▾"))))
      .child(knob("hm-settings", "Settings", () => run("app.settings", {}), { tip: "Open Herdr settings" }));
  }

  // Track dropdown: non-clickable play status, track name, volume / mute badge, and caret.
  player(town) {
    const ix = this.index;
    if (!ix) return this.loaded && !this.demo ? div().font_family(UI).text_size(12).text_color(P.shade).child("♪ no soundtrack: see README, Music") : div();
    const p = music.position(ix), t = ix.tracks[p.n];
    const muted = p.muted || p.vol === 0;
    const statusIcon = p.playing ? "▶" : "⏸";
    const volText = muted ? "🔇" : `${p.vol}%`;
    return div().id("hm-track").flex_none().px(7).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
      .cursor_pointer().hover((s) => s.bg(P.sea))
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.trackBounds = e.bounds ?? null; })
      .on_click(() => this.openTracks())
      .tooltip("Soundtrack controls & track list")
      .child(div().flex().items_center().gap(6)
        .child(div().font_family(UI).text_size(12).text_color(p.playing ? P.gold : P.shade).child(statusIcon))
        .child(txt(`${String(t.n).padStart(3, "0")} ${clip(upper(t.name), 22)}`, { size: 14, color: P.paper, shadow: P.line }))
        .child(div().font_family(UI).text_size(11.5).text_color(muted ? P.shade : "#c8dcf0").child(volText))
        .child(div().font_family(UI).text_size(11).text_color(P.shade).child("▾")));
  }
}
