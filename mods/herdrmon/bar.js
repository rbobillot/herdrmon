// The top bar: the map-name sign the game slides in when you enter a town (the shown space's town
// and tab), the weather, how many trainers battle or wait, the clock, and OPTION, which cycles the
// window frame through the game's 20 frame types as its options menu does.

import { div } from "gpui-kit";
import { focused, run, shared, setShared, spaces } from "herdr";
import { P, txt, upper, clip, frame, FRAME_T } from "./kit.js";
import { cast, towns, weather } from "./model.js";

export default class Bar {
  init(pr, X, cx) {
    this.X = X; this.demo = !!pr.demo;
    cx.timer.every(30000, (cx) => cx.notify()); // the clock
  }

  render() {
    const X = this.X, fs = focused(), all = this.demo ? [] : spaces();
    const shown = all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    const town = this.demo ? X.towns[0] : towns(X)[shown?.id] ?? X.towns[0];
    const tab = this.demo ? "fix login" : shown?.tabs.find((t) => t.active)?.name ?? "";
    const list = cast(X, { demo: this.demo }), w = weather(list);
    const waiting = list.filter((p) => p.kind === "agent" && p.status === "blocked");
    const d = new Date(), clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const n = X.frameN();
    return div().id("hm-bar").size_full().flex().items_center().gap(10).pl(84).pr(10).bg(P.emeraldLo)
      .child(div().relative().h_full().py(3).child(div().relative().h_full().flex().items_center().px(FRAME_T + 6).children(frame(X, n))
        .child(div().relative().flex().items_center().gap(8)
          .child(txt(town.name, { size: 16 }))
          .when(!!tab, (e) => e.child(txt(`· ${clip(upper(tab), 24)}`, { size: 14, color: "#707070" }))))))
      .child(div().flex_1())
      .when(!!w.text, (e) => e.child(txt(w.text, { size: 14, color: w.kind === "rain" ? "#a8d0ff" : "#ffd070", shadow: P.line })))
      .when(waiting.length > 0, (e) => e.child(div().id("hm-wait").px(6).py(1).bg(P.blocked).border(2).border_color(P.line).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => run("agent.focus", { terminal: waiting[0].address }))
        .child(txt(`! ${waiting.length} waiting`, { size: 14, color: P.paper, shadow: P.line })).loop("opacity", { from: 0.55, to: 1, period: 900 })))
      .child(txt(`IN BATTLE ${w.working}`, { size: 14, color: P.paper, shadow: P.line }))
      .child(txt(clock, { size: 16, color: P.paper, shadow: P.line }))
      .child(div().id("hm-option").px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).cursor_pointer().hover((s) => s.bg(P.sea))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => setShared("herdrmon.frame", (n % 20) + 1))
        .child(txt(`OPTION · FRAME ${n}`, { size: 13, color: P.paper, shadow: P.line })));
  }
}
