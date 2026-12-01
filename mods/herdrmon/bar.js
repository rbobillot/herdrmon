// The top bar: the map-name sign the game slides in when you enter a town (the shown space's town
// and tab), the soundtrack player, the weather, how many trainers battle or wait, the clock, and
// OPTION, which cycles the window frame through the game's 20 frame types as its options menu does,
// and Keys, which lists the key bindings.

import { div } from "gpui-kit";
import { checking, focused, nextCommand, openOverlay, run, setShared, spaces, window } from "herdr";
import { P, UI, txt, upper, clip, frame, FRAME_T, animPref, animOn } from "./kit.js";
import { cast, towns, weather } from "./model.js";
import * as music from "./music.js";

const stop = (_e, cx) => cx.stop_propagation();
const knob = (id, label, onClick, wide = false) => div().id(id).flex_none().px(wide ? 8 : 6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
  .cursor_pointer().hover((s) => s.bg(P.sea)).on_mouse_down("left", stop).on_click(onClick)
  .child(div().font_family(UI).text_size(13).text_color(P.paper).child(label));

export default class Bar {
  init(pr, X, cx) {
    this.X = X; this.demo = !!pr.demo; this.index = null; this.track = -1;
    this.visible = window()?.visible !== false;
    cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); }); // the clock
    cx.spawn(async (cx) => { this.index = await music.loadIndex(X.key); this.loaded = true; cx.notify(); });
    // The player runs on its own: redraw only when its track or window visibility changes.
    cx.timer.every(1000, (cx) => {
      const v = window()?.visible !== false;
      const n = this.index ? music.position(this.index).n : -1;
      if (v !== this.visible || n !== this.track) { this.visible = v; this.track = n; cx.notify(); }
    });
    // Key commands (keys.json: "herdrmon.<command>"); README, "Commands".
    if (!checking()) cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand()); cx.notify(); } });
  }

  command(c) {
    const ix = this.index, X = this.X;
    if (c === "frame") setShared("herdrmon.frame", (X.frameN() % 20) + 1);
    if (c === "animations") return setShared("herdrmon.animations", !animPref());
    if (c === "keys") return this.keyList();
    if (!ix) return;
    if (c === "play") music.toggle(ix);
    else if (c === "next") music.skip(ix, 1);
    else if (c === "prev") music.skip(ix, -1);
    else if (c === "stop") music.pause(ix);
    else if (c === "tracks") openOverlay({ mod: "herdrmon", props: { role: "tracks", edition: X.key }, kind: "popup", width: 360, height: 520 });
    else if (c === "theme") {
      const s = spaces().find((x) => x.id === focused()?.space) ?? spaces().find((x) => x.active);
      const t = towns(X)[s?.id], n = t && X.soundtrack.towns[t.key];
      if (n) music.play(ix, n - 1);
    }
  }

  keyList() { openOverlay({ mod: "herdrmon", props: { role: "keys", edition: this.X.key }, kind: "popup", width: 360, height: 420 }); }

  // Leaving the layout or quitting Herdr stops the music (the player lives in herdr-core).
  async close() { await music.stop(); }

  render() {
    const X = this.X, fs = focused(), all = this.demo ? [] : spaces();
    const shown = all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    const town = this.demo ? X.towns[0] : towns(X)[shown?.id] ?? X.towns[0];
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
    return div().id("hm-bar").size_full().flex().items_center().gap(10).pl(84).pr(10).bg(P.emeraldLo)
      .child(div().relative().h_full().py(0).child(div().relative().h_full().flex().items_center().px(FRAME_T + 6).children(frame(X, n))
        .child(div().relative().flex().items_center().gap(8)
          .child(txt(town.name, { size: 16 }))
          .when(!!tab, (e) => e.child(txt(`· ${clip(upper(tab), 24)}`, { size: 14, color: "#707070" }))))))
      .child(this.player(town))
      .child(div().flex_1())
      .when(!!w.text, (e) => e.child(txt(w.text, { size: 14, color: w.kind === "rain" ? "#a8d0ff" : "#ffd070", shadow: P.line })))
      .when(waiting.length > 0, (e) => e.child(waitChip()))
      .child(div().font_family(UI).text_size(13).text_color(P.paper).child(`${w.working} working`))
      .child(txt(clock, { size: 16, color: P.paper, shadow: P.line }))
      .child(knob("hm-anim", pref ? "Anim on" : "Anim off", () => setShared("herdrmon.animations", !pref)))
      .child(knob("hm-option", `Frame ${n}`, () => setShared("herdrmon.frame", (n % 20) + 1)))
      .child(knob("hm-keys", "Keys", () => this.keyList()));
  }

  // ◀◀ ▶/❚❚ ▶▶ and the track's name; the name opens the track list.
  player(town) {
    const ix = this.index;
    if (!ix) return this.loaded && !this.demo ? div().font_family(UI).text_size(12).text_color(P.shade).child("♪ no soundtrack: see README, Music") : div();
    const p = music.position(ix), t = ix.tracks[p.n];
    return div().flex().items_center().gap(4)
      .child(knob("hm-prev", "⏮", () => music.skip(ix, -1)))
      .child(knob("hm-play", p.playing ? "⏸" : "▶", () => music.toggle(ix)))
      .child(knob("hm-next", "⏭", () => music.skip(ix, 1)))
      .child(div().id("hm-track").flex_none().px(6).cursor_pointer().on_mouse_down("left", stop)
        .on_click(() => openOverlay({ mod: "herdrmon", props: { role: "tracks", edition: this.X.key }, kind: "popup", width: 360, height: 520 }))
        .child(div().flex().items_center().gap(6)
          .child(div().font_family(UI).text_size(13).text_color(p.playing ? P.gold : P.shade).child(p.playing ? "♪" : "♪ paused"))
          .child(txt(`${String(t.n).padStart(3, "0")} ${clip(upper(t.name), 22)}`, { size: 14, color: P.paper, shadow: P.line }))));
  }
}
