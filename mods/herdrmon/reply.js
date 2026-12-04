// Reply popup opened by the overworld dialogue's REPLY choice, the reply command, or other roles.
// Sends text directly to the target terminal via `hc send` without reopening terminal panes.

import { div } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import { checking, closeOverlay, hc, props, setShared, shared } from "herdr";
import { P, STATE, clip, txt, uiFont, uiSz, upper } from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();

function wrapShellCommand(cmd, shellBin, status) {
  const trimmed = String(cmd ?? "").trim();
  if (!trimmed || status === "working" || /[;&|]\s*$/.test(trimmed)) return { payload: trimmed, tagged: false };
  const sh = String(shellBin ?? "").toLowerCase();
  if (sh === "fish") return { payload: `${trimmed}; echo "[exit:$status]"`, tagged: true };
  if (sh === "nu" || sh === "nushell") return { payload: `${trimmed}; print $"[exit:($env.LAST_EXIT_CODE)]"`, tagged: true };
  if (!sh || /^(?:zsh|bash|sh|dash|ksh|mksh|ash)$/.test(sh)) {
    return { payload: `${trimmed}; echo "[exit:$?]"`, tagged: true };
  }
  return { payload: trimmed, tagged: false };
}

export default class Reply {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.text = "";
    this.sending = false;
    this.error = "";
    this.input = InputState.new({ placeholder: "Type a message to send…" });
    this.input.on("change", () => {
      this.text = String(this.input.value() ?? "");
      if (this.error) this.error = "";
      cx.notify();
    });
    this.input.on("submit", () => this.send(cx));
    if (!checking()) {
      this.input.focus();
      cx.timer.after(40, () => this.input?.focus());
    }
  }

  close() {
    this.input?.release?.();
  }

  async send(cx) {
    if (checking() || this.sending) return;
    const p = props() ?? {};
    const msg = String(this.input?.value?.() ?? this.text ?? "").trim();
    if (!msg) {
      this.error = "Enter a message first.";
      cx.notify();
      return;
    }
    if (this.demo || p.demo) {
      closeOverlay(p.overlay);
      return;
    }
    const address = p.address;
    if (!address) {
      this.error = "No target terminal.";
      cx.notify();
      return;
    }
    this.sending = true;
    this.error = "";
    this.input?.set_loading?.(true);
    cx.notify();
    try {
      const isShell = p.kind === "shell";
      let baseline = "";
      let payload = msg;
      let tagged = false;
      if (isShell) {
        try {
          const pre = await hc(["read", address, "--lines", "40", "--json"]);
          if (pre?.code === 0 && pre.stdout) baseline = JSON.parse(pre.stdout)?.text ?? "";
        } catch { /* ignore baseline read error */ }
        const wrapped = wrapShellCommand(msg, p.shellBin, p.status);
        payload = wrapped.payload;
        tagged = wrapped.tagged;
      }
      const args = ["send", ...(p.rawStatus === "blocked" || p.status === "blocked" ? ["--force"] : []), "--json", address, payload];
      const r = await hc(args);
      if (!r || r.code !== 0) {
        const detail = String(r?.stderr || r?.stdout || "").trim();
        this.error = detail ? clip(detail.replace(/\s+/g, " "), 90) : "Failed to send message.";
        this.sending = false;
        this.input?.set_loading?.(false);
        cx.notify();
        return;
      }
      if (isShell) {
        const prev = shared("herdrmon.shellRuns");
        const next = prev && typeof prev === "object" && !Array.isArray(prev) ? { ...prev } : {};
        const now = Date.now();
        for (const [k, v] of Object.entries(next)) {
          if (!v || now - (v.sentAt ?? 0) > 10 * 60 * 1000) delete next[k];
        }
        next[address] = { cmd: msg, sentAt: now, baseline, tagged };
        setShared("herdrmon.shellRuns", next);
      }
      closeOverlay(p.overlay);
    } catch (err) {
      this.error = clip(String(err?.message || err || "Failed to send message."), 90);
      this.sending = false;
      this.input?.set_loading?.(false);
      cx.notify();
    }
  }

  render(cx) {
    const p = props() ?? {};
    const ui = uiFont();
    const isDemo = this.demo || !!p.demo;
    const kind = p.kind ?? "agent";
    const status = p.status ?? (isDemo ? "working" : "idle");
    const title = p.title || (isDemo ? "fix login" : "Terminal");
    const progName = p.progName || (kind === "agent" ? "Agent" : "Shell");
    const lastSaid = p.lastSaid || (isDemo ? "Waiting for your reply…" : "");
    const subagentNote = String(p.subagentNote || "");
    const st = kind === "agent" ? (STATE[status] ?? STATE.idle) : { word: progName, color: P.seaHi };
    const sub = kind === "agent"
      ? `${p.species ? `${p.species}${p.level ? ` Lv ${p.level}` : ""} · ` : ""}${progName}`
      : progName;
    const canSend = !this.sending && String(this.text ?? "").trim().length > 0;

    return div().id("hm-reply").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .on_key_down((e, c) => {
        if (e.key === "escape") {
          c.stop_propagation();
          closeOverlay(p.overlay);
        }
      })
      .child(div().flex_none().flex().items_center().justify_between().gap(8).px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(6).min_w(0).flex_1()
          .child(div().w(8).h(8).rounded(4).flex_none().bg(st.color))
          .child(div().min_w(0).truncate().child(txt(clip(upper(title), 24), { size: 13, color: P.paper, shadow: P.line }))))
        .child(div().flex_none().px(6).py(1).rounded(3).bg(st.color).border(1).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(kind === "agent" ? P.line : P.paper).child(st.word))))
      .child(div().flex_1().min_h(0).flex().flex_col().gap(8).p(10)
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child(`To ${sub}`))
        .when(!!subagentNote, (e) => e.child(div().px(8).py(5).rounded(4).bg(P.seaLo).border(1).border_color("#4a88c8")
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#d4e8fc").whitespace_normal().child(subagentNote))))
        .when(!!lastSaid, (e) => e.child(div().px(8).py(6).rounded(4).bg(P.cream).border(1).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.ink).whitespace_normal().child(clip(lastSaid, 170)))))
        .child(Input.new(this.input).h(32).px(8).rounded(4).border(2).border_color(P.line).bg(P.paper).text_size(uiSz(12.5)).text_color(P.line))
        .when(!!this.error, (e) => e.child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#ffd0c8").whitespace_normal().child(this.error))))
      .child(div().flex_none().flex().items_center().justify_end().gap(8).px(10).py(7).bg(P.seaLo).border_t(2).border_color(P.line)
        .child(div().id("hm-reply-cancel").px(10).py(4).rounded(3).bg(P.sea).border(1).border_color(P.line)
          .cursor_pointer().hover((s) => s.bg(P.seaHi).border_color(P.gold))
          .on_mouse_down("left", stop)
          .on_click(() => closeOverlay(p.overlay))
          .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child("Cancel")))
        .child(div().id("hm-reply-send").px(12).py(4).rounded(3)
          .bg(canSend ? P.versionLo : "#284c70")
          .border(1).border_color(canSend ? P.gold : P.line)
          .cursor_pointer()
          .when(canSend, (e) => e.hover((s) => s.bg(P.version)))
          .on_mouse_down("left", stop)
          .on_click(() => this.send(cx))
          .child(div().font_family(ui).text_size(uiSz(12)).text_color(canSend ? P.paper : "#98b4d0")
            .child(this.sending ? "Sending…" : "Send"))));
  }
}
