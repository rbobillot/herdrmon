// The left column. Top: the shown space's team, as the game's POKéMON screen: one card per agent,
// saying first what it works on (its tab), then who it is (partner, level, program), then its state
// in words. Then the shells of that space, then every space as a town of the region.
// Clicking a card focuses that agent or shell; a town selects its space.

import { div } from "gpui-kit";
import { focused, run, spaces } from "herdr";
import { P, UI, txt, upper, clip, icon, walker, stateWord, animOn, shouldHop } from "./kit.js";
import { cast, demoTown, towns } from "./model.js";

const small = (s, color = P.shade, size = 12) => div().font_family(UI).text_size(size).text_color(color).truncate().child(String(s ?? ""));

export default class Party {
  init(pr, X) { this.X = X; this.demo = !!pr.demo; }

  render() {
    const X = this.X, fs = focused(), all = this.demo ? [] : spaces();
    const shown = this.demo ? { id: "demo", name: "demo" } : all.find((s) => s.id === fs?.space) ?? all.find((s) => s.active);
    const list = cast(X, { space: shown?.id, demo: this.demo });
    const team = list.filter((p) => p.kind === "agent"), folk = list.filter((p) => p.kind === "shell");
    const map = this.demo ? {} : towns(X), town = this.demo ? demoTown(X) : map[shown?.id];
    const anim = animOn();
    return div().id("hm-party").size_full().flex().flex_col().gap(6).p(6).bg(P.sea).overflow_hidden()
      .child(this.title("TEAM", town?.name ?? "", "agents in this space"))
      .child(div().id("hm-slots").flex_none().flex().flex_col().gap(4)
        .children(team.map((p) => this.slot(p, anim)))
        .when(!team.length, (e) => e.child(div().p(8).bg(P.slotLo).rounded(6).child(small("No agent in this space yet. Start one and its Pokémon joins the team.", P.paper)).whitespace_normal())))
      .when(folk.length > 0, (e) => e.child(this.title("TOWNSFOLK", "", "shells in this space"))
        .child(div().flex_none().flex().flex_col().gap(3).children(folk.map((p) => this.townsperson(p, anim)))))
      .when(!this.demo, (e) => e.child(this.title("SPACES", X.region, "click to travel"))
        .child(div().id("hm-towns").flex_1().min_h(0).flex().flex_col().gap(2).overflow_y_scroll().children(all.map((s) => this.town(s, map[s.id])))));
  }

  title(left, right, hint) {
    return div().flex_none().flex().flex_col().px(8).py(4).bg(P.seaLo).border(2).border_color(P.line).rounded(4)
      .child(div().flex().items_center().justify_between().gap(6)
        .child(txt(left, { size: 16, color: P.paper, shadow: P.line }))
        .child(txt(clip(right, 18), { size: 12, color: P.gold, shadow: P.line })))
      .child(small(hint, "#a8c0d8", 11));
  }

  slot(p, anim) {
    const X = this.X, me = p.focused;
    return div().id(`hm-slot-${p.address}`).flex_none().flex().items_center().gap(6).pl(2).pr(8).py(4)
      .bg(me ? P.pick : P.slot).border(2).border_color(me ? P.pickLo : P.slotLo).rounded(6).cursor_pointer()
      .hover((s) => s.border_color(P.gold))
      .on_click(() => run("agent.focus", { terminal: p.address }))
      .child(icon(X, p.species, shouldHop(p, anim), `hm-si-${p.address}`))
      .child(div().flex().flex_col().gap(3).flex_1().min_w(0)
        .child(txt(clip(p.tabName || p.name, 20), { size: 16, color: P.paper, shadow: P.line }))
        .child(small(`${upper(p.species)}  Lv ${p.level}  ·  ${p.program?.name ?? "agent"}`, P.paper))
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

  town(s, t) {
    const agents = s.tabs.length;
    return div().id(`hm-town-${s.id}`).flex_none().flex().items_center().gap(6).px(6).py(3).rounded(4).cursor_pointer()
      .bg(s.active ? P.seaHi : "#00000000").border(2).border_color(s.active ? P.gold : "#00000000").hover((e) => e.bg(P.seaHi))
      .on_click(() => run("space.select", { id: s.id }))
      .child(div().flex().flex_col().flex_1().min_w(0)
        .child(small(s.name, P.paper, 13))
        .child(small(`${t?.name ?? "ROUTE"} · ${agents} tab${agents > 1 ? "s" : ""}`, "#a8c0d8", 11)))
      .when(!!s.status, (e) => e.child(stateWord(s.status, 11)));
  }
}
