// Live Subagent Inspector role ("subagent"): works either inside a split mod pane
// (`pane.split`) or in a floating window overlay (`openOverlay`).

import { div } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { checking, closeOverlay, hc, panes, props, readTextFile, run, shared, terminals } from "herdr";
import { P, STATE, animOn, clip, icon, pick, txt, uiFont, uiSz, upper } from "./kit.js";
import { shinyOdds } from "./model.js";
import { ROLLS_KEY, agentRollKey, hookRollKey, readRolls, shinyOf } from "./rolls.js";
import { formatElapsedMs, isHookSubagent, parseSubagentTranscript, subagentSourceLabel } from "./subagents-model.js";
import { dialogWithSubagent, openSubagentPane, shortSubId, stopSubagent, subagentsStore } from "./subagents.js";

const stop = (_e, cx) => cx.stop_propagation();

export default class SubagentView {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.scroll = ScrollHandle.new();
    this.transcript = { prompt: "", entries: [], ended: false, endStatus: null };
    this.termLines = [];
    this.polling = false;
    this.actionNote = "";
    this.unsub = this.demo || checking() ? null : subagentsStore.subscribe(cx);

    if (!this.demo && !checking()) {
      cx.spawn(async (c) => this.poll(c));
      cx.timer.every(900, (c) => {
        if (!this.polling) this.poll(c);
      });
    }
  }

  close() {
    this.unsub?.();
    this.scroll?.release();
  }

  currentSub() {
    const p = props() ?? {};
    if (this.demo || checking()) {
      return {
        kind: "hook",
        agent: "cursor",
        parentProgramName: "Cursor",
        address: "demo:sub",
        subagentId: "cb2a10",
        parent: "demo",
        status: "working",
        species: pick(this.X.party, "cb2a10"),
        shiny: false,
        name: "explore",
        title: "Inspect subagent wiring",
        model: "claude-4.5-sonnet",
        task: "Inspect subagent hooks and overworld placement",
        startedAt: Date.now() - 14000,
      };
    }
    const parent = p.parent;
    const subId = p.subagentId;
    const rollKey = p.rollKey ?? (p.kind === "terminal" ? agentRollKey(p.address ?? subId) : hookRollKey(parent, subId));
    const rolls = readRolls(shared(ROLLS_KEY));
    const rollInfo = { rollKey, spaceKey: rolls.entries[rollKey]?.space ?? p.spaceKey ?? null, shiny: shinyOf(rolls, rollKey, shinyOdds()) };
    if (p.kind === "terminal") {
      const t = terminals().find((x) => x.address === subId);
      const pane = panes().find((pn) => pn.terminal === subId)?.pane ?? null;
      if (t) {
        return {
          kind: "terminal",
          address: t.address,
          subagentId: t.address,
          parent: t.parent || parent,
          pane,
          status: t.status ?? "idle",
          species: p.species || pick(this.X.party, t.address),
          ...rollInfo,
          name: t.name || t.program?.name || t.address,
          title: t.name || t.title || t.program?.name || t.address,
          program: t.program ?? null,
          model: "",
          task: t.title || "",
          startedAt: p.startedAt ?? null,
        };
      }
    }
    const rec = p.kind === "terminal" ? null : subagentsStore.find(parent, subId);
    if (rec) {
      return {
        kind: "hook",
        agent: rec.agent || p.agent || "",
        parentProgramName: p.parentProgramName || "",
        address: `${parent}:${subId}`,
        subagentId: subId,
        parent,
        pane: null,
        status: rec.status === "working" ? "working" : (rec.status === "error" ? "blocked" : "done"),
        species: p.species || pick(this.X.party, subId),
        ...rollInfo,
        name: rec.type || p.name || "subagent",
        title: rec.task || rec.type || p.title || subId,
        model: rec.model || p.model || "",
        task: rec.task || p.task || "",
        transcriptPath: rec.transcriptPath || p.transcriptPath || null,
        startedAt: rec.startedAt ?? p.startedAt ?? null,
        finishedAt: rec.finishedAt ?? null,
      };
    }
    return {
      kind: p.kind || "hook",
      agent: p.agent || "",
      parentProgramName: p.parentProgramName || "",
      address: p.address || subId || "sub",
      subagentId: subId || p.address || "sub",
      parent,
      pane: null,
      status: p.status || "done",
      species: p.species || pick(this.X.party, subId || "sub"),
      ...rollInfo,
      name: p.name || "subagent",
      title: p.title || p.name || "Subagent",
      model: p.model || "",
      task: p.task || "",
      transcriptPath: p.transcriptPath || null,
      startedAt: p.startedAt ?? null,
    };
  }

  async poll(cx) {
    if (this.polling || this.demo || checking()) return;
    const sub = this.currentSub();
    this.polling = true;
    try {
      if (sub.kind === "terminal") {
        const r = await hc(["read", sub.subagentId, "--lines", "120", "--json"]).catch(() => null);
        if (r && r.code === 0 && r.stdout) {
          const parsed = JSON.parse(r.stdout);
          const lines = String(parsed?.text ?? "")
            .split(/\r?\n/)
            .map((l) => l.trimEnd())
            .filter(Boolean)
            .slice(-36);
          if (JSON.stringify(lines) !== JSON.stringify(this.termLines)) {
            this.termLines = lines;
            cx.notify();
          }
        }
      } else if (sub.transcriptPath) {
        const text = await readTextFile(sub.transcriptPath).catch(() => null);
        if (text) {
          const parsed = parseSubagentTranscript(text, { maxEntries: 48 });
          if (
            parsed.prompt !== this.transcript.prompt
            || parsed.ended !== this.transcript.ended
            || JSON.stringify(parsed.entries) !== JSON.stringify(this.transcript.entries)
          ) {
            this.transcript = parsed;
            cx.notify();
          }
        }
      }
    } finally {
      this.polling = false;
    }
  }

  render() {
    const X = this.X, p = props() ?? {}, ui = uiFont();
    if (checking()) {
      return div().id("hm-subagent").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("SUBAGENT · EXPLORE", { size: 14, color: P.paper, shadow: P.line })))
        .child(div().p(8).child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child("Check fixture · transcript tail")));
    }

    const sub = this.currentSub();
    const st = STATE[sub.status] ?? STATE.idle;
    const isHook = isHookSubagent(sub);
    const sourceLabel = subagentSourceLabel(sub);
    const anim = animOn();
    const shortId = shortSubId(sub);
    const inPane = !!p.inPane || !!p.pane;
    const elapsed = sub.startedAt
      ? formatElapsedMs((sub.finishedAt ?? Date.now()) - sub.startedAt)
      : null;

    const btn = (id, label, bg, fg, onClick, tip) => div().id(id).px(8).py(3).rounded(4)
      .bg(bg).border(1).border_color(P.line).cursor_pointer()
      .hover((h) => h.bg(P.pick).border_color(P.gold))
      .on_mouse_down("left", stop)
      .tooltip(tip)
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(11)).text_color(fg).child(label));

    const entries = isHook
      ? this.transcript.entries
      : this.termLines.map((line) => ({ kind: "term", name: "", detail: line }));

    return div().id(`hm-subagent-${sub.subagentId}`).size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line).overflow_hidden()
      .child(div().flex_none().flex().items_center().justify_between().gap(8).px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(6).min_w(0).flex_1()
          .child(icon(X, sub.species, anim && sub.status === "working" ? "fast" : false, `hm-subv-i-${sub.subagentId}`, 1.25, !!sub.shiny, "right"))
          .child(div().flex().flex_col().gap(1).min_w(0)
            .child(div().flex().items_center().gap(5).min_w(0)
              .child(txt(clip(upper(sub.name || "SUBAGENT"), 18), { size: 14, color: P.paper, shadow: P.line }))
              .child(div().px(4).py(0).rounded(3).bg(P.seaLo).border(1).border_color("#4a88c8")
                .child(div().font_family(ui).text_size(uiSz(10)).text_color("#c8dcf0").child(shortId))))
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#d4e8fc").truncate()
              .child([isHook ? sourceLabel : "hc terminal", sub.model || null, elapsed ? `elapsed ${elapsed}` : null].filter(Boolean).join(" · ")))))
        .child(div().flex().items_center().gap(5).flex_none()
          .child(div().px(6).py(1).rounded(3).bg(st.color).border(1).border_color(P.line)
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.line).child(st.word)))
          .when(!inPane && !!p.overlay, (e) => e.child(div().id("hm-subv-x").px(5).py(1).rounded(3).bg(P.seaLo).cursor_pointer()
            .hover((h) => h.bg(P.pick))
            .on_mouse_down("left", stop)
            .on_click(() => closeOverlay(p.overlay))
            .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child("×"))))))
      .when(!!(sub.task || this.transcript.prompt), (e) => e.child(div().flex_none().px(10).py(6).bg(P.cream).border_b(1).border_color(P.shade)
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.ink).whitespace_normal()
          .child(clip(sub.task || this.transcript.prompt, 260)))))
      .child(div().flex_1().min_h(0).p(8).flex().flex_col().gap(4).overflow_y_scroll().track_scroll(this.scroll)
        .when(entries.length === 0, (e) => e.child(div().p(8).rounded(4).bg(P.seaLo).border(1).border_color("#4a88c8")
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#c8dcf0").whitespace_normal()
            .child(isHook
              ? (sub.transcriptPath ? "Waiting for subagent transcript entries…" : "No transcript path recorded yet for this subagent.")
              : "Waiting for terminal output…"))))
        .children(entries.map((entry, idx) => div().id(`hm-subv-e-${idx}`).flex_none().px(7).py(4).rounded(4)
          .bg(entry.kind === "text" ? P.paper : P.seaLo)
          .border(1).border_color(entry.kind === "text" ? P.shade : "#3e76b0")
          .child(entry.kind === "term"
            ? div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).whitespace_normal().child(entry.detail)
            : div().flex().flex_col().gap(1)
              .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(entry.kind === "text" ? P.versionLo : P.gold).child(entry.name))
              .when(!!entry.detail, (e2) => e2.child(div().font_family(ui).text_size(uiSz(11)).text_color(entry.kind === "text" ? P.ink : P.paper).whitespace_normal().child(entry.detail)))))))
      .when(!!this.actionNote, (e) => e.child(div().flex_none().px(10).py(3).bg(P.seaLo).border_t(1).border_color("#4a88c8")
        .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.gold).child(this.actionNote))))
      .child(div().flex_none().px(8).py(6).bg(P.seaLo).border_t(2).border_color(P.line).flex().items_center().justify_between().gap(6)
        .child(div().flex().items_center().gap(5)
          .when(!inPane, (e) => e.child(btn("hm-subv-pane", "Open pane ▸", P.seaHi, P.paper, () => {
            if (p.overlay) closeOverlay(p.overlay);
            openSubagentPane(sub, { edition: X.key, place: "right" });
          }, isHook ? "Open this subagent inspector in a split pane" : "Open this sub-agent terminal in a split pane")))
          .child(btn("hm-subv-parent", "Parent", P.seaHi, P.paper, () => {
            if (sub.parent) run("agent.focus", { terminal: sub.parent });
          }, `Focus parent agent (${sub.parent})`))
          .child(btn("hm-subv-reply", "Reply…", P.versionLo, P.paper, (e) => {
            dialogWithSubagent(sub, { edition: X.key, anchor: e.bounds ?? null, demo: this.demo });
          }, isHook ? `Send a message to parent agent (${sub.parent})` : `Send a message directly to ${sub.subagentId}`)))
        .child(div().flex().items_center().gap(5)
          .child(btn("hm-subv-stop", isHook ? "Interrupt parent" : "Stop", "#9c3024", P.paper, async (_e, cx) => {
            const ok = await stopSubagent(sub);
            this.actionNote = ok
              ? (isHook ? `Sent interrupt to parent ${sub.parent}.` : `Sent interrupt to ${sub.subagentId}.`)
              : "Interrupt failed.";
            cx.notify();
          }, isHook ? "In-process subagents share the parent process — sends Esc/interrupt to parent" : `Send interrupt to ${sub.subagentId}`))
          .when(!isHook, (e) => e.child(btn("hm-subv-kill", "Kill", P.blocked, P.line, async (_e, cx) => {
            const ok = await stopSubagent(sub, { kill: true });
            this.actionNote = ok ? `Killed ${sub.subagentId}.` : "Kill failed.";
            cx.notify();
          }, `Terminate sub-agent ${sub.subagentId}`)))
          .when(isHook, (e) => e.child(btn("hm-subv-dismiss", "Hide", P.seaHi, P.paper, async () => {
            await subagentsStore.dismiss(sub.parent, sub.subagentId);
            if (p.overlay) closeOverlay(p.overlay);
            else if (p.pane) run("pane.close", { pane: p.pane });
          }, "Hide this subagent from TEAM and the overworld")))
          .when(inPane && !!p.pane, (e) => e.child(btn("hm-subv-close-pane", "Close", P.seaHi, P.paper, () => {
            run("pane.close", { pane: p.pane });
          }, "Close this inspector pane")))));
  }
}
