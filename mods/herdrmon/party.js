// The left column, top to bottom of the window:
//   PartyHead: 40 px Emerald header matching the bar (room for macOS traffic lights; Fly/+ New when empty)
//   Party: TEAM (shown space's agents), TOWNSFOLK (shells), and SPACES (grouped worktrees,
//          unusual git status, optional Gym PR badges, drag-to-reorder, right-click menu).

import { div, svg } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { checking, focused, machines, openOverlay, panes, run, setShared, shared, spaces, window } from "herdr";
import { P, animOn, armOverlayToggle, blockShown, chevron, clearEvolutionWake, clip, effect, flick, koStars, openUrl, partnerIcon, regionFont, regionSize, renderAttack, shouldHop, spaceStatus, syncEvolutionWake, toggleOverlay, txt, uiFont, uiSz, upper, walker } from "./kit.js";
import { pickAttack } from "./attacks.js";
import { cast, demoSpaces, demoTown, effectiveSpaces, towns } from "./model.js";
import { gitStore } from "./git.js";
import { formatElapsedMs, isHookSubagent, subagentSourceLabel } from "./subagents-model.js";
import { dialogWithSubagent, openSubagentInspector, openSubagentPane, shortSubId, stopSubagent, subagentsStore } from "./subagents.js";
import { SPACE_SORTS, collapseRows, gitState, gymBadge, memberKey, nestSpaces, pinKeyOf, placeText, prTip, repoColor, resolveSpaceClick, sortBlocks, toBlocks, whereOf } from "./spaces.js";

const stop = (_e, cx) => cx.stop_propagation();
const cleanTitle = (s) => String(s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
const small = (s, color = P.shade, size = 12) => div().font_family(uiFont()).text_size(uiSz(size)).text_color(color).truncate().child(String(s ?? ""));
const miniBtn = (id, label, onClick, { active = false, tip = null, onMouseDown = null } = {}) => div().id(id).flex_none().px(5).py(1)
  .bg(active ? P.pick : P.sea).border(1).border_color(P.line).rounded(3).cursor_pointer()
  .hover((s) => s.bg(active ? P.pick : P.seaHi))
  .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); onMouseDown?.(e, cx); })
  .when(!!tip, (e) => e.tooltip(tip))
  .on_click(onClick)
  .child(div().font_family(uiFont()).text_size(uiSz(10.5)).text_color(active ? P.line : P.paper).child(label));
const actionBtn = (id, label, onClick, { tip = null, onMouseDown = null } = {}) => div().id(id).flex_none().px(8).py(2)
  .bg(P.pick).border(2).border_color(P.pickLo).rounded(4).cursor_pointer()
  .hover((s) => s.bg("#f88830").border_color(P.gold))
  .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); onMouseDown?.(e, cx); })
  .when(!!tip, (e) => e.tooltip(tip))
  .on_click(onClick)
  .child(div().font_family(uiFont()).font_semibold().text_size(uiSz(11.5)).text_color(P.line).child(label));

export class PartyHead {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; }

  render() {
    const X = this.X;
    const empty = !this.demo && spaces().length === 0;
    const w = window();
    // On macOS with titlebar: "none" outside native fullscreen, system traffic lights sit on the left.
    const macTraffic = w?.platform === "macos" && w?.titlebar === "none" && !w?.fullscreen;
    const gutter = macTraffic ? 74 : 10;
    return div().id("hm-party-head").size_full().flex().items_center().justify_between().bg(P.versionLo)
      .child(div().w(gutter).flex_none())
      .child(div().flex_1().min_w(0).flex().justify_center()
        .child(txt(X.region, { size: regionSize(), color: P.gold, shadow: P.line, font: regionFont(), scale: false })))
      .child(empty
        ? div().flex_none().flex().items_center().gap(4).pr(8)
          .child(miniBtn("hm-ph-fly", "Fly", () => toggleOverlay("fly", () => ({ mod: "herdrmon", props: { role: "fly", edition: X.key }, kind: "popup", width: 660, height: 480 })), {
            tip: "Town Map (Fly) — jump to a space",
            onMouseDown: () => armOverlayToggle("fly"),
          }))
          .child(miniBtn("hm-ph-new", "+ New", () => run("space.new", {}), { tip: "New space" }))
        : div().w(gutter).flex_none());
  }
}

export default class Party {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.sel = -1;
    this.pressed = null;
    this.over = null;
    this.lastSingleToggle = null;
    this.foldedMachines = new Set();
    try { this.shutSections = JSON.parse(localStorage.getItem("herdrmon.sections") ?? "{}"); } catch { this.shutSections = {}; }
    if (!this.shutSections || typeof this.shutSections !== "object" || Array.isArray(this.shutSections)) this.shutSections = {};
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    this.unsubSubs = this.demo || checking() ? null : subagentsStore.subscribe(cx);
  }

  close() {
    clearEvolutionWake(this);
    this.unsub?.();
    this.unsubSubs?.();
    this.scroll?.release();
  }

  toggleSection(key, cx) {
    this.shutSections[key] = !this.shutSections[key];
    try { localStorage.setItem("herdrmon.sections", JSON.stringify(this.shutSections)); } catch {}
    cx.notify();
  }

  toggleShut(key, isShut) {
    if (!key) return;
    const prev = new Set(Array.isArray(shared("herdrmon.shut")) ? shared("herdrmon.shut") : []);
    if (isShut) prev.delete(key);
    else prev.add(key);
    setShared("herdrmon.shut", [...prev]);
  }

  openFly() {
    toggleOverlay("fly", () => ({ mod: "herdrmon", props: { role: "fly", edition: this.X.key }, kind: "popup", width: 660, height: 480 }));
  }

  togglePin(pinKey) {
    if (!pinKey) return;
    const prev = new Set(Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : []);
    if (prev.has(pinKey)) prev.delete(pinKey);
    else prev.add(pinKey);
    setShared("herdrmon.pinned", [...prev]);
  }

  openMenu(r, e, pr, pinned = false) {
    const shutAll = Array.isArray(shared("herdrmon.shut")) ? shared("herdrmon.shut") : [];
    const key = memberKey(r);
    const pinKey = pinKeyOf(r);
    const p = e?.position ? { x: Math.round(e.position.x), y: Math.round(e.position.y) } : undefined;
    openOverlay({
      mod: "herdrmon",
      kind: "popup",
      width: 230,
      height: 316,
      ...(p ? { at: p } : {}),
      props: {
        role: "space-menu",
        edition: this.X.key,
        id: r.w.id,
        name: r.w.name,
        key,
        pinKey,
        pinned,
        ghost: !!r.ghost,
        first: r.first,
        folder: r.w.folder ?? null,
        machine: r.w.machine ?? null,
        git: !!r.g,
        linked: !!r.g?.linked,
        collapsible: !r.tree && (r.kids > 0),
        shut: !!r.shut,
        shutAll,
        prNum: pr?.number ?? null,
        prUrl: pr?.url ?? null,
      },
    });
  }

  selectHighlighted() {
    const visible = this.lastFlat ?? [];
    const target = visible[this.sel] ?? visible.find((r) => !r.ghost);
    if (target && !target.ghost) run("space.select", { id: target.w.id });
  }

  render(cx) {
    if (checking()) {
      return div().id("hm-party").size_full().p(6).bg(P.versionLo)
        .child(div().size_full().flex().flex_col().gap(5).p(6).bg(P.sea)
          .child(this.title("team", "TEAM", "LITTLEROOT", "check fixture", false, "icons/agent.svg"))
          .child(div().id("hm-check-party-agent").px(8).py(5).bg(P.seaHi).border(2).border_color(P.gold).rounded(6)
            .child(txt("TREECKO  Lv 5", { size: 14, color: P.paper, shadow: P.line })))
          .child(this.spacesHeader(1, false, "manual"))
          .child(div().id("hm-check-party-space").px(8).py(5).bg("#2f6dad")
            .child(small("release-readiness · idle", "#d4e8fc", 11))));
    }
    const X = this.X, fs = focused();
    const demoData = this.demo ? demoSpaces(X) : null;
    const all = this.demo ? demoData.all : effectiveSpaces();
    const ps = this.demo ? [] : panes();
    const git = this.demo ? demoData.git : gitStore.snapshot();
    const shown = this.demo ? demoData.all[0] : all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    if (!this.demo && !checking() && shown?.id && shown.id !== this.lastShownId) {
      this.lastShownId = shown.id;
      const prev = shared("herdrmon.recent");
      const rec = prev && typeof prev === "object" && !Array.isArray(prev) ? { ...prev } : {};
      rec[shown.id] = Date.now();
      if (all.length && machines().every((m) => m.layout !== "loading")) {
        const live = new Set(all.map((s) => s.id));
        for (const id of Object.keys(rec)) if (!live.has(id)) delete rec[id];
      }
      setShared("herdrmon.recent", rec);
    }
    const now = Date.now(), list = cast(X, { space: shown?.id, demo: this.demo, now });
    syncEvolutionWake(this, cx, list, now, { coarse: true, visible: () => !this.shutSections.team && blockShown("party-body") });
    const tabMap = new Map();
    for (const p of list) {
      const k = p.tab || p.address;
      let g = tabMap.get(k);
      if (!g) { g = []; tabMap.set(k, g); }
      g.push(p);
    }
    const teamGroups = [];
    const folkGroups = [];
    for (const g of tabMap.values()) {
      if (g.some((p) => p.kind === "agent")) teamGroups.push(g);
      else folkGroups.push(g);
    }
    const teamCount = list.filter((p) => p.kind === "agent").length;
    const folkCount = folkGroups.reduce((n, g) => n + g.length, 0);
    const map = this.demo ? demoData.map : towns(X, all, git, ps);
    const town = this.demo ? demoTown(X) : map[shown?.id];
    const townLabel = town ? `${town.name}${town.sub ? ` · ${upper(town.sub)}` : ""}` : "";
    const anim = animOn();
    const shutSet = new Set(Array.isArray(shared("herdrmon.shut")) ? shared("herdrmon.shut") : []);
    const sortMode = this.demo ? "manual" : (shared("herdrmon.sort") ?? "manual");
    const pinnedSet = new Set(this.demo ? [] : (Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : []));
    const recentMap = this.demo ? {} : (shared("herdrmon.recent") ?? {});
    const rawList = all.map((w, i) => {
      const whereKey = this.demo ? w.folder : whereOf(w, ps);
      return {
        w,
        i,
        whereKey,
        gitKnown: Object.prototype.hasOwnProperty.call(git, whereKey),
        g: git[whereKey] ?? null,
      };
    });
    const nested = nestSpaces(rawList);
    const blocks = sortBlocks(toBlocks(nested), { sort: sortMode, pinned: pinnedSet, recent: recentMap, activeId: shown?.id ?? null });
    const drawn = collapseRows(blocks.flat(), shutSet);
    this.lastFlat = drawn;

    const rowOpts = { sortMode, pinnedSet, anim, shownId: shown?.id ?? null };
    const remote = [...new Set([...drawn.map((r) => r.w.machine).filter(Boolean), ...machines().map((m) => m.name).filter(Boolean)])].sort();
    const multiMachine = remote.length > 0;
    const machineList = multiMachine ? [null, ...remote] : [null];
    const spaceEls = machineList.flatMap((m) => {
      const mine = multiMachine ? drawn.filter((r) => (r.w.machine ?? null) === m) : drawn;
      if (!multiMachine) return mine.map((r) => this.spaceRow(r, map, ps, all, demoData, rowOpts));
      const folded = this.foldedMachines.has(m);
      const head = div().id(`hm-m-${m ?? "local"}`).flex_none().flex().items_center().justify_between().px(6).py(3).mt(2)
        .bg(P.seaLo).rounded(3).cursor_pointer().hover((s) => s.bg(P.slot))
        .on_click((_e, cx) => { folded ? this.foldedMachines.delete(m) : this.foldedMachines.add(m); cx.notify(); })
        .child(div().flex().items_center().gap(4).min_w(0)
          .child(chevron(folded, { size: 14, color: "#c8dcf0" }))
          .child(small(m ?? "This computer", "#c8dcf0", 11)))
        .child(small(String(mine.filter((r) => !r.ghost).length), "#a8c0d8", 11));
      return [head, ...(folded ? [] : mine.map((r) => this.spaceRow(r, map, ps, all, demoData, rowOpts)))];
    });

    const shutTeam = !!this.shutSections.team;
    const shutFolk = !!this.shutSections.folk;
    const shutSpaces = !!this.shutSections.spaces;

    const wrapGuide = (el) => div().flex_none().ml(9).pl(7).py(1).border_l(2).border_color("#5aa0e6").flex().flex_col().child(el);
    return div().size_full().pl(6).pt(6).pb(6).bg(P.versionLo)
      .child(div().id("hm-party").size_full().flex().flex_col().gap(7).p(6).bg(P.sea).overflow_hidden()
        .track_focus(this.focus)
        .on_key_down((e, cx) => {
          if (shutSpaces) return;
          const flat = this.lastFlat ?? [];
          if (!flat.length) return;
          if (e.key === "down") {
            this.sel = (this.sel + 1 + flat.length) % flat.length;
            this.scroll.scroll_to_item(this.sel);
            cx.notify();
          } else if (e.key === "up") {
            this.sel = (this.sel - 1 + flat.length) % flat.length;
            this.scroll.scroll_to_item(this.sel);
            cx.notify();
          } else if (e.key === "left" || e.key === "right") {
            const cur = flat[this.sel];
            if (cur && !cur.tree && (cur.kids > 0 || cur.shut)) {
              this.toggleShut(memberKey(cur), e.key === "right");
              cx.notify();
            }
          } else if (e.key === "enter") {
            this.selectHighlighted();
          }
        })
        .child(div().flex_none().flex().flex_col().gap(4)
          .child(this.title("team", "TEAM", townLabel, shutTeam ? `${teamCount} agent${teamCount === 1 ? "" : "s"}` : "agents in this space", shutTeam, "icons/agent.svg"))
          .when(!shutTeam, (e) => e.child(wrapGuide(div().id("hm-slots").flex_none().flex().flex_col().gap(4)
            .children(teamGroups.map((g) => (g.length > 1 ? this.tabGroup(g, anim) : this.slot(g[0], anim))))
            .when(!teamGroups.length, (el) => el.child(div().p(8).bg(P.seaHi).border(1).border_color("#68aaf0").rounded(6).child(small("No agent in this space yet. Start one and its Pokémon joins the team.", P.paper)).whitespace_normal()))))))
        .when(folkGroups.length > 0, (e) => e.child(div().flex_none().flex().flex_col().gap(4)
          .child(this.title("folk", "TOWNSFOLK", "", shutFolk ? `${folkCount} shell${folkCount === 1 ? "" : "s"}` : "shells in this space", shutFolk, "icons/shell.svg"))
          .when(!shutFolk, (e) => e.child(wrapGuide(div().flex_none().flex().flex_col().gap(3)
            .children(folkGroups.map((g) => (g.length > 1 ? this.tabGroup(g, anim) : this.townsperson(g[0], anim)))))))))
        .child(div().when(!shutSpaces, (e) => e.flex_1().min_h(0)).when(shutSpaces, (e) => e.flex_none()).flex().flex_col().gap(4)
          .child(this.spacesHeader(all.length, shutSpaces, sortMode))
          .when(!shutSpaces, (e) => e.child(div().flex_1().min_h(0).ml(9).pl(7).py(1).border_l(2).border_color("#5aa0e6").flex().flex_col().gap(4)
            .child(div().id("hm-towns").flex_1().min_h(0).pr(4).flex().flex_col().gap(3).overflow_y_scroll().track_scroll(this.scroll)
              .on_mouse_up("left", (_e, cx) => { if (this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
              .children(spaceEls.length ? spaceEls : [div().p(8).child(small("No spaces open yet.", "#c8dcf0", 12))])))))
        .when(shutSpaces, (e) => e.child(div().flex_1())));
  }

  spacesHeader(count, shut, sortMode = "manual") {
    const sortLabel = SPACE_SORTS.find((s) => s.key === sortMode)?.label ?? "Manual";
    return div().id("hm-sp-head").flex_none().flex().flex_col().px(8).py(4).bg(P.seaLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().hover((s) => s.bg(P.slot))
      .on_click((_e, cx) => this.toggleSection("spaces", cx))
      .child(div().flex().items_center().justify_between().gap(4)
        .child(div().flex().items_center().gap(5)
          .child(chevron(shut, { size: 15, color: "#c8dcf0" }))
          .child(svg("mods/herdrmon/icons/folder.svg").size(13).flex_none().text_color(P.gold))
          .child(txt("SPACES", { size: 15, color: P.paper, shadow: P.line })))
        .child(div().flex().items_center().gap(3)
          .child(actionBtn("hm-sp-fly", "Fly", () => { if (!this.demo) this.openFly(); }, {
            tip: "Town Map (Fly) — jump to a space",
            onMouseDown: () => { if (!this.demo) armOverlayToggle("fly"); },
          }))
          .child(actionBtn("hm-sp-new", "+ New", () => { if (!this.demo) run("space.new", {}); }, { tip: "New space" }))))
      .child(small(`${this.X.region} · ${count} space${count === 1 ? "" : "s"}${sortMode !== "manual" ? ` · ${sortLabel}` : ""}`, "#a8c0d8", 11));
  }

  title(key, left, right, hint, shut = false, iconPath = null) {
    return div().id(`hm-sec-${key}`).flex_none().flex().flex_col().px(8).py(4).bg(P.seaLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().hover((s) => s.bg(P.slot))
      .on_click((_e, cx) => this.toggleSection(key, cx))
      .child(div().flex().items_center().justify_between().gap(6)
        .child(div().flex().items_center().gap(5)
          .child(chevron(shut, { size: 15, color: "#c8dcf0" }))
          .when(!!iconPath, (e) => e.child(svg(iconPath).size(13).flex_none().text_color(P.gold)))
          .child(txt(left, { size: 16, color: P.paper, shadow: P.line })))
        .child(txt(clip(right, 20), { size: 12, color: P.gold, shadow: P.line })))
      .child(small(hint, "#a8c0d8", 11));
  }

  tabGroup(group, anim) {
    const anyFocused = group.some((p) => p.focused);
    const hasAgent = group.some((p) => p.kind === "agent");
    const tabId = group[0]?.tab;
    const tabTitle = group.find((p) => p.tabNamed)?.tabName || group[0]?.tabName || group[0]?.name || "Tab";
    const paneTitleOf = (p, i) => {
      if (p.paneName) return p.paneName;
      const t = (p.kind === "agent" || !p.program?.shell) ? cleanTitle(p.title) : "";
      if (t && t !== tabTitle) return t;
      return `Pane ${i + 1} · ${p.program?.name ?? (p.kind === "agent" ? "agent" : "shell")}`;
    };
    return div().id(`hm-tabgrp-${tabId}`).flex_none().flex().flex_col().gap(3).p(4)
      .bg("#1e4878").border(2).border_color(anyFocused ? P.gold : "#5aa0e6").rounded(6)
      .child(div().id(`hm-tabgrp-head-${tabId}`).flex().items_center().justify_between().gap(4).px(4).py(2).rounded(4).cursor_pointer()
        .hover((s) => s.bg("#295c94"))
        .tooltip(`${tabTitle}\n${group.length} split panes · click to focus tab`)
        .on_click(() => { if (!this.demo && tabId) run("tab.select", { id: tabId }); })
        .child(div().flex().items_center().gap(5).min_w(0).flex_1()
          .child(svg(hasAgent ? "icons/agent.svg" : "icons/shell.svg").size(11).flex_none().text_color(anyFocused ? P.gold : "#a8c0d8"))
          .child(small(clip(tabTitle, 22), anyFocused ? P.gold : P.paper, 11.5)))
        .child(div().flex_none().px(4).py(1).bg(P.seaLo).border(1).border_color("#4a88c8").rounded(3)
          .child(div().font_family(uiFont()).text_size(uiSz(9.5)).text_color("#c8dcf0").child(`${group.length} panes`))))
      .children(group.map((p, i) => (p.kind === "agent"
        ? this.slot(p, anim, { title: paneTitleOf(p, i) })
        : this.townsperson(p, anim, { title: paneTitleOf(p, i) }))));
  }

  slot(p, anim, opts = {}) {
    const X = this.X, me = p.focused;
    const title = opts.title || p.tabName || p.name;
    const star = p.shiny ? " ★" : "";
    const move = p.status === "working" && !p.evolving ? pickAttack(p.species, p.customFile, p.address) : null;
    const tip = [
      title,
      `${upper(p.displaySpecies ?? p.species)}${star} Lv ${p.level} · ${p.program?.name ?? "agent"} (${p.status}${move ? ` · ${move.name}` : ""})`,
      p.evolveStopped ? "Evolve: Off for this terminal · reset or change the partner in Sprites to resume" : null,
      p.subs.length ? `+${p.subs.length} sub-agent${p.subs.length > 1 ? "s" : ""}` : null,
      `${p.address} · pane ${p.pane}`,
      p.cwd || null,
    ].filter(Boolean).join("\n");
    const face = p.status === "working" ? "right" : "left";
    const monTop = p.status === "working" ? -1 : 4;
    const monLeft = p.status === "working" ? 0 : 4;
    const sp = X.art.effects.sparkle;
    const zzzEl = div().id(`hm-sz-${p.address}`).absolute().left(32).top(2)
      .child(txt("zZz", { size: 11, color: P.paper, shadow: P.line, scale: false }));
    const spriteBox = div().id(`hm-si-box-${p.address}`).relative().w(56).h(46).flex_none().overflow_hidden()
      .child(div().absolute().left(monLeft).top(monTop)
        .child(partnerIcon(X, p, shouldHop(p, anim), `hm-si-${p.address}`, 1.5, face)))
      .when(p.status === "working" && !!move, (e) => e.children(renderAttack(move, anim, `hm-atk-${p.address}`)))
      .when(p.status === "blocked", (e) => {
        const b = div().id(`hm-sbx-${p.address}`).relative().child(effect(X, "exclamation", `hm-sb-${p.address}`, 500, anim, 1));
        return e.child(div().absolute().left(20).top(0).child(anim ? b.loop("top", { from: 1, to: -3, period: 460 }) : b));
      })
      .when(p.status === "done", (e) => {
        const b = div().id(`hm-shx-${p.address}`).relative().child(effect(X, "heart", `hm-sh-${p.address}`, 500, anim, 1));
        return e.child(div().absolute().left(20).top(0).child(anim ? b.loop("top", { from: 1, to: -2, period: 700 }) : b))
          .when(!!sp, (e2) => e2.child(div().absolute().left(38).top(6).child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `hm-ssp-${p.address}`, 1))));
      })
      .when(p.status === "idle", (e) => e.child(anim
        ? zzzEl.loop("top", { from: 3, to: -2, period: 1400 }).loop("opacity", { from: 0.45, to: 1, period: 1400 })
        : zzzEl));
    const card = div().id(`hm-slot-${p.address}`).flex_none().flex().items_center().gap(5).pl(2).pr(8).py(2)
      .bg(me ? P.pick : P.seaHi).border(2).border_color(me ? P.gold : "#68aaf0").rounded(6).cursor_pointer()
      .hover((s) => s.bg(me ? P.pick : "#4488c8").border_color(P.gold))
      .tooltip(tip)
      .on_click(() => run("agent.focus", { terminal: p.address }))
      .child(spriteBox)
      .child(div().flex().flex_col().gap(2).flex_1().min_w(0)
        .child(div().flex().items_center().justify_between().gap(4).min_w(0)
          .child(txt(clip(title, 18), { size: 15, color: P.paper, shadow: P.line }))
          .when(p.subs.length > 0, (e) => e.child(div().flex_none().px(4).bg(P.seaLo).border(1).border_color(P.line).rounded(3)
            .child(small(`+${p.subs.length}`, P.gold, 10)))))
        .child(div().flex().items_center().gap(3).min_w(0)
          .when(!!p.shiny, (e) => e.child(div().font_family(uiFont()).text_size(uiSz(11)).text_color(P.gold).flex_none().child("★")))
          .child(small(`${upper(p.displaySpecies ?? p.species)} Lv ${p.level} · ${p.program?.name ?? "agent"}`, P.paper, 11.5))));
    if (!p.subs.length) return card;
    const statusDotColor = { working: P.working, blocked: P.blocked, done: P.done, idle: P.idle };
    const subBtn = (bid, label, onClick, tipText, bg = P.sea) => div().id(bid).flex_none().px(4).py(1)
      .bg(bg).border(1).border_color(P.line).rounded(3).cursor_pointer()
      .hover((h) => h.bg(P.pick).border_color(P.gold))
      .on_mouse_down("left", stop)
      .tooltip(tipText)
      .on_click(onClick)
      .child(div().font_family(uiFont()).text_size(uiSz(9.5)).text_color(P.paper).child(label));
    return div().id(`hm-slot-wrap-${p.address}`).flex_none().flex().flex_col().gap(2)
      .child(card)
      .child(div().flex_none().ml(10).pl(6).border_l(2).border_color("#5aa0e6").flex().flex_col().gap(2)
        .children(p.subs.map((sub) => {
          const isHook = isHookSubagent(sub);
          const sourceLabel = subagentSourceLabel(sub);
          const shortId = shortSubId(sub);
          const dot = statusDotColor[sub.status] ?? P.idle;
          const elapsed = sub.startedAt ? formatElapsedMs((sub.finishedAt ?? Date.now()) - sub.startedAt) : null;
          const label = sub.name || shortId;
          const subTip = [
            `${label} (${shortId}) · ${sub.status}${elapsed ? ` · ${elapsed}` : ""}`,
            sub.task || null,
            isHook ? `Click to inspect transcript · ${sourceLabel}` : "Click to inspect · hc run sub-agent",
          ].filter(Boolean).join("\n");
          return div().id(`hm-sub-${sub.address}`).flex_none().flex().items_center().justify_between().gap(4).px(5).py(2)
            .bg("#235488").border(1).border_color(sub.status === "working" ? "#68c890" : "#4a88c8").rounded(4).cursor_pointer()
            .hover((h) => h.bg("#2f6dad").border_color(P.gold))
            .tooltip(subTip)
            .on_mouse_down("left", stop)
            .on_click((e) => {
              if (!this.demo) openSubagentInspector(sub, { edition: X.key, anchor: e.bounds ?? null });
            })
            .child(div().flex().items_center().gap(4).min_w(0).flex_1()
              .child(div().w(6).h(6).rounded(3).flex_none().bg(dot))
              .child(div().flex().flex_col().min_w(0).flex_1()
                .child(div().flex().items_center().gap(4).min_w(0)
                  .child(small(clip(label, 12), P.paper, 11))
                  .child(div().font_family(uiFont()).text_size(uiSz(9.5)).text_color("#a8c8ea").flex_none().child(shortId)))
                .when(!!sub.task, (e) => e.child(small(clip(sub.task, 24), "#c8dcf0", 9.5)))))
            .child(div().flex().items_center().gap(2).flex_none()
              .child(subBtn(`hm-sub-pane-${sub.address}`, "Pane", () => {
                if (!this.demo) openSubagentPane(sub, { edition: X.key, place: "right" });
              }, isHook ? "Open transcript inspector in a split pane" : (sub.pane ? "Focus sub-agent pane" : "Open sub-agent terminal in a split pane")))
              .child(subBtn(`hm-sub-chat-${sub.address}`, "Chat", (e) => {
                if (!this.demo) dialogWithSubagent(sub, { edition: X.key, anchor: e.bounds ?? null });
              }, isHook ? `Message parent agent (${sub.parent})` : `Send message to ${sub.subagentId}`))
              .child(subBtn(`hm-sub-stop-${sub.address}`, "×", () => {
                if (!this.demo) stopSubagent(sub);
              }, isHook ? `Interrupt parent turn (${sub.parent})` : `Interrupt sub-agent ${sub.subagentId}`, "#882c24")));
        })));
  }

  townsperson(p, anim, opts = {}) {
    const me = p.focused, ko = p.ko;
    const title = opts.title || p.tabName || p.program?.name || "shell";
    const bin = p.program?.name || p.shellBin || "shell";
    const keyDiff = p.program?.key && !["shell", "program", "agent"].includes(p.program.key)
      && p.program.key.toLowerCase() !== String(bin).toLowerCase();
    const binLabel = keyDiff ? `${bin} (${p.program.key})` : bin;
    const statusLine = ko
      ? `${upper(ko.displaySpecies ?? ko.species)} KO · back in ${bin}`
      : p.status === "working" ? `running ${bin}` : `idle · ${bin}`;
    const tip = [
      title,
      ko ? `${upper(ko.displaySpecies ?? ko.species)} fainted (session crashed back to ${binLabel})` : null,
      !ko && (p.status === "working"
        ? `running ${binLabel}${p.shellBin && p.shellBin !== bin ? ` (in ${p.shellBin})` : ""}`
        : `idle · ${binLabel}`),
      `${p.address} · pane ${p.pane}`,
      p.cwd || null,
    ].filter(Boolean).join("\n");
    const koMon = ko ? div().id(`hm-fko-m-${p.address}`).absolute().left(1).top(4)
      .child(partnerIcon(this.X, ko, false, `hm-fko-${p.address}`, 1, "left")) : null;
    return div().id(`hm-folk-${p.address}`).flex_none().flex().items_center().gap(6).pl(4).pr(8).py(3)
      .bg(me ? P.pick : "#326da8").border(2).border_color(me ? P.gold : ko ? P.blocked : "#5c9ee0").rounded(5).cursor_pointer()
      .hover((s) => s.bg(me ? P.pick : "#3e7ec0").border_color(P.gold))
      .tooltip(tip)
      .on_click(() => run("pane.focus", { pane: p.pane }))
      .child(div().h(34).w(26).flex_none().flex().items_center().justify_center()
        .child(walker(this.X, p.trainer, "down", anim && p.status === "working", `hm-fw-${p.address}`, 1)))
      .when(!!ko, (e) => e.child(div().id(`hm-fko-box-${p.address}`).relative().w(34).h(34).flex_none()
        .child(anim ? koMon.loop("opacity", { from: 0.45, to: 0.78, period: 1100 }) : koMon.opacity(0.65))
        .child(div().absolute().left(15).top(1).children(koStars(`hm-fko-st-${p.address}`, anim, 0.8)))
        .child(div().absolute().right(0).bottom(0).px(2).bg(P.blocked).border(1).border_color(P.line).rounded(2)
          .child(div().font_family(uiFont()).text_size(uiSz(8.5)).text_color(P.paper).child("KO")))))
      .child(div().flex().flex_col().min_w(0).flex_1()
        .child(small(title, P.paper, 13))
        .child(small(statusLine, ko ? "#ffc0b4" : "#d4e8fc", 11.5)));
  }

  spaceRow(r, map, ps, all, demoData = null, { sortMode = "manual", pinnedSet = new Set(), anim = true, shownId = null } = {}) {
    const X = this.X, { w, g, tree } = r;
    const t = map[w.id];
    const whereKey = r.ghost ? null : (this.demo ? w.folder : whereOf(w, ps));
    const pr = whereKey && g ? (this.demo ? demoData?.prFor(whereKey) : gitStore.prFor(whereKey)) : null;
    const gb = gymBadge(pr);
    const pinKey = pinKeyOf(r);
    const pinned = Boolean(pinKey && pinnedSet.has(pinKey));
    const color = repoColor(g?.repo ?? w.folder ?? w.id);
    const active = Boolean(w.active || r.holdsActive);
    const isSelfFocused = Boolean(w.active || (shownId && w.id === shownId));
    const status = r.shut ? (r.hiddenStatus ?? w.status) : w.status;
    const agents = w.tabs?.length ?? 0;
    const collapsible = !tree && r.kids > 0;
    const state = r.ghost
      ? null
      : gitState(this.demo && g ? { ...g, checkedAt: Date.now() } : g, { known: this.demo || r.gitKnown === true });
    const place = g ? placeText({ name: w.name, repo: g.name, branch: g.branch, tree }) : { tail: "", tip: null };
    const location = tree ? (r.route ?? "Route") : (t?.name ?? "ROUTE");
    const subText = r.ghost ? "Repository group" : [place.tail, location].filter(Boolean).join(" · ");
    const tipParts = [
      w.folder || g?.top,
      w.machine ? `Machine: ${w.machine}` : "This computer",
      state?.detail,
      `${agents} tab${agents === 1 ? "" : "s"}`,
      r.kids ? `${r.kids} worktree${r.kids === 1 ? "" : "s"}` : null,
      prTip(pr),
    ].filter(Boolean);
    const tip = tipParts.join("\n") || null;

    const prToneColor = { merged: "#c084fc", closed: P.blocked, draft: "#9aa4b2", pass: P.working, pending: P.gold, fail: P.blocked, open: "#78c0f8", gold: P.gold, dim: "#9aa4b2" };
    const gitTone = !state ? null : (state.kind === "diverged" && state.ahead > 0 && state.behind === 0
      ? { bg: "#1e5585", fg: "#e4f6ff", border: "#58b8f8" }
      : {
          clean: { bg: "#245f48", fg: "#e8fff0", border: "#58d080" },
          dirty: { bg: "#8a5318", fg: "#fff2c0", border: "#f8b838" },
          diverged: { bg: "#8a5318", fg: "#fff2c0", border: "#f8b838" },
          conflict: { bg: "#8f2f24", fg: "#ffffff", border: "#f87050" },
        }[state.kind] ?? null);

    const isDropTarget = this.pressed && this.over === w.id && this.pressed !== w.id;
    const rowIdx = (this.lastFlat ?? []).indexOf(r);
    const keySelected = rowIdx >= 0 && rowIdx === this.sel;
    const canDrag = !r.ghost && sortMode === "manual";

    const ui = uiFont();
    return div().id(`hm-town-${w.id}`).relative().flex_none().flex().items_center().gap(5)
      .pl(tree ? 8 : 5).pr(6).py(tree ? 3 : 4).rounded(5).cursor_pointer()
      .bg(active ? "#24578c" : keySelected ? P.slot : tree ? "#1d466f" : "#235785")
      .border(2).border_color(active ? P.gold : keySelected ? "#78a8d8" : tree ? "#00000000" : "#4a88c8")
      .hover((e) => e.bg(active ? "#2b6598" : "#2d679b").border_color(active ? P.gold : "#68aaf0"))
      .when(this.pressed === w.id && this.over !== w.id, (e) => e.opacity(0.5))
      .when(isDropTarget, (e) => e.child(div().absolute().left(0).right(0).bottom(-1).h(2).bg(P.gold)))
      .when(!!tip, (e) => e.tooltip(tip))
      .on_mouse_down("left", () => {
        if (canDrag) { this.pressed = w.id; this.over = w.id; }
      })
      .on_mouse_move((_e, cx) => {
        if (!this.pressed || !canDrag) return;
        const src = all.find((s) => s.id === this.pressed);
        const over = src && (src.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_mouse_up("left", (e, cx) => {
        const from = this.pressed, over = this.over;
        this.pressed = null; this.over = null;
        if (canDrag && from && over === w.id && from !== w.id) {
          this.lastSingleToggle = null;
          const idx = all.findIndex((s) => s.id === w.id);
          if (idx !== -1) run("space.move", { id: from, index: idx + 1 });
        } else if (r.ghost || !canDrag || from === w.id) {
          const nowMs = Date.now();
          const decision = resolveSpaceClick({
            id: w.id,
            ghost: !!r.ghost,
            collapsible,
            shut: !!r.shut,
            isFocused: isSelfFocused,
            clickCount: e?.click_count ?? 1,
            nowMs,
            lastSingleToggle: this.lastSingleToggle,
          });
          if (decision.action === "toggle") {
            this.toggleShut(memberKey(r), r.shut);
            this.lastSingleToggle = decision.recordSingleToggle ? { id: w.id, at: nowMs } : null;
          } else if (decision.action === "select") {
            this.lastSingleToggle = null;
            if (!this.demo) {
              if (shared("herdrmon.flyDestination")) setShared("herdrmon.flyDestination", null);
              run("space.select", { id: w.id });
            }
          }
        }
        cx.notify();
      })
      .on_mouse_down("right", (e) => this.openMenu(r, e, pr, pinned))
      .when(!!tree, (e) => e.child(div().flex_none().font_family(ui).text_size(uiSz(11)).text_color(color).child(tree)))
      .when(!tree, (e) => e.child(div().w(3).h(22).rounded(2).flex_none().bg(color).opacity(r.ghost ? 0.5 : 1)))
      .when(!tree && (collapsible || r.shut), (e) => e.child(div().id(`hm-fold-${w.id}`).flex_none().flex().items_center().justify_center().p(2).rounded(3).cursor_pointer()
        .hover((s) => s.bg(P.slot))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.toggleShut(memberKey(r), r.shut); cx.notify(); })
        .tooltip(r.shut ? `Expand ${r.hidden} worktree${r.hidden === 1 ? "" : "s"}` : `Collapse ${r.kids} worktree${r.kids === 1 ? "" : "s"}`)
        .child(chevron(r.shut, { size: 15, color: r.shut ? P.gold : "#c8dcf0" }))))
      .child(div().flex().flex_col().flex_1().min_w(0)
        .child(div().flex().items_center().gap(4).min_w(0)
          .when(pinned, (e) => e.child(div().id(`hm-pin-${w.id}`).flex_none().p(1).rounded(3).cursor_pointer()
            .hover((s) => s.bg(P.slot))
            .tooltip("Pinned — click to unpin")
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); if (!this.demo) this.togglePin(pinKey); })
            .child(svg("mods/herdrmon/icons/pin.svg").size(11).text_color(P.gold))))
          .child(div().flex_1().min_w(0).truncate().child(small(w.name, r.ghost ? "#c8dcf0" : P.paper, tree ? 12 : 13))))
        .child(small(subText, "#a8c0d8", 11)))
      .child(div().flex_none().flex().items_center().gap(4)
        .when(!!gb, (e) => e.child(div().id(`hm-pr-${w.id}`).flex_none().px(4).py(1).rounded(3).bg(P.line)
          .border(1).border_color(prToneColor[gb.tone] ?? "#4a88c8").cursor_pointer()
          .hover((s) => s.bg(P.slot))
          .tooltip(pr ? `${prTip(pr)}${pr.url ? "\nClick to open on GitHub" : ""}` : null)
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); if (pr?.url) openUrl(pr.url); })
          .child(div().font_family(ui).font_semibold().text_size(uiSz(10)).text_color(prToneColor[gb.tone] ?? P.paper).child(gb.text))))
        .when(!!state && !!gitTone, (e) => e.child(div().id(`hm-git-state-${w.id}`).flex_none().px(5).py(1).rounded(3)
          .bg(gitTone.bg).border(1).border_color(gitTone.border).when(state.stale, (el) => el.opacity(0.82)).tooltip(state.detail)
          .child(div().font_family(ui).font_semibold().text_size(uiSz(10.5)).text_color(gitTone.fg).child(state.text))))
        .when(!!status, (e) => e.child(spaceStatus(X, status, `hm-spst-${w.id}`, anim))));
  }
}
