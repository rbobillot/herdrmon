// The key list, a popup from the bar's Keys button (or herdrmon.keys): what each of herdrmon's
// commands is bound to in keys.json, read live from Herdr, and "not bound" for the ones that aren't.

import { div } from "gpui-kit";
import { checking, keys, props } from "herdr";
import { P, txt, uiFont, uiSz } from "./kit.js";
import { emuControlRows } from "./emu.js";
import { EMULATOR_KEY_GROUPS, KEY_GROUPS } from "./settings-model.js";

const toggle = (id) => (a) => /layout\.toggle/.test(a) && new RegExp(`["':\\s]${id}["'}\\s]|${id}$`).test(a);
const cmd = (c) => (a) => a === `herdrmon.${c}` || a.startsWith(`herdrmon.${c}:`) || a.includes(`"herdrmon.${c}"`);

const matcher = (entry) => entry.kind === "toggle" ? toggle(entry.target) : cmd(entry.target);

const GLYPH = { ctrl: "⌃", shift: "⇧", alt: "⌥", cmd: "⌘", super: "⌘", option: "⌥" };
/** "ctrl-shift-p" as the Mac shows it: ⌃⇧P. */
const pretty = (k) => k.split("-").map((p, i, all) => GLYPH[p.toLowerCase()] ?? (i === all.length - 1 || p.length ? p.toUpperCase() : p)).join("");

export default class Keys {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; this.scope = pr.scope ?? "all"; }

  render() {
    const scope = props()?.scope ?? this.scope ?? "all";
    const ui = uiFont();
    const all = this.demo ? [] : (keys() ?? []).map((b) => ({ ...b, a: typeof b.action === "string" ? b.action : JSON.stringify(b.action) }));
    // Herdrmon's own layout section first, then any other that binds the same action.
    const find = (m) => {
      const seen = new Set();
      return all.filter((binding) => {
        if (!m(binding.a) || seen.has(binding.keys)) return false;
        seen.add(binding.keys);
        return true;
      }).sort((a, b) => (/herdrmon/i.test(b.section) ? 1 : 0) - (/herdrmon/i.test(a.section) ? 1 : 0));
    };
    const groups = KEY_GROUPS.map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, bindings: find(matcher(entry)) })),
    }));
    const flatEntries = groups.flatMap(({ entries }) => entries);
    const bound = flatEntries.filter(({ bindings }) => bindings.length).length;

    const bindingRow = (entry, id, i) => div().id(id).flex().items_center().gap(8).px(9).py(4).bg(i % 2 ? "#24578c" : P.sea)
      .child(div().flex_1().min_w(0).truncate().child(txt(entry.label, { size: 13, color: P.paper, shadow: P.line })))
      .child(entry.bindings.length
        ? div().flex().gap(4).children(entry.bindings.slice(0, 2).map((x) => div().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
          .child(div().font_family(ui).text_size(uiSz(13)).text_color(P.gold).child(pretty(x.keys)))))
        : div().font_family(ui).text_size(uiSz(12)).text_color("#a8c0d8").child("not bound"));
    const groupCard = (group) => {
      const entries = checking() ? group.entries.slice(0, 1) : group.entries;
      return div().id(`hm-key-group-${group.id}`).flex().flex_col().min_w(0)
        .border(2).border_color(P.line).rounded(4).overflow_hidden().bg(P.sea)
        .child(div().px(9).py(5).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt(group.label, { size: 12, color: P.gold, shadow: P.line })))
        .children(entries.map((entry, i) => bindingRow(entry, `hm-key-${group.id}-${i}`, i)));
    };

    const rawEmuRows = emuControlRows();
    const emuGroups = EMULATOR_KEY_GROUPS.map((group) => ({
      ...group,
      entries: group.indexes.map((index) => {
        const [label, key] = rawEmuRows[index];
        return { label, key };
      }),
    }));
    const emuRow = (entry, groupId, i) => div().id(`hm-key-emu-${groupId}-${i}`)
      .flex().items_center().gap(8).px(9).py(4).bg(i % 2 ? "#24578c" : P.sea)
      .child(div().flex_1().min_w(0).truncate().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child(entry.label))
      .child(div().px(6).py(1).bg(P.seaLo).border(2).border_color(P.line).rounded(3)
        .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.gold).child(entry.key)));
    const emuCard = (group) => {
      const entries = checking() ? group.entries.slice(0, 1) : group.entries;
      return div().id(`hm-key-emu-group-${group.id}`).flex_1().min_w(0)
        .flex().flex_col().border(2).border_color(P.line).rounded(4).overflow_hidden().bg(P.sea)
        .child(div().px(9).py(5).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt(group.label, { size: 11, color: P.gold, shadow: P.line })))
        .children(entries.map((entry, i) => emuRow(entry, group.id, i)));
    };
    const emulatorSection = div().flex().flex_col().gap(6)
      .child(div().flex().items_center().justify_between()
        .child(txt("EMULATOR CONTROLS", { size: 13, color: P.paper, shadow: P.line }))
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("GB · GBC · GBA")))
      .child(div().flex().items_start().gap(8).children(emuGroups.map(emuCard)));

    if (scope === "emu") {
      return div().id("hm-keys").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().flex().items_center().justify_between().px(12).py(7).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("EMULATOR KEYS", { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("GROUPED BY PURPOSE")))
        .child(div().flex_1().min_h(0).overflow_y_scroll().p(10).child(emulatorSection))
        .child(div().px(10).py(6).bg(P.seaLo).border_t(2).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").whitespace_normal()
            .child("Remap buttons in ~/.config/herdr-app/keys.json with \"herdrmon.emu_<btn>\". Click inside the game screen when playing in Window mode.")));
    }

    return div().id("hm-keys").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .child(div().flex().items_center().justify_between().px(12).py(7).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt("HERDRMON KEYS", { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child(`${bound}/${flatEntries.length} bound`)))
      .child(div().flex_1().min_h(0).overflow_y_scroll().p(10).flex().flex_col().gap(10)
        .child(div().flex().items_start().gap(10)
          .child(div().flex_1().min_w(0).flex().flex_col().gap(10)
            .child(groupCard(groups[0]))
            .child(groupCard(groups[2])))
          .child(div().flex_1().min_w(0).flex().flex_col().gap(10)
            .child(groupCard(groups[1]))
            .child(groupCard(groups[3]))))
        .child(emulatorSection))
      .child(div().px(10).py(6).bg(P.seaLo).border_t(2).border_color(P.line)
        .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").whitespace_normal().child(bound < flatEntries.length
          ? "Not bound: ask your agent to merge KEYS.json into ~/.config/herdr-app/keys.json (README, Keys). Every action also runs as `herdr-app do herdrmon.<command>`."
          : "Change them in ~/.config/herdr-app/keys.json. Every action also runs as `herdr-app do herdrmon.<command>`.")));
  }
}
