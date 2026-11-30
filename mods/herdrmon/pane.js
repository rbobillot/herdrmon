// A pane's header, as the battle screen's name box: the partner's icon, species and level, the HP
// bar and status condition (agents), or the townsperson and what runs (shells); then the tab and
// folder, and the pane buttons.

import { div } from "gpui-kit";
import { panes, props, run } from "herdr";
import { P, txt, upper, clip, icon, walker, hpBar, condTag } from "./kit.js";
import { cast } from "./model.js";

const button = (id, label, cmd, args) => div().id(id).px(5).bg(P.cream).border(2).border_color(P.line).cursor_pointer()
  .hover((s) => s.bg(P.gold)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(cmd, args))
  .child(txt(label, { size: 13 }));

export default class PaneHead {
  init(pr, X) { this.X = X; this.pane = pr.pane; }

  render() {
    const X = this.X, pane = props()?.pane ?? this.pane, info = panes().find((p) => p.pane === pane);
    const who = cast(X).find((p) => p.pane === pane);
    const dir = info?.cwd ? info.cwd.split("/").filter(Boolean).pop() : "";
    const lead = !who ? txt(upper(info?.title ?? ""), { size: 14 })
      : who.kind === "agent"
        ? div().flex().items_center().gap(6)
          .child(div().h(28).w(40).overflow_hidden().child(div().mt(-14).ml(-12).child(icon(X, who.species, who.status === "working" ? "fast" : who.status !== "idle", `hm-ph-${pane}`))))
          .child(txt(upper(who.species), { size: 15 })).child(txt(`Lv${who.level}`, { size: 13 }))
          .child(hpBar(who.status === "blocked" ? 0.45 : 1, 64)).child(condTag(who.status) ?? div())
        : div().flex().items_center().gap(6)
          .child(div().h(28).overflow_hidden().child(div().mt(-6).child(walker(X, who.trainer, "down", false, `hm-pw-${pane}`))))
          .child(txt(upper(who.program?.name ?? "SHELL"), { size: 15 }));
    return div().id("hm-pane").size_full().flex().items_center().gap(8).px(8)
      .bg(info?.focused ? P.cream : "#d8d8c0").border_b(2).border_color(P.line)
      .child(lead)
      .child(div().flex_1().min_w(0).child(txt(clip(`${who?.tabName ?? ""}${dir ? ` · ${dir}` : ""}`, 48), { size: 13, color: "#707070" })))
      .child(button(`hm-split-r-${pane}`, "▸", "pane.split", { pane, direction: "right" }))
      .child(button(`hm-split-d-${pane}`, "▾", "pane.split", { pane, direction: "down" }))
      .child(button(`hm-zoom-${pane}`, info?.zoomed ? "▫" : "□", "pane.zoom", { pane }))
      .child(button(`hm-close-${pane}`, "✕", "pane.close", { pane }));
  }
}
