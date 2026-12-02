// SAVE journal: a bounded, read-only Git graph for the focused local or remote working folder.

import { div } from "gpui-kit";
import { checking, exec, focused, layout, panes, spaces, window } from "herdr";
import { P, clip, findLayoutNode, txt, uiFont, uiSz } from "./kit.js";
import { layoutCommitLanes, parseGitLog, repositoryContext } from "./history-model.js";

const REFRESH_MS = 5000;
const LANE_COLORS = ["#f8d038", "#58d080", "#78c0f8", "#f87050", "#c084fc", "#f8b838", "#70d8d0", "#e898c8"];
const LANE_STEP = 9;

export function gitPanelVisible() {
  if (window()?.visible === false) return false;
  const tree = layout();
  const panel = findLayoutNode(tree, "utility-panel");
  const stack = findLayoutNode(tree, "utility-stack");
  return !!panel && !panel.hidden && stack?.active === "utility-git";
}

export default class GitHistory {
  init(pr, _X, cx) {
    this.demo = !!pr.demo;
    this.rows = this.demo ? layoutCommitLanes([
      { hash: "72ac21e", parents: ["198fd34"], author: "May", date: "2026-12-02T12:30:00Z", subject: "feat: add Route 117 sanctuary" },
      { hash: "198fd34", parents: [], author: "Brendan", date: "2026-12-02T11:00:00Z", subject: "test: protect panel fixtures" },
    ]) : [];
    this.state = this.demo ? "ready" : "idle";
    this.error = "";
    this.contextKey = "";
    this.updatedAt = 0;
    this.loading = false;
    if (checking() || this.demo) return;
    cx.timer.after(20, (c) => this.refreshIfVisible(c));
    cx.timer.every(2500, (c) => {
      if (!gitPanelVisible()) return;
      if (window()?.visible === false) return;
      this.refreshIfVisible(c);
    });
  }

  currentContext() {
    return repositoryContext(spaces(), panes(), focused());
  }

  refreshIfVisible(cx) {
    if (!gitPanelVisible()) return;
    const context = this.currentContext();
    const key = context ? JSON.stringify(context) : "";
    if (this.loading || (key === this.contextKey && Date.now() - this.updatedAt < REFRESH_MS)) return;
    cx.spawn(async (c) => this.refresh(context, key, c));
  }

  contextStillCurrent(key) {
    return gitPanelVisible() && JSON.stringify(this.currentContext()) === key;
  }

  async refresh(context, key, cx) {
    if (this.loading || checking() || this.demo || !gitPanelVisible()) return;
    this.loading = true;
    this.state = "loading";
    this.error = "";
    cx.notify();
    try {
      if (!context) {
        this.rows = [];
        this.state = "empty";
        this.contextKey = key;
        this.updatedAt = Date.now();
        return;
      }
      const options = { cwd: context.cwd, on: context.on, timeout: 5000 };
      const probe = await exec("git", [
        "--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--show-toplevel",
      ], options);
      if (!this.contextStillCurrent(key)) return;
      if (probe.code !== 0) {
        this.rows = [];
        this.state = /not a git repository/i.test(probe.stderr) ? "not-repo" : "error";
        this.error = String(probe.stderr || "Unable to read repository metadata").trim();
        this.contextKey = key;
        this.updatedAt = Date.now();
        return;
      }
      const result = await exec("git", [
        "--no-optional-locks", "-c", "core.fsmonitor=false", "log", "--all", "-n", "200",
        "--date=iso-strict", "--pretty=format:%x1e%H%x00%P%x00%an%x00%aI%x00%s",
      ], options);
      if (!this.contextStillCurrent(key)) return;
      if (result.code !== 0) {
        this.rows = [];
        this.state = "error";
        this.error = String(result.stderr || "Unable to read Git history").trim();
        this.contextKey = key;
        this.updatedAt = Date.now();
        return;
      }
      this.rows = layoutCommitLanes(parseGitLog(result.stdout));
      this.state = "ready";
      this.contextKey = key;
      this.updatedAt = Date.now();
    } catch (error) {
      this.rows = [];
      this.state = "error";
      this.error = String(error?.message || error);
      this.contextKey = key;
      this.updatedAt = Date.now();
    } finally {
      this.loading = false;
      try { cx.notify(); } catch {}
    }
  }

  render() {
    if (checking()) {
      return div().id("hm-git").size_full().flex().flex_col().bg(P.seaLo)
        .child(div().id("hm-check-git-row").m(10).px(8).py(6).bg(P.sea).border(2).border_color(P.gold)
          .child(txt("SAVE JOURNAL · 72ac21e", { size: 13, color: P.paper, shadow: P.line })));
    }
    const ui = uiFont();
    const empty = this.state === "not-repo"
      ? "Not a git repository"
      : this.state === "empty"
        ? "No focused working folder"
        : this.state === "loading"
          ? "Reading SAVE journal…"
          : this.state === "error"
            ? (this.error || "Unable to read Git history")
            : "No revisions yet";
    return div().id("hm-git").size_full().flex().flex_col().bg(P.seaLo).border(2).border_color(P.line)
      .child(div().flex_none().px(10).py(7).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(txt("SAVE JOURNAL · GIT", { size: 15, color: P.paper, shadow: P.line })))
      .child(this.rows.length
        ? div().flex_1().min_h(0).overflow_y_scroll().children(this.rows.map((row, index) => {
            const color = LANE_COLORS[row.lane % LANE_COLORS.length];
            const date = row.date ? row.date.slice(0, 10) : "";
            return div().id(`hm-git-row-${index}`).flex().items_center().gap(7).px(9).py(5)
              .bg(index % 2 ? "#17375e" : P.seaLo).border_b(1).border_color("#31577d")
              .child(div().relative().w(LANE_COLORS.length * LANE_STEP + 2).h(28).flex_none()
                .children(row.lanes.map((hash, lane) => div().absolute().left(lane * LANE_STEP + 4).top(0).bottom(0).w(2)
                  .bg(LANE_COLORS[lane % LANE_COLORS.length]).opacity(hash ? 0.85 : 0)))
                .child(div().absolute().left(row.lane * LANE_STEP).top(10).size(10).rounded(5).bg(color).border(2).border_color(P.line)))
              .child(div().flex_1().min_w(0).flex().flex_col().gap(2)
                .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).truncate().child(row.subject || "(no subject)"))
                .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#a8c0d8").truncate()
                  .child(`${row.hash.slice(0, 7)} · ${clip(row.author, 18)}${date ? ` · ${date}` : ""}`)));
          }))
        : div().flex_1().flex().items_center().justify_center().p(18)
            .child(div().font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").whitespace_normal().child(empty)));
  }
}
