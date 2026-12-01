// The track list, a popup from the bar's player: the whole soundtrack, the one playing highlighted.
// A click plays from that track on; the top row plays the shown town's theme.

import { div } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { focused, spaces } from "herdr";
import { P, UI, txt, upper } from "./kit.js";
import { towns } from "./model.js";
import * as music from "./music.js";

export default class Tracks {
  init(pr, X, cx) {
    this.X = X; this.index = null; this.sel = null; this.scrolled = false;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.focus.focus();
    cx.spawn(async (cx) => {
      this.index = await music.loadIndex(X.key);
      if (this.index) {
        this.sel = music.position(this.index).n;
        this.focus.focus();
      }
      cx.notify();
    });
    cx.timer.every(1000, (cx) => { if (this.index && music.position(this.index).n !== this.n) cx.notify(); });
  }

  close() { this.scroll?.release(); }

  render() {
    const X = this.X, ix = this.index;
    if (!ix) return div().p(12).bg(P.paper).size_full().track_focus(this.focus).child(txt("No soundtrack indexed: see the README, Music.", { size: 14 }).whitespace_normal());
    const p = music.position(ix); this.n = p.n;
    if (this.sel == null) this.sel = p.n;
    if (!this.scrolled) { this.scrolled = true; this.scroll.scroll_to_item(this.sel); }
    const cur = this.sel;
    const shown = spaces().find((s) => s.id === focused()?.space) ?? spaces().find((s) => s.active);
    const town = towns(X)[shown?.id], theme = town && X.soundtrack.towns[town.key];
    const row = (t, i) => div().id(`hm-tr-${i}`).flex().items_center().gap(8).px(8).py(2).cursor_pointer()
      .bg(i === p.n ? P.gold : i === cur ? P.cream : i % 2 ? "#f0f0e8" : P.paper)
      .border_l(3).border_color(i === cur ? P.pick : "#00000000")
      .hover((s) => s.bg(P.cream))
      .on_click(() => { this.sel = i; music.play(ix, i); })
      .child(div().w(28).font_family(UI).text_size(12).text_color("#808080").child(String(t.n).padStart(3, "0")))
      .child(div().flex_1().min_w(0).truncate().child(txt(upper(t.name), { size: 14 })))
      .child(div().font_family(UI).text_size(12).text_color("#808080").child(music.fmt(t.dur)));
    return div().id("hm-tracks").size_full().flex().flex_col().bg(P.paper)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        const len = ix.tracks.length, idx = this.sel ?? p.n;
        if (e.keystroke === "down" || e.key === "down") {
          this.sel = (idx + 1) % len;
          this.scroll.scroll_to_item(this.sel);
          cx.notify();
        } else if (e.keystroke === "up" || e.key === "up") {
          this.sel = (idx - 1 + len) % len;
          this.scroll.scroll_to_item(this.sel);
          cx.notify();
        } else if (e.keystroke === "enter" || e.key === "enter") {
          music.play(ix, idx);
          cx.notify();
        }
      })
      .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.emeraldLo)
        .child(txt(`${X.title} SOUNDTRACK`, { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(UI).text_size(12).text_color(P.shade).child(`${ix.tracks.length} tracks`)))
      .when(!!theme, (e) => e.child(div().id("hm-theme").px(10).py(6).bg(P.sea).cursor_pointer().hover((s) => s.bg(P.seaHi))
        .on_click(() => { this.sel = theme - 1; music.play(ix, theme - 1); })
        .child(txt(`▶ Play ${town.name}'s theme`, { size: 14, color: P.paper, shadow: P.line }))))
      .child(div().id("hm-tr-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).children(ix.tracks.map(row)));
  }
}
