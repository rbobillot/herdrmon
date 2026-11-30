// The track list, a popup from the bar's player: the whole soundtrack, the one playing highlighted.
// A click plays from that track on; the top row plays the shown town's theme.

import { div } from "gpui-kit";
import { focused, spaces } from "herdr";
import { P, UI, txt, upper } from "./kit.js";
import { towns } from "./model.js";
import * as music from "./music.js";

export default class Tracks {
  init(pr, X, cx) {
    this.X = X; this.index = null;
    cx.spawn(async (cx) => { this.index = await music.loadIndex(X.key); cx.notify(); });
    cx.timer.every(1000, (cx) => { if (this.index && music.position(this.index).n !== this.n) cx.notify(); });
  }

  render() {
    const X = this.X, ix = this.index;
    if (!ix) return div().p(12).bg(P.paper).size_full().child(txt("No soundtrack indexed: see the README, Music.", { size: 14 }).whitespace_normal());
    const p = music.position(ix); this.n = p.n;
    const shown = spaces().find((s) => s.id === focused()?.space) ?? spaces().find((s) => s.active);
    const town = towns(X)[shown?.id], theme = town && X.soundtrack.towns[town.key];
    const row = (t, i) => div().id(`hm-tr-${i}`).flex().items_center().gap(8).px(8).py(2).cursor_pointer()
      .bg(i === p.n ? P.gold : i % 2 ? "#f0f0e8" : P.paper).hover((s) => s.bg(P.cream))
      .on_click(() => music.play(ix, i))
      .child(div().w(28).font_family(UI).text_size(12).text_color("#808080").child(String(t.n).padStart(3, "0")))
      .child(div().flex_1().min_w(0).truncate().child(txt(upper(t.name), { size: 14 })))
      .child(div().font_family(UI).text_size(12).text_color("#808080").child(music.fmt(t.dur)));
    return div().id("hm-tracks").size_full().flex().flex_col().bg(P.paper)
      .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.emeraldLo)
        .child(txt(`${X.title} SOUNDTRACK`, { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(UI).text_size(12).text_color(P.shade).child(`${ix.tracks.length} tracks`)))
      .when(!!theme, (e) => e.child(div().id("hm-theme").px(10).py(6).bg(P.sea).cursor_pointer().hover((s) => s.bg(P.seaHi))
        .on_click(() => music.play(ix, theme - 1))
        .child(txt(`▶ Play ${town.name}'s theme`, { size: 14, color: P.paper, shadow: P.line }))))
      .child(div().id("hm-tr-list").flex_1().min_h(0).overflow_y_scroll().children(ix.tracks.map(row)));
  }
}
