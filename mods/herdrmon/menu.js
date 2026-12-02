// Space right-click menu for Herdrmon: collapse/expand, worktrees (new/open/remove),
// rename, PR link, network PRs/fetch toggle, and two-click confirmed close.

import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props, run, setShared, shared } from "herdr";
import { P, openUrl, txt, uiFont, uiSz } from "./kit.js";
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
      list.push([p.pinned ? "Unpin space" : "Pin space", () => this.togglePin(p.pinKey)]);
      list.push([p.shut ? "Expand worktrees" : "Collapse worktrees", () => this.toggleShut(p.key, p.shut)]);
      if (p.folder) list.push([`Open ${p.name ?? "repo"}`, () => run("space.new", { folder: p.folder, machine: p.machine ?? "" })]);
      list.push(["New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: p.first, folder: p.folder ?? undefined, action: "new" } })]);
      return list;
    }
    list.push([p.pinned ? "Unpin space" : "Pin space", () => this.togglePin(p.pinKey)]);
    if (p.collapsible) list.push([p.shut ? "Expand worktrees" : "Collapse worktrees", () => this.toggleShut(p.key, p.shut)]);
    if (p.prUrl) list.push([`Open PR #${p.prNum} in browser`, () => openUrl(p.prUrl)]);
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
      if (p.pinKey) this.togglePin(p.pinKey, false);
      run("space.close", { id: p.id });
    }, true]);
    return list;
  }

  togglePin(pinKey, force) {
    if (!pinKey) return;
    const prev = new Set(Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : []);
    const nextPin = typeof force === "boolean" ? force : !prev.has(pinKey);
    if (nextPin) prev.add(pinKey);
    else prev.delete(pinKey);
    setShared("herdrmon.pinned", [...prev]);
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
    const ui = uiFont();
    return div().id("hm-space-menu").size_full().flex().flex_col().p(4).bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "down") { this.at = (this.at + 1) % real.length; cx.notify(); }
        else if (e.key === "up") { this.at = (this.at + real.length - 1) % real.length; cx.notify(); }
        else if (e.key === "enter") this.choose(real[this.at], cx);
        else if (e.key === "escape") closeOverlay(p.overlay);
      })
      .when(!!p.name, (e) => e.child(div().px(8).py(5).mb(3).bg(P.seaLo).border(1).border_color(P.line).rounded(3)
        .child(txt(p.name, { size: 13, color: P.gold, shadow: P.line }))))
      .children(rows.map((it, i) => {
        if (it[0] === "—") return div().my(3).h(1).bg(P.seaLo);
        const k = real.indexOf(it), danger = !!it[2], active = k === this.at;
        return div().id(`hm-sm-${i}`).px(8).py(5).rounded(4).cursor_pointer()
          .bg(active ? P.seaHi : P.sea)
          .border(1).border_color(active ? P.gold : "#00000000")
          .hover((s) => s.bg(P.seaHi))
          .on_click((_e, cx) => this.choose(it, cx))
          .child(div().font_family(ui).text_size(uiSz(12.5)).text_color(danger ? "#ff8870" : P.paper).child(it[0]));
      }));
  }
}
