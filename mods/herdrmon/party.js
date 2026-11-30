// The left column, as the game's POKéMON screen: one slot per agent of the shown space (icon,
// species, level, HP bar, status condition), the shells as townsfolk below, then every space as a
// town of the region. Clicking a slot focuses that agent; a town selects its space.

import { div } from "gpui-kit";
import { focused, run, spaces } from "herdr";
import { P, D, txt, upper, clip, icon, walker, hpBar, condTag, frame, FRAME_T, textWindow } from "./kit.js";
import { cast, towns } from "./model.js";

export default class Party {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; }

  render() {
    const X = this.X, fs = focused();
    const spaceId = this.demo ? "demo" : fs?.space ?? spaces().find((s) => s.active)?.id;
    const list = cast(X, { space: spaceId, demo: this.demo });
    const team = list.filter((p) => p.kind === "agent"), folk = list.filter((p) => p.kind === "shell");
    const map = this.demo ? {} : towns(X);
    return div().id("hm-party").size_full().flex().flex_col().gap(6).p(6).bg(P.sea).overflow_hidden()
      .child(this.title("POKéMON", `${team.length}/${Math.max(6, team.length)}`))
      .child(div().id("hm-slots").flex_none().flex().flex_col().gap(4)
        .children(team.map((p) => this.slot(p)))
        .when(!team.length, (e) => e.child(textWindow(X, X.frameN(), txt("No POKéMON here. Start an agent to meet one!", { size: 14 }).whitespace_normal()))))
      .when(folk.length > 0, (e) => e.child(this.title("TOWNSFOLK", String(folk.length))).child(div().flex().flex_wrap().gap(4).children(folk.map((p) => this.townsperson(p)))))
      .when(!this.demo, (e) => e.child(this.title("TOWN MAP", X.region))
        .child(div().id("hm-towns").flex_1().min_h(0).flex().flex_col().gap(2).overflow_y_scroll().children(spaces().map((s) => this.town(s, map[s.id])))));
  }

  title(left, right) {
    return div().flex_none().flex().items_center().justify_between().px(8).py(3).bg(P.seaLo).border(2).border_color(P.line)
      .child(txt(left, { size: 16, color: P.paper, shadow: P.line })).child(txt(right, { size: 13, color: P.shade, shadow: P.line }));
  }

  slot(p) {
    const X = this.X, pickd = p.focused, hp = p.status === "blocked" ? 0.45 : 1;
    return div().id(`hm-slot-${p.address}`).relative().flex().items_center().gap(4).pl(2).pr(6).py(2)
      .bg(pickd ? P.pick : P.slot).border(2).border_color(pickd ? P.pickLo : P.slotLo).rounded(6).cursor_pointer()
      .hover((s) => s.border_color(P.gold))
      .on_click(() => run("agent.focus", { terminal: p.address }))
      .child(icon(X, p.species, p.status === "working" ? "fast" : p.status !== "idle", `hm-si-${p.address}`))
      .child(div().flex().flex_col().gap(2).flex_1().min_w(0)
        .child(div().flex().items_center().justify_between().gap(4)
          .child(txt(clip(upper(p.species), 10), { size: 15, color: P.paper, shadow: P.line }))
          .child(txt(`Lv${p.level}`, { size: 13, color: P.paper, shadow: P.line })))
        .child(div().flex().items_center().gap(4).child(hpBar(hp, 84)).child(condTag(p.status) ?? div()))
        .child(div().flex().items_center().gap(4)
          .child(txt(clip(p.tabName, 18), { size: 12, color: P.shade, shadow: P.line }))
          .when(p.subs.length > 0, (e) => e.child(txt(`+${p.subs.length}◓`, { size: 12, color: P.gold, shadow: P.line })))));
  }

  townsperson(p) {
    return div().id(`hm-folk-${p.address}`).flex().items_center().gap(2).pr(6).bg(p.focused ? P.pick : P.slotLo).border(2).border_color(P.line).rounded(4)
      .cursor_pointer().on_click(() => run("pane.focus", { pane: p.pane }))
      .child(div().h(40).overflow_hidden().child(walker(this.X, p.trainer, "down", p.status === "working", `hm-fw-${p.address}`)))
      .child(txt(clip(p.program?.name ?? "shell", 10), { size: 12, color: P.paper, shadow: P.line }));
  }

  town(s, t) {
    const dot = { working: P.working, blocked: P.blocked, done: P.done }[s.status] ?? P.idle;
    return div().id(`hm-town-${s.id}`).flex().items_center().gap(6).px(6).py(2).rounded(4).cursor_pointer()
      .bg(s.active ? P.seaHi : "#00000000").hover((e) => e.bg(P.seaHi))
      .on_click(() => run("space.select", { id: s.id }))
      .child(div().w(8).h(8).bg(dot).border(1).border_color(P.line))
      .child(div().flex().flex_col().min_w(0)
        .child(txt(clip(t?.name ?? "ROUTE", 22), { size: 13, color: P.paper, shadow: P.line }))
        .child(txt(clip(s.name, 26), { size: 11, color: P.shade, shadow: null })));
  }
}
