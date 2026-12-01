// Herdrmon settings dropdown popup (opened from the top bar's "Herdrmon ▾" button).
// Groups Agent sprites, Animations toggle, Window frame selector, and Key bindings in one menu.

import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props, setShared } from "herdr";
import { P, UI, animPref, txt } from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();

export default class Options {
  init(_pr, X, cx) {
    this.X = X;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  openSprites() {
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "sprites", edition: this.X.key }, kind: "dialog", width: 860, height: 560 });
  }

  openKeys() {
    const id = props()?.overlay;
    closeOverlay(id);
    openOverlay({ mod: "herdrmon", props: { role: "keys", edition: this.X.key }, kind: "popup", width: 360, height: 420 });
  }

  render() {
    const X = this.X;
    const n = X.frameN?.() ?? 1;
    const pref = animPref();
    const pill = (id, label, onClick, { active = false } = {}) => div().id(id)
      .px(6).py(1).rounded(3).border(1).border_color(P.line).cursor_pointer()
      .bg(active ? P.emerald : P.seaLo)
      .hover((s) => s.bg(active ? P.emerald : P.sea))
      .on_mouse_down("left", stop)
      .on_click(onClick)
      .child(div().font_family(UI).text_size(11).text_color(P.paper).child(label));

    const row = (id, label, right, onClick) => div().id(id)
      .flex().items_center().justify_between().gap(8).px(10).py(6).cursor_pointer()
      .bg(P.paper).hover((s) => s.bg(P.cream))
      .on_click(onClick)
      .child(div().font_family(UI).text_size(12.5).text_color(P.ink).child(label))
      .when(!!right, (e) => e.child(right));

    return div().id("hm-options-menu").size_full().flex().flex_col().bg(P.paper).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props()?.overlay); })
      .child(div().px(10).py(5).bg(P.emeraldLo)
        .child(txt(`${X.title} SETTINGS`, { size: 13, color: P.paper, shadow: P.line })))
      .child(row("hm-opt-sprites", "Agent sprites…",
        div().font_family(UI).text_size(11).text_color("#707068").child("Gen 1–3 / custom"),
        () => this.openSprites()))
      .child(div().h(1).bg(P.shade))
      .child(row("hm-opt-anim", "Animations",
        pill("hm-opt-anim-pill", pref ? "On" : "Off", (_e, cx) => { cx.stop_propagation(); setShared("herdrmon.animations", !pref); }, { active: pref }),
        () => setShared("herdrmon.animations", !pref)))
      .child(div().h(1).bg(P.shade))
      .child(row("hm-opt-frame", "Window frame",
        div().flex().items_center().gap(4)
          .child(pill("hm-opt-fr-prev", "◂", (_e, cx) => { cx.stop_propagation(); setShared("herdrmon.frame", ((n + 18) % 20) + 1); }))
          .child(div().w(48).flex().justify_center().font_family(UI).text_size(11.5).text_color(P.ink).child(`${n} / 20`))
          .child(pill("hm-opt-fr-next", "▸", (_e, cx) => { cx.stop_propagation(); setShared("herdrmon.frame", (n % 20) + 1); })),
        () => setShared("herdrmon.frame", (n % 20) + 1)))
      .child(div().h(1).bg(P.shade))
      .child(row("hm-opt-keys", "Key bindings…",
        div().font_family(UI).text_size(11).text_color("#707068").child("Shortcuts"),
        () => this.openKeys()));
  }
}
