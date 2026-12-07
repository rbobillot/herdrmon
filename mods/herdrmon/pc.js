// PC Boxes: the Sanctuary's herd shown as Lanette's PC. Boxes of 6 × 5 party icons on Emerald's
// baked wallpapers, a hand cursor, the Gen 3 preview panel and a REPLY / OPEN PANES / CANCEL menu.
// It runs inside the Sanctuary role (same data, filters, speech polling and actions); `view` is
// that Sanctuary instance, which keeps the cursor across renders.

import { div, image } from "gpui-kit";
import { closeOverlay } from "herdr";
import { P, animOn, copyText, front, icon, txt, uiFont, uiSz } from "./kit.js";
import { BOX_COLS, BOX_SLOTS, pcBoxes, pcFind, pcMarks, pcMove } from "./pc-model.js";
import { SANCTUARY_FILTERS, SANCTUARY_GROUPS } from "./sanctuary-model.js";

const SCREEN_W = 240, SCREEN_H = 160, PANEL_W = 80, BOX_X = 80, BOX_Y = 8;
// The Box interior spans y 24–136 inside its 160 × 144 wallpaper; icons are 32 × 32 in 24 × 22 cells.
const CELL_W = 24, CELL_H = 22, GRID_X = 8, GRID_Y = 27;
const MENU = Object.freeze([
  { key: "reply", label: "REPLY" },
  { key: "open-panes", label: "OPEN PANES" },
  { key: "cancel", label: "CANCEL" },
]);
const stop = (_event, cx) => cx.stop_propagation();

/** Keep the hand on a real Box and slot, following the selected agent when it moves. */
function settle(view, boxes) {
  const found = view.selected ? pcFind(boxes, view.selected) : null;
  if (found && view.pcFollow !== false) {
    view.pcBox = found.box;
    view.pcSlot = found.slot;
  }
  view.pcBox = Math.min(Math.max(0, view.pcBox ?? 0), boxes.length - 1);
  view.pcSlot = Math.min(Math.max(0, view.pcSlot ?? 0), BOX_SLOTS - 1);
  view.pcFollow = true;
  const person = boxes[view.pcBox].slots[view.pcSlot];
  if (person) view.selected = person.address;
}

function pick(view, box, slot, cx) {
  view.pcBox = box;
  view.pcSlot = slot;
  view.pcFollow = false;
  const person = view.pcBoxes?.[box]?.slots[slot];
  if (person) view.select(person.address, cx);
  else cx?.notify?.();
}

function choose(view, key, person, cx) {
  view.pcMenu = null;
  if (key === "reply") view.openReply(person);
  else if (key === "open-panes") view.focusPerson(person, { reopen: true });
  cx?.notify?.();
}

/** Keyboard: arrows move the hand (past an edge to the next Box), Enter/A opens the menu, J jumps. */
export function pcKey(view, event, cx, { filter, grouping, filterKey, groupKey, overlay }) {
  const key = String(event.key ?? "").toLowerCase();
  const boxes = view.pcBoxes ?? [];
  const person = boxes[view.pcBox]?.slots[view.pcSlot] ?? null;
  const menu = view.pcMenu;
  if (menu) {
    const items = menu.kind === "jump" ? boxes : MENU;
    if (key === "up" || key === "down") {
      menu.index = (menu.index + (key === "up" ? items.length - 1 : 1)) % items.length;
      cx.notify();
    } else if (key === "enter" || key === "space" || key === "a") {
      if (menu.kind === "jump") { view.pcMenu = null; pick(view, menu.index, 0, cx); }
      else choose(view, MENU[menu.index].key, person, cx);
    } else if (key === "escape" || key === "b") {
      view.pcMenu = null;
      cx.notify();
    } else return;
    cx.stop_propagation();
    return;
  }
  if (["left", "right", "up", "down"].includes(key)) {
    const next = pcMove(view.pcSlot, key, boxes.length);
    pick(view, (view.pcBox + next.box + boxes.length) % boxes.length, next.slot, cx);
  } else if ((key === "enter" || key === "space" || key === "a") && person) {
    view.pcMenu = { kind: "menu", index: 0 };
    cx.notify();
  } else if (key === "r" && person) {
    view.openReply(person);
  } else if (key === "o" && person) {
    view.focusPerson(person, { reopen: true });
  } else if (key === "j") {
    view.pcMenu = { kind: "jump", index: view.pcBox };
    cx.notify();
  } else if (key === "f") {
    view.cycleState(filterKey, SANCTUARY_FILTERS, filter, cx);
  } else if (key === "g") {
    view.cycleState(groupKey, SANCTUARY_GROUPS, grouping, cx);
  } else if (key === "v") {
    view.switchView?.(cx);
  } else if (key === "escape" && overlay) {
    closeOverlay(overlay);
  } else return;
  cx.stop_propagation();
}

function marks(person, s) {
  return div().flex().gap(2 * s).children(pcMarks(person).map((mark, i) => div().id(`hm-pc-mark-${i}`)
    .text_size(6 * s).text_color(mark.on ? (i === 1 ? "#e83828" : "#303030") : "#b8b8b0").tooltip(mark.tip)
    .child(mark.glyph)));
}

function preview(view, person, s, speech) {
  const X = view.X, ui = uiFont();
  const line = (text, opts = {}) => txt(text, { size: opts.size ?? 5.5 * s, color: opts.color ?? P.ink, shadow: opts.shadow ?? P.shade, scale: false });
  return div().id("hm-pc-preview").absolute().left(0).top(0).w(PANEL_W * s).h(SCREEN_H * s).flex().flex_col()
    .bg("#f0e8c8").border_r(2).border_color(P.line)
    .child(div().h(76 * s).flex().items_center().justify_center().bg("#a8d0f0").border_b(2).border_color(P.line)
      .when(!!person, (e) => e.child(front(X, person.visualSpecies ?? person.species, 64 * s, !!person.shiny))))
    .child(div().flex().flex_col().gap(2 * s).px(4 * s).py(3 * s).min_w(0)
      .when(!person, (e) => e.child(line("—", { color: P.creamLo })))
      .when(!!person, (e) => e
        .child(div().truncate().child(line(String(person.tabName || person.name || "AGENT").toUpperCase(), { color: P.line })))
        .child(div().w_full().flex().justify_between().gap(3 * s)
          .child(div().truncate().child(line(String(person.displaySpecies ?? person.species ?? "").toUpperCase())))
          .child(line(`Lv${person.level ?? 5}`)))
        .child(marks(person, s))
        .child(div().flex().flex_col()
          .child(line("ITEM", { size: 5 * s, color: "#806838", shadow: null }))
          .child(div().truncate().child(line(person.program?.name || person.shellBin || "—"))))
        .when(!!speech, (el) => el.child(div().overflow_hidden().max_h(28 * s)
          .child(copyText(`hm-pc-speech-${person.key ?? person.name ?? "agent"}`, speech, { size: 5.5 * s, color: P.ink }))))));
}

function box(view, boxes, s, anim) {
  const X = view.X, current = boxes[view.pcBox], wall = X.art.pc?.wallpapers?.[current.wallpaper];
  const cells = current.slots.map((person, slot) => {
    const col = slot % BOX_COLS, row = Math.floor(slot / BOX_COLS);
    const x = GRID_X + col * CELL_W, y = GRID_Y + row * CELL_H;
    return div().id(`hm-pc-slot-${slot}`).absolute().left(x * s).top(y * s).w(CELL_W * s).h(CELL_H * s).cursor_pointer()
      .on_mouse_down("left", stop)
      .on_click((_event, cx) => {
        if (view.pcSlot === slot && person) { view.pcMenu = { kind: "menu", index: 0 }; cx.notify(); }
        else pick(view, view.pcBox, slot, cx);
      })
      .when(!!person, (e) => e.tooltip(`${person.tabName || person.name} · ${person.status}`)
        .child(div().absolute().left((CELL_W / 2 - 16) * s).top((CELL_H / 2 - 16) * s)
          .child(icon(X, person.visualSpecies ?? person.species, anim && person.status === "working" && slot === view.pcSlot ? "fast" : false,
            `hm-pc-icon-${slot}`, s, !!person.shiny))));
  });
  const hand = X.art.pc?.hand;
  const col = view.pcSlot % BOX_COLS, row = Math.floor(view.pcSlot / BOX_COLS);
  const handX = GRID_X + col * CELL_W + 2, handY = GRID_Y + row * CELL_H - 18;
  const arrow = (id, label, delta, x) => div().id(id).absolute().left(x * s).top(5 * s).w(12 * s).h(12 * s)
    .flex().items_center().justify_center().cursor_pointer().text_size(9 * s).text_color(P.paper)
    .bg("#303030a0").rounded(2 * s).hover((st) => st.bg(P.pick))
    .on_mouse_down("left", stop)
    .on_click((_event, cx) => pick(view, (view.pcBox + delta + boxes.length) % boxes.length, view.pcSlot, cx))
    .child(label);
  return div().id("hm-pc-box").absolute().left(BOX_X * s).top(BOX_Y * s).w(160 * s).h(144 * s)
    .child(wall ? image(`${X.dir}/${wall.file}`).absolute().left(0).top(0).w(160 * s).h(144 * s)
      : div().absolute().left(0).top(0).w(160 * s).h(144 * s).bg(P.sea).border(2).border_color(P.line))
    .child(div().id("hm-pc-box-name").absolute().left(18 * s).top(3 * s).w(124 * s).h(18 * s).flex().items_center().justify_center()
      .cursor_pointer().on_mouse_down("left", stop)
      .on_click((_event, cx) => { view.pcMenu = { kind: "jump", index: view.pcBox }; cx.notify(); })
      .tooltip("J · Jump to another Box")
      .child(txt(current.name, { size: 8 * s, color: "#303030", shadow: "#f8f8f8", scale: false })))
    .when(boxes.length > 1, (e) => e.child(arrow("hm-pc-prev", "◀", -1, 2)).child(arrow("hm-pc-next", "▶", 1, 146)))
    .children(cells)
    .when(!!hand, (e) => e.child(div().id("hm-pc-hand").absolute().left(handX * s).top(handY * s).w(32 * s).h(32 * s)
      .overflow_hidden()
      .child(image(`${X.dir}/${hand.file}`).absolute().left(0).top(0).w(32 * s).h(32 * s * hand.frames))));
}

function menuWindow(view, boxes, person, s) {
  const menu = view.pcMenu;
  if (!menu) return null;
  const items = menu.kind === "jump"
    ? boxes.map((b, i) => ({ key: `box-${i}`, label: b.name, extra: `${b.count}${b.needs ? ` ▲${b.needs}` : ""}` }))
    : MENU;
  const rows = items.map((item, i) => div().id(`hm-pc-menu-${item.key}`).flex().items_center().justify_between().gap(6 * s)
    .px(4 * s).py(1 * s).cursor_pointer().rounded(2 * s)
    .hover((st) => st.bg("#f8d0c8"))
    .on_mouse_down("left", stop)
    .on_click((_event, cx) => {
      if (menu.kind === "jump") { view.pcMenu = null; pick(view, i, 0, cx); }
      else choose(view, item.key, person, cx);
    })
    .child(div().flex().items_center().gap(3 * s)
      .child(div().w(6 * s).text_size(7 * s).text_color(P.line).child(i === menu.index ? "▶" : ""))
      .child(txt(item.label, { size: 7.5 * s, color: P.ink, shadow: P.shade, scale: false })))
    .when(!!item.extra, (e) => e.child(txt(item.extra, { size: 6.5 * s, color: item.extra.includes("▲") ? "#e83828" : P.ink, shadow: null, scale: false }))));
  const title = menu.kind === "jump" ? "JUMP TO WHICH BOX?" : `${String(person?.tabName || person?.name || "").toUpperCase()} IS SELECTED.`;
  return div().id("hm-pc-menu").absolute().right(4 * s).bottom(4 * s).max_w(150 * s).flex().flex_col().gap(2 * s)
    .p(4 * s).bg("#f8f8f8").border(2).border_color("#506878").rounded(3 * s)
    .on_mouse_down("left", stop)
    .child(div().truncate().child(txt(title, { size: 6.5 * s, color: "#506878", shadow: null, scale: false })))
    .children(rows);
}

/** The whole PC screen, from the Sanctuary's already filtered and grouped herd. */
export function renderPC(view, { groups, grouping, filtered, fullHerd, vw, vh }) {
  const boxes = pcBoxes(groups, grouping);
  view.pcBoxes = boxes;
  settle(view, boxes);
  const person = boxes[view.pcBox].slots[view.pcSlot];
  const s = Math.max(1, Math.floor(Math.min(vw / SCREEN_W, vh / SCREEN_H) * 4) / 4);
  const anim = animOn() && (view.demo || view.surfaceVisible());
  const speech = person ? view.speech[person.address]?.text ?? "" : "";
  // Only the agent under the hand is read, so a full PC stays as cheap as one card.
  view.speechTargets = person?.kind === "agent" && person.status !== "idle" ? [{ address: person.address, status: person.status }] : [];
  const info = `BOX ${view.pcBox + 1}/${boxes.length} · ${filtered.length}/${fullHerd.length}`;
  return {
    info,
    body: div().id("hm-pc").relative().flex_1().min_h(0).overflow_hidden().flex().items_center().justify_center().bg("#203848")
      .child(div().relative().w(SCREEN_W * s).h(SCREEN_H * s).bg("#80b0d8").border(2).border_color(P.line)
        .child(preview(view, person, s, speech))
        .child(box(view, boxes, s, anim))
        .when(!filtered.length, (e) => e.child(div().absolute().left(BOX_X * s).top(BOX_Y * s).w(160 * s).h(144 * s)
          .flex().items_center().justify_center()
          .child(txt("NO POKéMON MATCH THIS FILTER", { size: 7 * s, color: P.paper, shadow: P.line, scale: false }))))
        .when(!!view.pcMenu, (e) => e.child(menuWindow(view, boxes, person, s)))),
  };
}

