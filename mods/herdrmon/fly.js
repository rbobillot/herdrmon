// Hoenn Town Map / FLY picker (bar map-name sign, SPACES Map button, or herdrmon.fly).
// Shows Hoenn's 12 towns with active/blocked badges and a filterable keyboard-navigable space list.

import { div, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, focused, panes, props, run, setShared, shared, spaces } from "herdr";
import { P, animOn, clip, spaceStatus, txt, uiFont, uiSz, upper } from "./kit.js";
import { cast, demoSpaces, effectiveSpaces, towns } from "./model.js";
import { gitStore } from "./git.js";
import { resolveWorldView } from "./scenes.js";
import { subagentsStore } from "./subagents.js";
import { HOENN_MAP, filterBlocks, flyDestinations, gymBadge, nestSpaces, pinKeyOf, placeText, repoColor, sortBlocks, toBlocks, whereOf } from "./spaces.js";

const CELL = 20;

export default class Fly {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.sel = 0;
    this.townFilter = null;
    this.query = "";
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Filter space, town, branch, PR…" });
    this.input.on("change", () => {
      this.query = String(this.input.value() ?? "");
      this.townFilter = null;
      this.sel = 0;
      cx.notify();
    });
    this.input.on("submit", () => this.flySelected());
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    this.unsubSubs = this.demo || checking() ? null : subagentsStore.subscribe(cx);
    if (!this.demo && !checking()) {
      this.input.focus();
      cx.timer.after(40, () => this.input?.focus());
    }
  }

  close() {
    this.unsub?.();
    this.unsubSubs?.();
    this.scroll?.release();
  }

  rows() {
    const X = this.X;
    const demoData = this.demo ? demoSpaces(X) : null;
    const all = this.demo ? demoData.all : effectiveSpaces();
    const ps = this.demo ? [] : panes();
    const git = this.demo ? demoData.git : gitStore.snapshot();
    const map = this.demo ? demoData.map : towns(X, all, git, ps);
    const list = all.map((w, i) => ({ w, i, g: git[this.demo ? w.folder : whereOf(w, ps)] ?? null }));
    const nested = nestSpaces(list);
    const sortMode = this.demo ? "manual" : (shared("herdrmon.sort") ?? "manual");
    const pinnedSet = new Set(this.demo ? [] : (Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : []));
    const recentMap = this.demo ? {} : (shared("herdrmon.recent") ?? {});
    const fs = this.demo ? null : focused();
    const activeId = this.demo ? demoData.all[0]?.id : (fs?.space ?? all.find((s) => s.active)?.id ?? null);
    let blocks = sortBlocks(toBlocks(nested), { sort: sortMode, pinned: pinnedSet, recent: recentMap, activeId });
    if (this.townFilter) {
      blocks = blocks.filter((b) => b.some((r) => !r.ghost && map[r.w.id]?.key === this.townFilter));
    }
    const prOf = (r) => (r.g ? (this.demo ? demoData.prFor(r.w.folder) : gitStore.prFor(whereOf(r.w, ps))) : null);
    blocks = filterBlocks(blocks, this.query, (w) => map[w.id], prOf);
    const flat = blocks.flat().filter((r) => !r.ghost);
    const now = Date.now(), regionList = this.demo ? [] : cast(X, { now });
    const flyDest = this.demo ? null : shared("herdrmon.flyDestination");
    const resolved = resolveWorldView({
      regionCast: regionList, focusedAddress: fs?.terminal ?? regionList.find((p) => p.focused)?.address ?? null,
      spaceId: activeId, flyDestination: flyDest, talk: this.demo ? [] : subagentsStore.talk(now), now,
    });
    const legendsActive = resolved.id === "legends";
    const visitingSootopolis = resolved.ambientSootopolis;
    const destinations = flyDestinations({ query: this.query, townFilter: this.townFilter, legendsActive, visitingSootopolis });
    const navItems = [...destinations, ...flat];
    return { map, ps, flat, destinations, navItems, all, demoData, pinnedSet, legendsActive, visitingSootopolis };
  }

  flyTo(spaceId) {
    if (!spaceId) return;
    if (!this.demo) {
      if (shared("herdrmon.flyDestination")) setShared("herdrmon.flyDestination", null);
      run("space.select", { id: spaceId });
    }
    closeOverlay(props()?.overlay);
  }

  flyToSootopolis() {
    const all = this.demo ? demoSpaces(this.X).all : effectiveSpaces();
    const fs = this.demo ? null : focused();
    const spaceId = this.demo ? (all[0]?.id ?? "demo") : (fs?.space ?? all.find((s) => s.active)?.id ?? null);
    if (!this.demo) {
      setShared("herdrmon.flyDestination", { kind: "sootopolis", spaceId, at: Date.now() });
    }
    closeOverlay(props()?.overlay);
  }

  flySelected() {
    const { navItems } = this.rows();
    const target = navItems[this.sel] ?? navItems[0];
    if (!target) return;
    if (target.kind === "destination") this.flyToSootopolis();
    else this.flyTo(target.w.id);
  }

  render() {
    if (checking()) {
      const town = this.X.towns[0];
      return div().id("hm-fly").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt(`${this.X.region} TOWN MAP · FLY`, { size: 16, color: P.paper, shadow: P.line })))
        .child(div().flex().items_center().gap(10).p(10)
          .child(div().id("hm-check-fly-map").w(120).h(80).bg("#2468b8").border(2).border_color(P.line)
            .child(div().m(24).w(16).h(16).bg(P.gold).border(2).border_color(P.paper)))
          .child(div().id("hm-check-fly-row").flex_1().px(8).py(5).bg("#2f6dad")
            .child(txt(town?.name ?? "LITTLEROOT", { size: 14, color: P.paper, shadow: P.line }))));
    }
    const X = this.X, fs = this.demo ? null : focused(), anim = animOn(), { map, ps, flat, destinations, navItems, all, demoData, pinnedSet, legendsActive, visitingSootopolis } = this.rows();
    if (this.sel >= navItems.length) this.sel = Math.max(0, navItems.length - 1);

    // Group spaces per town key for the Hoenn map pins.
    const byTown = {};
    for (const s of all) {
      const t = map[s.id];
      if (!t) continue;
      (byTown[t.key] ??= []).push(s);
    }

    const sootopolisPos = HOENN_MAP.destinations.sootopolis;
    const mapW = HOENN_MAP.cols * CELL, mapH = HOENN_MAP.rows * CELL;
    const mapBox = div().relative().w(mapW).h(mapH).bg("#2468b8").border(2).border_color(P.line).overflow_hidden()
      // Landmasses
      .children(HOENN_MAP.land.map(([x, y, w, h]) => div().absolute().left(x * CELL).top(y * CELL).w(w * CELL).h(h * CELL).bg("#58a858")))
      // Routes connecting towns
      .children(HOENN_MAP.routes.map(([x1, y1, x2, y2]) => {
        const lx = Math.min(x1, x2) * CELL + CELL / 2 - 2, ly = Math.min(y1, y2) * CELL + CELL / 2 - 2;
        const w = Math.abs(x2 - x1) * CELL + 4, h = Math.abs(y2 - y1) * CELL + 4;
        return div().absolute().left(lx).top(ly).w(w).h(h).bg("#e0c070a0");
      }))
      // 12 town pins
      .children(X.towns.map((t) => {
        const pos = HOENN_MAP.towns[t.key];
        if (!pos) return null;
        const here = byTown[t.key] ?? [];
        const hasActive = here.some((s) => s.id === fs?.space || s.active);
        const hasBlocked = here.some((s) => s.status === "blocked");
        const hasWorking = here.some((s) => s.status === "working");
        const picked = this.townFilter === t.key;
        const fill = !here.length ? "#8890a0" : hasBlocked ? P.blocked : hasActive && !visitingSootopolis ? P.gold : hasWorking ? P.working : "#e04838";
        return div().id(`hm-fly-pin-${t.key}`).absolute().left(pos.x * CELL + 2).top(pos.y * CELL + 2).w(CELL - 4).h(CELL - 4)
          .bg(fill).border(2).border_color(picked || (hasActive && !visitingSootopolis) ? P.paper : P.line).rounded(2)
          .when(here.length > 0, (e) => e.cursor_pointer().hover((s) => s.border_color(P.gold)).on_click((_e, cx) => {
            if (here.length === 1) return this.flyTo(here[0].id);
            this.townFilter = this.townFilter === t.key ? null : t.key;
            this.sel = 0;
            cx.notify();
          }))
          .tooltip(here.length ? `${t.name}: ${here.map((s) => s.name).join(", ")}` : `${t.name} (empty)`)
          .when(here.length > 1, (e) => e.child(div().size_full().flex().items_center().justify_center()
            .font_family(uiFont()).text_size(uiSz(9)).text_color(P.line).child(String(here.length))))
          .when(hasBlocked, (e) => e.child(div().absolute().right(-4).top(-5).w(8).h(8).rounded(4).bg(P.blocked).border(1).border_color(P.paper)));
      }).filter(Boolean))
      // Sootopolis City destination pin (always reachable regardless of space assignment)
      .child(div().id("hm-fly-pin-sootopolis").absolute().left(sootopolisPos.x * CELL + 2).top(sootopolisPos.y * CELL + 2).w(CELL - 4).h(CELL - 4)
        .bg(legendsActive ? P.blocked : visitingSootopolis ? P.gold : "#48c8a8")
        .border(2).border_color(this.townFilter === "sootopolis" || visitingSootopolis || legendsActive ? P.paper : P.line).rounded(2)
        .cursor_pointer().hover((s) => s.border_color(P.gold))
        .on_click(() => this.flyToSootopolis())
        .tooltip(legendsActive ? "SOOTOPOLIS CITY · Legends arbitration active" : "SOOTOPOLIS CITY · Fly to Sootopolis"));

    const ui = uiFont();
    const prToneColor = { merged: "#c084fc", closed: P.blocked, draft: "#9aa4b2", pass: P.working, pending: P.gold, fail: P.blocked, open: "#78c0f8", gold: P.gold, dim: "#9aa4b2" };
    const townObj = this.townFilter === "sootopolis"
      ? { name: sootopolisPos.name }
      : (this.townFilter ? X.towns.find((t) => t.key === this.townFilter) : null);
    const destRowEl = (dest, i) => {
      const selected = i === this.sel;
      return div().id(`hm-fly-row-${dest.key}`).flex().items_center().gap(6).px(8).py(5).cursor_pointer()
        .bg(selected ? P.seaHi : dest.active ? "#2f6dad" : P.sea)
        .border_l(3).border_color(selected ? P.gold : "#48c8a8")
        .hover((s) => s.bg(P.seaHi))
        .on_click(() => this.flyToSootopolis())
        .child(div().w(14).font_family(ui).text_size(uiSz(11)).text_color("#48c8a8").child("★"))
        .child(div().flex_1().min_w(0).flex().flex_col().gap(1)
          .child(div().flex().items_center().gap(6).min_w(0)
            .child(txt(dest.name, { size: 14, color: P.paper, shadow: P.line }))
            .child(div().px(4).rounded(3).bg(P.line).font_family(ui).text_size(uiSz(10))
              .text_color(legendsActive ? P.blocked : "#48c8a8")
              .child(legendsActive ? "LEGENDS" : "DESTINATION")))
          .child(div().font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8").truncate().child(dest.subtitle)));
    };
    const rowEl = (r, i) => {
      const { w, g, tree, route } = r;
      const t = map[w.id];
      const pr = g ? (this.demo ? demoData.prFor(w.folder) : gitStore.prFor(whereOf(w, ps))) : null;
      const gb = gymBadge(pr);
      const tail = g ? placeText({ name: w.name, repo: g.name, branch: g.branch, tree }).tail : "";
      const selected = i === this.sel;
      const color = repoColor(g?.repo ?? w.folder ?? w.id);
      return div().id(`hm-fly-row-${w.id}`).flex().items_center().gap(6).px(8).py(5).cursor_pointer()
        .bg(selected ? P.seaHi : w.active ? "#2f6dad" : P.sea)
        .border_l(3).border_color(selected ? P.gold : color)
        .hover((s) => s.bg(P.seaHi))
        .on_click(() => this.flyTo(w.id))
        .child(div().w(14).font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8").child(tree ?? "●"))
        .child(div().flex_1().min_w(0).flex().flex_col().gap(1)
          .child(div().flex().items_center().gap(6).min_w(0)
            .when(pinnedSet.has(pinKeyOf(r)), (e) => e.child(svg("mods/herdrmon/icons/pin.svg").size(11).flex_none().text_color(P.gold)))
            .child(txt(clip(w.name, 22), { size: 14, color: P.paper, shadow: P.line }))
            .when(!!tail, (e) => e.child(div().min_w(0).truncate().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child(tail)))
            .when(!!gb, (e) => e.child(div().px(4).rounded(3).bg(P.line).font_family(ui).text_size(uiSz(10)).text_color(prToneColor[gb.tone] ?? P.paper).child(gb.text))))
          .child(div().font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8").truncate()
            .child(`${t?.name ?? "HOENN"}${route ? ` · ${route}` : ""}`)))
        .when(!!w.status, (e) => e.child(spaceStatus(X, w.status, `hm-flst-${w.id}`, anim)));
    };

    const listRows = [
      ...destinations.map((d, i) => destRowEl(d, i)),
      ...flat.map((r, i) => rowEl(r, destinations.length + i)),
    ];

    return div().id("hm-fly").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); return closeOverlay(props()?.overlay); }
        if (!navItems.length) return;
        if (e.key === "down") { this.sel = (this.sel + 1) % navItems.length; this.scroll.scroll_to_item(this.sel); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "up") { this.sel = (this.sel + navItems.length - 1) % navItems.length; this.scroll.scroll_to_item(this.sel); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "enter") { cx.stop_propagation(); this.flySelected(); }
      })
      .child(div().flex().items_center().justify_between().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt(`${X.region} TOWN MAP · FLY`, { size: 16, color: P.paper, shadow: P.line }))
        .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child(`${all.length} spaces`)))
      .child(div().flex().items_center().gap(10).p(8).bg(P.seaLo).border_b(2).border_color(P.line)
        .child(mapBox)
        .child(div().flex_1().min_w(0).flex().flex_col().gap(6)
          .child(txt("PICK A TOWN", { size: 14, color: P.gold, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).whitespace_normal()
            .child("Click a glowing town or Sootopolis to fly there, or filter below (↑ ↓ Enter Esc)."))
          .when(!!townObj, (e) => e.child(div().id("hm-fly-clear").px(6).py(2).bg(P.pick).rounded(3).cursor_pointer()
            .on_click((_e, cx) => { this.townFilter = null; cx.notify(); })
            .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child(`Showing ${townObj.name} ✕`))))
          .child(Input.new(this.input).h(28).px(8).rounded(4).border(2).border_color(P.line).bg(P.paper).text_size(uiSz(12)).text_color(P.ink))))
      .child(div().id("hm-fly-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .children(listRows.length
          ? listRows
          : [div().p(16).font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child("No matching spaces.")]));
  }
}
