// The key list, a popup from the bar's Keys button (or herdrmon.keys): what each of herdrmon's
// commands is bound to in keys.json, read live from Herdr, and "not bound" for the ones that aren't.

import { div } from "gpui-kit";
import { checking, keys, props } from "herdr";
import { P, txt, uiFont, uiSz } from "./kit.js";
import { emuControlRows } from "./emu.js";

const toggle = (id) => (a) => /layout\.toggle/.test(a) && new RegExp(`["':\\s]${id}["'}\\s]|${id}$`).test(a);
const cmd = (c) => (a) => a.includes(`herdrmon.${c}`);

// What the player can do, in the order of the README's table.
const ROWS = [
  ["Play / pause", cmd("play")],
  ["Next track", cmd("next")],
  ["Previous track", cmd("prev")],
  ["Track list", cmd("tracks")],
  ["Play the town's theme", cmd("theme")],
  ["Volume up", cmd("volume_up")],
  ["Volume down", cmd("volume_down")],
  ["Mute / unmute", cmd("mute")],
  ["Town map (Fly)", cmd("fly")],
  ["Pokémon Sanctuary (all agents)", cmd("sanctuary")],
  ["Tabs list", cmd("tabs")],
  ["Next waiting agent", cmd("blocked")],
  ["Quick reply popup", cmd("reply")],
  ["Overworld-only (hide / split panes)", cmd("overworld")],
  ["Cycle panes (Split / Hidden / Max)", cmd("panes")],
  ["Show / hide the overworld", toggle("world")],
  ["Show / hide the left column", toggle("party")],
  ["Herdrmon settings", cmd("options")],
  ["Agent sprites", cmd("sprites")],
  ["Fonts & sizes", cmd("fonts")],
  ["Switch trainer (Brendan / May)", cmd("trainer")],
  ["Cycle game color", cmd("trainer_color")],
  ["Cycle space sort", cmd("sort")],
  ["Animations on / off", cmd("animations")],
  ["Sound effects on / off", cmd("sfx")],
  ["PRs & git fetch on / off", cmd("net")],
  ["Next window frame", cmd("frame")],
  ["Rayquaza's flyover", cmd("rayquaza")],
  ["Play ROM (Emulator)", cmd("emulator")],
  ["This list", cmd("keys")],
];

const GLYPH = { ctrl: "⌃", shift: "⇧", alt: "⌥", cmd: "⌘", super: "⌘", option: "⌥" };
/** "ctrl-shift-p" as the Mac shows it: ⌃⇧P. */
const pretty = (k) => k.split("-").map((p, i, all) => GLYPH[p.toLowerCase()] ?? (i === all.length - 1 || p.length ? p.toUpperCase() : p)).join("");

export default class Keys {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; this.scope = pr.scope ?? "all"; }

  render() {
    const X = this.X;
    const scope = props()?.scope ?? this.scope ?? "all";
    // Herdrmon's own layout section first, then any other that binds the same action.
    const ui = uiFont();
    const emuRows = checking() ? emuControlRows().slice(0, 2) : emuControlRows();
    const emuRow = ([label, k], i) => div().id(`hm-key-emu-${i}`).flex().items_center().gap(8).px(10).py(4).bg(i % 2 ? "#24578c" : P.sea)
      .child(div().flex_1().min_w(0).truncate().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).child(label))
      .child(div().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.gold).child(k)));

    if (scope === "emu") {
      return div().id("hm-keys").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("EMULATOR KEYS", { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("GB · GBC · GBA")))
        .child(div().flex_1().min_h(0).overflow_y_scroll()
          .children(emuRows.map(emuRow)))
        .child(div().px(10).py(6).bg(P.seaLo).border_t(2).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").whitespace_normal()
            .child("Remap buttons in ~/.config/herdr-app/keys.json with \"herdrmon.emu_<btn>\" (a, b, start, select, up, down, left, right, l, r). Click inside the game screen when playing in Window mode.")));
    }

    const all = this.demo ? [] : (keys() ?? []).map((b) => ({ ...b, a: typeof b.action === "string" ? b.action : JSON.stringify(b.action) }));
    const find = (m) => all.filter((b) => m(b.a)).sort((a, b) => (/herdrmon/i.test(b.section) ? 1 : 0) - (/herdrmon/i.test(a.section) ? 1 : 0));
    const rows = ROWS.map(([label, m]) => [label, find(m)]);
    const visibleRows = checking() ? rows.slice(0, 3) : rows;
    const bound = rows.filter(([, b]) => b.length).length;
    const row = ([label, b], i) => div().id(`hm-key-${i}`).flex().items_center().gap(8).px(10).py(4).bg(i % 2 ? "#24578c" : P.sea)
      .child(div().flex_1().min_w(0).truncate().child(txt(label, { size: 14, color: P.paper, shadow: P.line })))
      .child(b.length
        ? div().flex().gap(4).children(b.slice(0, 2).map((x) => div().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
          .child(div().font_family(ui).text_size(uiSz(13)).text_color(P.gold).child(pretty(x.keys)))))
        : div().font_family(ui).text_size(uiSz(12)).text_color("#a8c0d8").child("not bound"));
    return div().id("hm-keys").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt(`${X.title} KEYS`, { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child(`${bound}/${ROWS.length} bound`)))
      .child(div().flex_1().min_h(0).overflow_y_scroll()
        .children(visibleRows.map(row))
        .child(div().px(10).py(5).bg(P.versionLo).border_t(2).border_b(2).border_color(P.line)
          .child(txt("EMULATOR CONTROLS", { size: 13, color: P.gold, shadow: P.line })))
        .children(emuRows.map(emuRow)))
      .child(div().px(10).py(6).bg(P.seaLo).border_t(2).border_color(P.line)
        .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").whitespace_normal().child(bound < ROWS.length
          ? "Not bound: ask your agent to merge KEYS.json into ~/.config/herdr-app/keys.json (README, Keys). Every action also runs as `herdr-app do herdrmon.<command>`."
          : "Change them in ~/.config/herdr-app/keys.json. Every action also runs as `herdr-app do herdrmon.<command>`.")));
  }
}
