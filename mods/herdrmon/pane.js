// A pane's header, as the battle screen's name box: the partner's icon, species and level, the HP
// bar and status condition (agents), or the townsperson and what runs (shells); then the tab and
// folder, and the pane buttons.

import { div } from "gpui-kit";
import { panes, props, run, shared, spaces } from "herdr";
import { P, txt, uiFont, uiSz, upper, clip, partnerIcon, walker, stateWord, animOn, blockShown, clearEvolutionWake, shouldHop, syncEvolutionWake } from "./kit.js";
import { cast } from "./model.js";
import * as emu from "./emu.js";

const button = (id, label, cmd, args) => div().id(id).px(5).bg(P.cream).border(2).border_color(P.line).cursor_pointer()
  .hover((s) => s.bg(P.gold)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(cmd, args))
  .child(txt(label, { size: 13 }));

export default class PaneHead {
  init(pr, X) { this.X = X; this.pane = pr.pane; this.demo = !!pr.demo; }

  close() { clearEvolutionWake(this); }

  paneVisible(pane) {
    if (!blockShown("middle")) return false;
    const tab = spaces().find((s) => s.active)?.tabs?.find((t) => t.active);
    if (!tab) return false;
    const siblings = panes().filter((p) => p.tab === tab.id);
    const zoomed = siblings.find((p) => p.zoomed);
    return zoomed ? zoomed.pane === pane : siblings.some((p) => p.pane === pane);
  }

  render(cx) {
    const X = this.X, pane = props()?.pane ?? this.pane, demo = !!(props()?.demo ?? this.demo);
    const info = demo ? null : panes().find((p) => p.pane === pane);
    const curEmu = demo ? null : shared(emu.EMU_KEY);
    const isFocused = demo || info?.focused;
    if (!demo && curEmu?.terminal && info?.terminal === curEmu.terminal) {
      clearEvolutionWake(this);
      const ui = uiFont();
      return div().id("hm-pane").size_full().flex().items_center().justify_between().gap(8).px(8)
        .bg(isFocused ? P.versionLo : P.versionDim).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(6).min_w(0).flex_1()
          .child(div().flex_none().px(5).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.gold)
            .child(div().font_family(ui).text_size(uiSz(10)).text_color(P.gold).child(curEmu.system || "ROM")))
          .child(div().min_w(0).truncate().child(txt(clip(upper(curEmu.name || "GAME"), 36), { size: 13, color: P.paper, shadow: P.line }))))
        .child(emu.renderEmuControls(X, curEmu, { demo, inTab: true, pane, zoomed: !!info?.zoomed }));
    }
    const now = Date.now(), who = demo ? cast(X, { demo: true })[0] : cast(X, { now }).find((p) => p.pane === pane);
    syncEvolutionWake(this, cx, who ? [who] : [], now, { coarse: true, demo, visible: () => this.paneVisible(pane) });
    const dir = demo ? "herdrmon" : (info?.cwd ? info.cwd.split("/").filter(Boolean).pop() : "");
    const anim = animOn();
    const lead = !who ? txt(upper(info?.title ?? ""), { size: 14 })
      : who.kind === "agent"
        ? div().flex().items_center().gap(6)
          .child(div().h(28).w(32).overflow_hidden().child(div().mt(who.customFile ? -2 : -6).child(partnerIcon(X, who, shouldHop(who, anim), `hm-ph-${pane}`, 1))))
          .when(!!who.shiny, (e) => e.child(div().font_family(uiFont()).text_size(uiSz(12)).text_color(P.gold).child("★")))
          .child(txt(upper(who.displaySpecies ?? who.species), { size: 15 })).child(txt(`Lv${who.level}`, { size: 13 }))
          .child(div().px(6).py(1).bg(P.line).rounded(3).child(stateWord(who.status)))
        : div().flex().items_center().gap(6)
          .child(div().h(28).w(18).overflow_hidden().child(div().mt(-7).ml(1).child(walker(X, who.trainer, "down", false, `hm-pw-${pane}`, 1))))
          .when(!!who.ko, (e) => e.child(div().flex().items_center().gap(4)
            .child(div().h(28).w(28).overflow_hidden().opacity(0.65).child(div().mt(-4).child(partnerIcon(X, who.ko, false, `hm-pko-${pane}`, 1))))
            .child(div().px(4).py(1).bg(P.blocked).border(1).border_color(P.line).rounded(3).child(txt("KO", { size: 10, color: P.paper, shadow: null })))))
          .child(txt(upper(who.program?.name ?? "SHELL"), { size: 15 }));
    return div().id("hm-pane").size_full().flex().items_center().gap(8).px(8)
      .bg(isFocused ? P.cream : "#d8d8c0").border_b(2).border_color(P.line)
      .child(lead)
      .child(div().flex_1().min_w(0).child(txt(clip(`${who?.tabName ?? ""}${dir ? ` · ${dir}` : ""}`, 48), { size: 13, color: "#707070" })))
      .child(button(`hm-split-r-${pane}`, "▸", "pane.split", { pane, direction: "right" }))
      .child(button(`hm-split-d-${pane}`, "▾", "pane.split", { pane, direction: "down" }))
      .child(button(`hm-zoom-${pane}`, info?.zoomed ? "▫" : "□", "pane.zoom", { pane }))
      .child(button(`hm-close-${pane}`, "✕", "pane.close", { pane }));
  }
}
