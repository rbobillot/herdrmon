// The left column, top to bottom of the window:
//   PartyHead: 40 px Emerald header matching the bar (room for macOS traffic lights, + space, Fly)
//   Party: TEAM (shown space's agents), TOWNSFOLK (shells), and SPACES (grouped worktrees,
//          unusual git status, optional Gym PR badges, filter, drag-to-reorder, right-click menu).

import { div } from "gpui-kit";
import { Input, InputState, ScrollHandle } from "gpui-base";
import { checking, exec, focused, machines, openOverlay, panes, run, setShared, shared, spaces } from "herdr";
import { P, UI, txt, upper, clip, partnerIcon, walker, stateWord, animOn, shouldHop } from "./kit.js";
import { cast, demoSpaces, demoTown, towns } from "./model.js";
import { gitStore, netEnabled } from "./git.js";
import { collapseRows, filterBlocks, gymBadge, memberKey, nestSpaces, placeText, prTip, repoColor, toBlocks, whereOf } from "./spaces.js";

const stop = (_e, cx) => cx.stop_propagation();
const small = (s, color = P.shade, size = 12) => div().font_family(UI).text_size(size).text_color(color).truncate().child(String(s ?? ""));
const miniBtn = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id).flex_none().px(5).py(1)
  .bg(active ? P.pick : P.sea).border(1).border_color(P.line).rounded(3).cursor_pointer()
  .hover((s) => s.bg(active ? P.pick : P.seaHi))
  .on_mouse_down("left", stop)
  .when(!!tip, (e) => e.tooltip(tip))
  .on_click(onClick)
  .child(div().font_family(UI).text_size(10.5).text_color(P.paper).child(label));

export class PartyHead {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; }

  render() {
    const X = this.X;
    return div().id("hm-party-head").size_full().flex().items_center().justify_between().pl(80).pr(8).bg(P.emeraldLo)
      .child(txt(X.region, { size: 15, color: P.gold, shadow: P.line }))
      .child(div().flex().items_center().gap(4)
        .child(miniBtn("hm-ph-fly", "Fly", () => { if (!this.demo) openOverlay({ mod: "herdrmon", props: { role: "fly", edition: X.key }, kind: "popup", width: 660, height: 480 }); }, { tip: "Town Map (Fly) — jump to a space" }))
        .child(miniBtn("hm-ph-new", "+ New", () => { if (!this.demo) run("space.new", {}); }, { tip: "New space" })));
  }
}

export default class Party {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.filtering = false;
    this.query = "";
    this.sel = -1;
    this.pressed = null;
    this.over = null;
    this.foldedMachines = new Set();
    try { this.shutSections = JSON.parse(localStorage.getItem("herdrmon.sections") ?? "{}"); } catch { this.shutSections = {}; }
    if (!this.shutSections || typeof this.shutSections !== "object" || Array.isArray(this.shutSections)) this.shutSections = {};
    this.input = InputState.new({ placeholder: "Filter spaces, branches…" });
    this.input.on("change", () => {
      this.query = String(this.input.value() ?? "");
      cx.notify();
    });
    this.input.on("submit", () => this.selectHighlighted());
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
  }

  close() {
    this.unsub?.();
    this.scroll?.release();
  }

  toggleSection(key, cx) {
    this.shutSections[key] = !this.shutSections[key];
    try { localStorage.setItem("herdrmon.sections", JSON.stringify(this.shutSections)); } catch {}
    cx.notify();
  }

  toggleFilter(cx) {
    this.filtering = !this.filtering;
    if (!this.filtering) {
      this.query = "";
      this.input.set_value("");
    } else {
      this.input.focus();
      cx.timer.after(30, () => this.input?.focus());
    }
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
    openOverlay({ mod: "herdrmon", props: { role: "fly", edition: this.X.key }, kind: "popup", width: 660, height: 480 });
  }

  openMenu(r, e, pr) {
    const shutAll = Array.isArray(shared("herdrmon.shut")) ? shared("herdrmon.shut") : [];
    const key = memberKey(r);
    const p = e?.position ? { x: Math.round(e.position.x), y: Math.round(e.position.y) } : undefined;
    openOverlay({
      mod: "herdrmon",
      kind: "popup",
      width: 230,
      height: 290,
      ...(p ? { at: p } : {}),
      props: {
        role: "space-menu",
        edition: this.X.key,
        id: r.w.id,
        name: r.w.name,
        key,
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

  render() {
    const X = this.X, fs = focused();
    const demoData = this.demo ? demoSpaces(X) : null;
    const all = this.demo ? demoData.all : spaces();
    const ps = this.demo ? [] : panes();
    const git = this.demo ? demoData.git : gitStore.snapshot();
    const shown = this.demo ? demoData.all[0] : all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    const list = cast(X, { space: shown?.id, demo: this.demo });
    const team = list.filter((p) => p.kind === "agent"), folk = list.filter((p) => p.kind === "shell");
    const map = this.demo ? demoData.map : towns(X, all, git, ps);
    const town = this.demo ? demoTown(X) : map[shown?.id];
    const townLabel = town ? `${town.name}${town.sub ? ` · ${upper(town.sub)}` : ""}` : "";
    const anim = animOn();
    const prOf = (r) => (r.g ? (this.demo ? demoData.prFor(r.w.folder) : gitStore.prFor(whereOf(r.w, ps))) : null);

    const shutSet = new Set(Array.isArray(shared("herdrmon.shut")) ? shared("herdrmon.shut") : []);
    const rawList = all.map((w, i) => ({ w, i, g: git[this.demo ? w.folder : whereOf(w, ps)] ?? null }));
    const nested = nestSpaces(rawList);
    const blocks = filterBlocks(toBlocks(nested), this.query, (w) => map[w.id], prOf);
    const drawn = this.query ? blocks.flat().map((r) => ({ ...r, kids: 0 })) : collapseRows(blocks.flat(), shutSet);
    this.lastFlat = drawn;

    const remote = [...new Set([...drawn.map((r) => r.w.machine).filter(Boolean), ...machines().map((m) => m.name).filter(Boolean)])].sort();
    const multiMachine = remote.length > 0;
    const machineList = multiMachine ? [null, ...remote] : [null];
    const spaceEls = machineList.flatMap((m) => {
      const mine = multiMachine ? drawn.filter((r) => (r.w.machine ?? null) === m) : drawn;
      if (!multiMachine) return mine.map((r) => this.spaceRow(r, map, ps, all));
      if (!mine.length && this.query) return [];
      const folded = this.foldedMachines.has(m);
      const head = div().id(`hm-m-${m ?? "local"}`).flex_none().flex().items_center().justify_between().px(6).py(3).mt(2)
        .bg(P.seaLo).rounded(3).cursor_pointer().hover((s) => s.bg(P.slot))
        .on_click((_e, cx) => { folded ? this.foldedMachines.delete(m) : this.foldedMachines.add(m); cx.notify(); })
        .child(small(`${folded ? "▸" : "▾"} ${m ?? "This computer"}`, "#c8dcf0", 11))
        .child(small(String(mine.filter((r) => !r.ghost).length), "#a8c0d8", 11));
      return [head, ...(folded ? [] : mine.map((r) => this.spaceRow(r, map, ps, all)))];
    });

    const shutTeam = !!this.shutSections.team;
    const shutFolk = !!this.shutSections.folk;
    const shutSpaces = !!this.shutSections.spaces;

    const netOn = netEnabled();
    return div().size_full().pl(6).pt(6).pb(6).bg(P.emeraldLo)
      .child(div().id("hm-party").size_full().flex().flex_col().gap(6).p(6).bg(P.sea).overflow_hidden()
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
        .child(this.title("team", "TEAM", townLabel, shutTeam ? `${team.length} agent${team.length === 1 ? "" : "s"}` : "agents in this space", shutTeam))
        .when(!shutTeam, (e) => e.child(div().id("hm-slots").flex_none().flex().flex_col().gap(4)
          .children(team.map((p) => this.slot(p, anim)))
          .when(!team.length, (el) => el.child(div().p(8).bg(P.slotLo).rounded(6).child(small("No agent in this space yet. Start one and its Pokémon joins the team.", P.paper)).whitespace_normal()))))
        .when(folk.length > 0, (e) => e.child(this.title("folk", "TOWNSFOLK", "", shutFolk ? `${folk.length} shell${folk.length === 1 ? "" : "s"}` : "shells in this space", shutFolk))
          .when(!shutFolk, (el) => el.child(div().flex_none().flex().flex_col().gap(3).children(folk.map((p) => this.townsperson(p, anim))))))
        .child(this.spacesHeader(all.length, netOn, shutSpaces))
          .when(!shutSpaces && this.filtering, (el) => el.child(div().flex_none().px(6).py(3).bg(P.paper).border(2).border_color(P.line).rounded(4)
            .child(Input.new(this.input).h(22).text_size(12).text_color(P.ink))))
          .when(!shutSpaces, (el) => el.child(div().id("hm-towns").flex_1().min_h(0).flex().flex_col().gap(2).overflow_y_scroll().track_scroll(this.scroll)
            .on_mouse_up("left", (_e, cx) => { if (this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
            .children(spaceEls.length ? spaceEls : [div().p(8).child(small("No matching spaces.", "#c8dcf0", 12))])))
        .when(shutSpaces, (e) => e.child(div().flex_1())));
  }

  spacesHeader(count, netOn, shut) {
    return div().id("hm-sp-head").flex_none().flex().flex_col().px(8).py(4).bg(P.seaLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().hover((s) => s.bg(P.slot))
      .on_click((_e, cx) => this.toggleSection("spaces", cx))
      .child(div().flex().items_center().justify_between().gap(4)
        .child(div().flex().items_center().gap(4)
          .child(div().font_family(UI).text_size(12).text_color("#a8c0d8").child(shut ? "▸" : "▾"))
          .child(txt("SPACES", { size: 15, color: P.paper, shadow: P.line })))
        .child(div().flex().items_center().gap(3)
          .child(miniBtn("hm-sp-filter", "/", (e, cx) => { cx.stop_propagation(); if (shut) this.toggleSection("spaces", cx); this.toggleFilter(cx); }, { active: this.filtering, tip: "Filter spaces" }))
          .child(miniBtn("hm-sp-net", netOn ? "PRs on" : "PRs off", (_e, cx) => { cx.stop_propagation(); setShared("herdrmon.net", !netOn); }, { active: netOn, tip: netOn ? "PR checks & git fetch enabled (click to turn off)" : "PR checks & git fetch disabled (click to turn on)" }))
          .child(miniBtn("hm-sp-fly", "Map", (_e, cx) => { cx.stop_propagation(); this.openFly(); }, { tip: "Open Hoenn Town Map (Fly)" }))))
      .child(small(`${this.X.region} · ${count} space${count === 1 ? "" : "s"}`, "#a8c0d8", 11));
  }

  title(key, left, right, hint, shut = false) {
    return div().id(`hm-sec-${key}`).flex_none().flex().flex_col().px(8).py(4).bg(P.seaLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().hover((s) => s.bg(P.slot))
      .on_click((_e, cx) => this.toggleSection(key, cx))
      .child(div().flex().items_center().justify_between().gap(6)
        .child(div().flex().items_center().gap(4)
          .child(div().font_family(UI).text_size(12).text_color("#a8c0d8").child(shut ? "▸" : "▾"))
          .child(txt(left, { size: 16, color: P.paper, shadow: P.line })))
        .child(txt(clip(right, 20), { size: 12, color: P.gold, shadow: P.line })))
      .child(small(hint, "#a8c0d8", 11));
  }

  slot(p, anim) {
    const X = this.X, me = p.focused;
    return div().id(`hm-slot-${p.address}`).flex_none().flex().items_center().gap(6).pl(2).pr(8).py(4)
      .bg(me ? P.pick : P.slot).border(2).border_color(me ? P.pickLo : P.slotLo).rounded(6).cursor_pointer()
      .hover((s) => s.border_color(P.gold))
      .on_click(() => run("agent.focus", { terminal: p.address }))
      .child(partnerIcon(X, p, shouldHop(p, anim), `hm-si-${p.address}`))
      .child(div().flex().flex_col().gap(3).flex_1().min_w(0)
        .child(txt(clip(p.tabName || p.name, 20), { size: 16, color: P.paper, shadow: P.line }))
        .child(small(`${upper(p.displaySpecies ?? p.species)}  Lv ${p.level}  ·  ${p.program?.name ?? "agent"}`, P.paper))
        .child(div().flex().items_center().gap(8)
          .child(div().px(5).py(1).bg(P.line).rounded(3).child(stateWord(p.status)))
          .when(p.subs.length > 0, (e) => e.child(small(`+${p.subs.length} sub-agent${p.subs.length > 1 ? "s" : ""}`, P.gold)))));
  }

  townsperson(p, anim) {
    return div().id(`hm-folk-${p.address}`).flex_none().flex().items_center().gap(6).pr(8).bg(p.focused ? P.pick : P.slotLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().on_click(() => run("pane.focus", { pane: p.pane }))
      .child(div().h(36).w(32).overflow_hidden().child(walker(this.X, p.trainer, "down", anim && p.status === "working", `hm-fw-${p.address}`)))
      .child(div().flex().flex_col().min_w(0).flex_1()
        .child(small(p.tabName || "shell", P.paper, 13))
        .child(small(p.status === "working" ? `running ${p.program?.name}` : "idle shell")));
  }

  spaceRow(r, map, ps, all) {
    const { w, g, tree } = r;
    const t = map[w.id];
    const whereKey = r.ghost ? null : (this.demo ? w.folder : whereOf(w, ps));
    const pr = whereKey && g ? (this.demo ? demoSpaces(this.X).prFor(whereKey) : gitStore.prFor(whereKey)) : null;
    const gb = gymBadge(pr);
    const place = g ? placeText({ name: w.name, repo: g.name, branch: g.branch, tree }) : { tail: "", tip: null };
    const color = repoColor(g?.repo ?? w.folder ?? w.id);
    const active = Boolean(w.active || r.holdsActive);
    const status = r.shut ? (r.hiddenStatus ?? w.status) : w.status;
    const agents = w.tabs?.length ?? 0;
    const collapsible = !tree && r.kids > 0;
    const tipParts = [w.folder || g?.top, place.tip, prTip(pr)].filter(Boolean);
    const tip = tipParts.join("\n") || null;

    const prToneColor = { gold: P.gold, pass: P.working, pending: P.gold, fail: P.blocked, open: "#78c0f8", dim: P.shade };
    const gitBits = [];
    if (g?.ahead > 0) gitBits.push(`↑${g.ahead}`);
    if (g?.behind > 0) gitBits.push(`↓${g.behind}`);
    if (g?.dirty > 0) gitBits.push(`*${g.dirty}`);

    const subText = r.ghost
      ? `${r.kids} worktree${r.kids > 1 ? "s" : ""}`
      : tree
        ? `${r.route ?? "Route"}${place.tail ? ` · ${place.tail}` : ""} · ${agents} tab${agents === 1 ? "" : "s"}`
        : `${t?.name ?? "ROUTE"}${place.tail ? ` · ${place.tail}` : ""} · ${agents} tab${agents === 1 ? "" : "s"}`;

    const isDropTarget = this.pressed && this.over === w.id && this.pressed !== w.id;
    const rowIdx = (this.lastFlat ?? []).indexOf(r);
    const keySelected = rowIdx >= 0 && rowIdx === this.sel;

    return div().id(`hm-town-${w.id}`).relative().flex_none().flex().items_center().gap(5)
      .pl(tree ? 12 : 4).pr(5).py(tree ? 2 : 3).rounded(4).cursor_pointer()
      .bg(active ? P.seaHi : keySelected ? P.slot : "#00000000")
      .border(2).border_color(active ? P.gold : keySelected ? "#78a8d8" : "#00000000")
      .hover((e) => e.bg(P.seaHi))
      .when(this.pressed === w.id && this.over !== w.id, (e) => e.opacity(0.5))
      .when(isDropTarget, (e) => e.child(div().absolute().left(0).right(0).bottom(-1).h(2).bg(P.gold)))
      .when(!!tip, (e) => e.tooltip(tip))
      .on_mouse_down("left", () => {
        if (!r.ghost) { this.pressed = w.id; this.over = w.id; }
      })
      .on_mouse_move((_e, cx) => {
        if (!this.pressed || r.ghost) return;
        const src = all.find((s) => s.id === this.pressed);
        const over = src && (src.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_mouse_up("left", (e, cx) => {
        const from = this.pressed, over = this.over;
        this.pressed = null; this.over = null;
        if (r.ghost) {
          this.toggleShut(memberKey(r), r.shut);
          cx.notify();
          return;
        }
        if (from && over === w.id && from !== w.id) {
          const idx = all.findIndex((s) => s.id === w.id);
          if (idx !== -1) run("space.move", { id: from, index: idx + 1 });
        } else if (from === w.id) {
          run("space.select", { id: w.id });
          if (e?.click_count === 2 && collapsible) this.toggleShut(memberKey(r), r.shut);
        }
        cx.notify();
      })
      .on_mouse_down("right", (e) => this.openMenu(r, e, pr))
      .when(!!tree, (e) => e.child(div().flex_none().font_family(UI).text_size(11).text_color(color).child(tree)))
      .when(!tree, (e) => e.child(div().w(3).h(22).rounded(2).flex_none().bg(color).opacity(r.ghost ? 0.5 : 1)))
      .child(div().flex().flex_col().flex_1().min_w(0)
        .child(div().flex().items_center().gap(4).min_w(0)
          .child(div().flex_1().min_w(0).truncate().child(small(w.name, r.ghost ? "#c8dcf0" : P.paper, tree ? 12 : 13)))
          .when(gitBits.length > 0, (e) => e.child(div().flex_none().font_family(UI).text_size(10.5)
            .text_color(g?.dirty ? P.gold : "#a8c0d8").child(gitBits.join(" "))))
          .when(!!gb, (e) => e.child(div().id(`hm-pr-${w.id}`).flex_none().px(4).rounded(3).bg(P.line).cursor_pointer()
            .hover((s) => s.bg(P.slot))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); if (pr?.url) exec("open", [pr.url]).catch(() => null); })
            .child(div().font_family(UI).text_size(10).text_color(prToneColor[gb.tone] ?? P.paper).child(gb.text)))))
        .child(small(subText, "#a8c0d8", 11)))
      .when(!!status, (e) => e.child(stateWord(status, 11)))
      .when(collapsible || r.shut, (e) => e.child(div().id(`hm-fold-${w.id}`).flex_none().px(3).py(1).rounded(3).cursor_pointer()
        .hover((s) => s.bg(P.slot))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.toggleShut(memberKey(r), r.shut); cx.notify(); })
        .child(div().font_family(UI).text_size(10.5).text_color("#c8dcf0").child(r.shut ? `▸${r.hidden}` : "▾"))));
  }
}
