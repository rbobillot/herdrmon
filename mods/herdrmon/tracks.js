// The track list, a popup from the bar's player: transport & volume controls at the top,
// the shown town's theme, and the whole soundtrack with the playing track highlighted.

import { div } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, focused, props, spaces } from "herdr";
import { P, txt, uiFont, uiSz, upper } from "./kit.js";
import { towns } from "./model.js";
import * as music from "./music.js";

const stop = (_e, cx) => cx.stop_propagation();

export default class Tracks {
  init(pr, X, cx) {
    this.X = X; this.index = null; this.loaded = false; this.sel = null; this.scrolled = false;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    if (!checking()) {
      this.focus.focus();
      cx.spawn(async (cx) => {
        this.index = await music.loadIndex(X.key);
        this.loaded = true;
        if (this.index) {
          await music.sync(this.index);
          this.sel = music.position(this.index).n;
          this.focus.focus();
        }
        cx.notify();
      });
      cx.timer.every(1000, (cx) => { if (this.index && music.position(this.index).n !== this.n) cx.notify(); });
    }
  }

  close() { this.scroll?.release(); }

  render(cx) {
    const X = this.X, ix = this.index, ui = uiFont();
    if (!ix) {
      const musicDir = `${appHome()}/herdrmon/music`;
      const cmdBox = (label, cmd) => div().flex().flex_col().gap(2).px(8).py(6).bg(P.seaLo).border(1).border_color("#4a88c8").rounded(4)
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.gold).child(label))
        .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).whitespace_normal().child(cmd));
      return div().id("hm-tracks-empty").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .track_focus(this.focus)
        .on_key_down((e) => { if (e.key === "escape" || e.keystroke === "escape") closeOverlay(props()?.overlay); })
        .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt(`${X.title} SOUNDTRACK`, { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child(this.loaded ? "Not indexed" : "Loading…")))
        .child(div().flex_1().flex().flex_col().gap(8).p(10)
          .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).whitespace_normal()
            .child(`The repo doesn't ship copyrighted audio. Put your audio in ${musicDir}/, re-run install, then switch away and back to reload Herdrmon:`))
          .child(cmdBox("1. Full-soundtrack file (auto-detected only in herdrmon/music/)",
            "node tools/install.mjs --music <file.mp3>\nYouTube source: https://www.youtube.com/watch?v=iLd1OoCQNLs"))
          .child(cmdBox("2. Any long audio + YouTube-chapter timestamps (or <name>.tracks beside the audio)",
            "node tools/install.mjs --music <audio> --tracks <timestamps.txt>"))
          .child(cmdBox("3. Folder of per-track files (mp3, m4a, wav, aiff, flac)",
            "node tools/install.mjs --music <folder/>"))
          .child(div().font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8").whitespace_normal()
            .child("Works on macOS (afplay), Linux (ffplay/mpv/vlc), and Windows (PowerShell MediaPlayer). See README (Music).")));
    }
    const p = music.position(ix); this.n = p.n;
    if (this.sel == null) this.sel = p.n;
    if (!this.scrolled) { this.scrolled = true; this.scroll.scroll_to_item(this.sel); }
    const cur = this.sel;
    const muted = p.muted || p.vol === 0;
    const speaker = muted ? "🔇" : p.vol < 50 ? "🔈" : "🔊";
    const shown = spaces().find((s) => s.id === focused()?.space) ?? spaces().find((s) => s.active);
    const town = towns(X)[shown?.id], theme = town && X.soundtrack.towns[town.key];
    const themeIdx = music.trackIndex(ix, theme);

    const ctrl = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id)
      .flex_none().px(7).py(2).rounded(3).border(2).border_color(active ? P.gold : P.line).cursor_pointer()
      .bg(active ? P.pick : P.sea).hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child(label));

    const row = (t, i) => div().id(`hm-tr-${i}`).flex().items_center().gap(8).px(8).py(3).cursor_pointer()
      .bg(i === p.n ? P.pick : i === cur ? P.seaHi : i % 2 ? "#24578c" : P.sea)
      .border_l(3).border_color(i === cur ? P.gold : i === p.n ? P.gold : "#00000000")
      .hover((s) => s.bg(i === p.n ? P.pick : P.seaHi))
      .on_click(() => { this.sel = i; music.play(ix, i); })
      .child(div().w(28).font_family(ui).text_size(uiSz(12)).text_color(i === p.n ? P.paper : "#a8c0d8").child(String(t.n).padStart(3, "0")))
      .child(div().flex_1().min_w(0).truncate().child(txt(upper(t.name), { size: 14, color: P.paper, shadow: P.line })))
      .child(div().font_family(ui).text_size(uiSz(12)).text_color(i === p.n ? P.paper : "#a8c0d8").child(music.fmt(t.dur)));

    return div().id("hm-tracks").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        const len = ix.tracks.length, idx = this.sel ?? p.n;
        if (e.key === "escape" || e.keystroke === "escape") { closeOverlay(props()?.overlay); return; }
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
      .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt(`${X.title} SOUNDTRACK`, { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child(`${ix.tracks.length} tracks`)))
      // First item: transport & volume controls
      .child(div().flex_none().flex().items_center().justify_between().gap(6).px(8).py(6).bg(P.seaLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(4)
          .child(ctrl("hm-tr-prev", "⏮", () => music.skip(ix, -1), { tip: "Previous track" }))
          .child(ctrl("hm-tr-play", p.playing ? "⏸" : "▶", () => music.toggle(ix), { active: p.playing, tip: p.playing ? "Pause" : "Play" }))
          .child(ctrl("hm-tr-next", "⏭", () => music.skip(ix, 1), { tip: "Next track" })))
        .child(div().flex().items_center().gap(4)
          .child(ctrl("hm-tr-mute", speaker, () => music.toggleMute(ix), { tip: muted ? "Unmute" : "Mute" }))
          .child(ctrl("hm-tr-vdown", "−", (_e, c) => music.setVolume(ix, p.vol - 10, c), { tip: "Volume down" }))
          .child(div().w(36).flex().justify_center().font_family(ui).text_size(uiSz(12)).text_color(muted ? "#88a8c8" : P.paper).child(`${p.vol}%`))
          .child(ctrl("hm-tr-vup", "+", (_e, c) => music.setVolume(ix, p.vol + 10, c), { tip: "Volume up" }))))
      .when(themeIdx >= 0, (e) => e.child(div().id("hm-theme").px(10).py(6).bg("#2f6dad").border_b(2).border_color(P.line).cursor_pointer().hover((s) => s.bg(P.seaHi))
        .on_click(() => { this.sel = themeIdx; music.play(ix, themeIdx); })
        .child(txt(`▶ Play ${town.name}'s theme`, { size: 14, color: P.gold, shadow: P.line }))))
      .child(div().id("hm-tr-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).children(ix.tracks.map(row)));
  }
}
