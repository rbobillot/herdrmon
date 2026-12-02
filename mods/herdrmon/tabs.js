// Tabs overflow dropdown popup (opened from "Tabs ▾" when a space has many tabs).
// Styled in Herdrmon's Pokémon party-blue menu theme.

import { div, svg } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { checking, closeOverlay, focused, panes, props, run, spaces } from "herdr";
import { P, clip, txt, uiFont, uiSz } from "./kit.js";
import { cast, demoSpaces, tabMeta } from "./model.js";

const stop = (_e, cx) => cx.stop_propagation();

export default class TabsMenu {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.sel = 0;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  close() { this.scroll?.release(); }

  render() {
    const X = this.X, p = props() ?? {};
    if (checking()) {
      return div().id("hm-tabs-menu").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("CHECK SPACE · TABS", { size: 14, color: P.paper, shadow: P.line })))
        .child(div().id("hm-check-tab").m(6).px(7).py(5).rounded(5).bg("#2f6dad").border(2).border_color(P.gold)
          .child(div().font_family(uiFont()).text_size(uiSz(12.5)).text_color(P.paper).child("Agent · working")));
    }
    const fs = focused();
    const all = this.demo ? demoSpaces(X).all : spaces();
    const shown = p.spaceId ? all.find((s) => s.id === p.spaceId) : (all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active));
    const tabs = shown?.tabs ?? [];
    const ps = this.demo ? [] : panes();
    const list = cast(X, { space: shown?.id, demo: this.demo });
    const statusColor = { blocked: P.blocked, working: P.working, done: P.done };
    if (this.sel >= tabs.length) this.sel = Math.max(0, tabs.length - 1);

    const pick = (t) => {
      closeOverlay(p.overlay);
      if (!this.demo && t) run("tab.select", { id: t.id });
    };

    const ui = uiFont();
    return div().id("hm-tabs-menu").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); return closeOverlay(p.overlay); }
        if (!tabs.length) return;
        if (e.key === "down") { this.sel = (this.sel + 1) % tabs.length; this.scroll.scroll_to_item(this.sel); cx.notify(); }
        else if (e.key === "up") { this.sel = (this.sel - 1 + tabs.length) % tabs.length; this.scroll.scroll_to_item(this.sel); cx.notify(); }
        else if (e.key === "enter") pick(tabs[this.sel]);
      })
      .child(div().flex_none().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt(`${shown?.name ? `${clip(shown.name.toUpperCase(), 14)} · ` : ""}TABS`, { size: 14, color: P.paper, shadow: P.line }))
        .child(div().flex().items_center().gap(6)
          .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child(`${tabs.length}`))
          .when(!!shown, (e) => e.child(div().id("hm-tm-new").px(6).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.line).cursor_pointer()
            .hover((s) => s.bg(P.seaHi))
            .on_click(() => { closeOverlay(p.overlay); if (!this.demo) run("tab.new", { space: shown.id }); })
            .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child("+ New"))))))
      .child(div().id("hm-tm-list").flex_1().min_h(0).flex().flex_col().gap(3).p(6).overflow_y_scroll().track_scroll(this.scroll)
        .children(tabs.length ? tabs.map((t, i) => {
          const meta = tabMeta(t, i, list, ps);
          const active = !!t.active;
          const keySel = i === this.sel;
          const dot = statusColor[meta.status] ?? null;
          return div().id(`hm-tm-${t.id}`).flex_none().flex().items_center().gap(6).px(7).py(5).rounded(5).cursor_pointer()
            .bg(active ? P.seaHi : keySel ? "#3572b0" : "#2f6dad")
            .border(2).border_color(active ? P.gold : keySel ? "#78a8d8" : "#4a88c8")
            .hover((s) => s.bg(P.seaHi).border_color(P.gold))
            .tooltip(meta.tooltip)
            .on_click(() => pick(t))
            .child(svg(meta.icon).size(13).flex_none().text_color(active ? P.gold : "#9ec4ea"))
            .when(!!dot, (e) => e.child(div().w(7).h(7).rounded(4).flex_none().bg(dot)))
            .child(div().flex_1().min_w(0).flex().flex_col().gap(1)
              .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(P.paper).truncate().child(meta.title))
              .when(!!meta.running, (e) => e.child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#d4e8fc").truncate().child(meta.running))))
            .child(div().px(4).py(1).rounded(3).bg(P.seaLo).font_family(ui).text_size(uiSz(10)).text_color("#a8c0d8").child(meta.shortId))
            .when(tabs.length > 1, (e) => e.child(div().id(`hm-tm-x-${t.id}`).px(4).py(1).rounded(3)
              .font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8")
              .hover((s) => s.bg(P.blocked).text_color(P.paper))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => { cx.stop_propagation(); if (!this.demo) run("tab.close", { id: t.id }); })
              .child("×")));
        }) : [div().p(12).font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child("No tabs in this space.")]));
  }
}
