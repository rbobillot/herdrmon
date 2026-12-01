// Space right-click menu for Herdrmon: collapse/expand, worktrees (new/open/remove),
// rename, PR link, network PRs/fetch toggle, and two-click confirmed close.

import { div } from "gpui-kit";
import { closeOverlay, exec, openOverlay, props, run, setShared } from "herdr";
import { P, UI, txt } from "./kit.js";
import { netEnabled } from "./git.js";

export default class SpaceMenu {
  init(_pr, X, cx) {
    this.X = X;
    this.at = 0;
    this.armedClose = false;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  items() {
    const p = props() ?? {};
    const shut = new Set(JSON.parse(JSON.stringify(p.shutList ?? [])));
    const list = [];
    if (p.ghost) {
      list.push([p.shut ? "Expand worktrees" : "Collapse worktrees", () => this.toggleShut(p.key, p.shut)]);
      if (p.folder) list.push([`Open ${p.name ?? "repo"}`, () => run("space.new", { folder: p.folder, machine: p.machine ?? "" })]);
      list.push(["New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: p.first, folder: p.folder ?? undefined, action: "new" } })]);
      return list;
    }
    if (p.collapsible) list.push([p.shut ? "Expand worktrees" : "Collapse worktrees", () => this.toggleShut(p.key, p.shut)]);
    if (p.prUrl) list.push([`Open PR #${p.prNum} in browser`, () => exec("open", [p.prUrl]).catch(() => null)]);
    if (p.git) {
      list.push(["New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: p.id, action: "new" } })]);
      list.push(["Open worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: p.id, action: "open" } })]);
    }
    list.push(["Rename space…", () => run("space.rename", { id: p.id })]);
    list.push([netEnabled() ? "PRs & git fetch: On" : "PRs & git fetch: Off", () => setShared("herdrmon.net", !netEnabled())]);
    list.push(["—"]);
    if (p.linked) {
      list.push(["Remove worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: p.id, action: "remove" } }), true]);
    }
    list.push([this.armedClose ? "Click again to close space" : "Close space", (cx) => {
      if (!this.armedClose) {
        this.armedClose = true;
        cx.timer.after(3000, (cx) => { this.armedClose = false; cx.notify(); });
        cx.notify();
        return false; // keep open for confirmation
      }
      run("space.close", { id: p.id });
    }, true]);
    return list;
  }

  toggleShut(key, isShut) {
    if (!key) return;
    const prev = new Set(Array.isArray(props()?.shutAll) ? props().shutAll : []);
    if (isShut) prev.delete(key);
    else prev.add(key);
    setShared("herdrmon.shut", [...prev]);
  }

  choose(item, cx) {
    const fn = item[1];
    const res = fn?.(cx);
    if (res !== false) closeOverlay(props()?.overlay);
  }

  render() {
    const p = props() ?? {};
    const rows = this.items();
    const real = rows.filter((r) => r[0] !== "—");
    return div().id("hm-space-menu").size_full().flex().flex_col().p(4).bg(P.paper).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "down") { this.at = (this.at + 1) % real.length; cx.notify(); }
        else if (e.key === "up") { this.at = (this.at + real.length - 1) % real.length; cx.notify(); }
        else if (e.key === "enter") this.choose(real[this.at], cx);
        else if (e.key === "escape") closeOverlay(p.overlay);
      })
      .when(!!p.name, (e) => e.child(div().px(8).py(4).bg(P.emeraldLo)
        .child(txt(p.name, { size: 13, color: P.paper, shadow: P.line }))))
      .children(rows.map((it, i) => {
        if (it[0] === "—") return div().my(3).h(1).bg(P.shade);
        const k = real.indexOf(it), danger = !!it[2], active = k === this.at;
        return div().id(`hm-sm-${i}`).px(8).py(5).cursor_pointer()
          .bg(active ? P.cream : P.paper).hover((s) => s.bg(P.cream))
          .on_click((_e, cx) => this.choose(it, cx))
          .child(div().font_family(UI).text_size(12.5).text_color(danger ? P.blocked : P.ink).child(it[0]));
      }));
  }
}
