// Font customizer dialog (opened from Herdrmon ▾ → Fonts…, or herdrmon.fonts).
// Lets the player customize Region title (HOENN), Pixel text, UI text, and the
// active layout's Terminal font using any bundled or installed system font.

import { div } from "gpui-kit";
import { Input, InputState, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, fonts, props, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { DEFAULT_PIXEL_FONT, DEFAULT_REGION_FONT, DEFAULT_TERM_FONT, DEFAULT_UI_FONT, P, clip, pixelFont, regionFont, txt, uiFont } from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();
const BUNDLED = [DEFAULT_REGION_FONT, DEFAULT_PIXEL_FONT, DEFAULT_UI_FONT, "Geist Mono", DEFAULT_TERM_FONT];
const MAX_VISIBLE = 80;

const TARGETS = [
  { key: "region", label: "Region title", desc: "Sidebar header (e.g. HOENN)", def: DEFAULT_REGION_FONT, sharedKey: "herdrmon.fontRegion", sample: "HOENN" },
  { key: "pixel", label: "Pixel text", desc: "Towns, Pokémon, weather, dialogue", def: DEFAULT_PIXEL_FONT, sharedKey: "herdrmon.fontPixel", sample: "LITTLEROOT TOWN" },
  { key: "ui", label: "UI text", desc: "Spaces, branches, tracks, menus", def: DEFAULT_UI_FONT, sharedKey: "herdrmon.fontUi", sample: "feat/sound-effects · 3 working" },
  { key: "terminal", label: "Terminal", desc: "Layout terminal font (updates layout JSON)", def: DEFAULT_TERM_FONT, sharedKey: null, sample: "const mon = 'Treecko';" },
];

export default class FontsDialog {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.selected = "region";
    this.query = "";
    this.error = null;
    this.busy = false;
    this.layoutName = shared("layout") || "Herdrmon-Emerald";
    this.termFont = DEFAULT_TERM_FONT;
    this.layoutText = null;
    this.leftScroll = ScrollHandle.new();
    this.listScroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Filter installed fonts…" });
    this.input.on("change", () => {
      this.query = String(this.input.value() ?? "");
      cx.notify();
    });
    if (!this.demo && !checking()) {
      this.loadLayoutFont(cx);
      this.input.focus();
      cx.timer.after(40, () => this.input?.focus());
    }
  }

  close() {
    this.leftScroll?.release();
    this.listScroll?.release();
  }

  layoutPath() {
    const name = shared("layout") || this.layoutName || "Herdrmon-Emerald";
    return `${appHome()}/layouts/${name}.json`;
  }

  async loadLayoutFont(cx) {
    try {
      const path = this.layoutPath();
      const raw = await readTextFile(path);
      if (raw != null) {
        this.layoutText = raw;
        const parsed = JSON.parse(raw);
        if (typeof parsed?.font === "string" && parsed.font.trim()) this.termFont = parsed.font.trim();
      }
    } catch {
      // Keep default if layout JSON isn't readable.
    }
    cx.notify();
  }

  currentOf(t) {
    if (t.key === "region") return regionFont();
    if (t.key === "pixel") return pixelFont();
    if (t.key === "ui") return uiFont();
    return this.termFont;
  }

  isDefault(t) {
    return this.currentOf(t) === t.def;
  }

  async chooseFont(t, name, cx) {
    this.error = null;
    if (t.sharedKey) {
      setShared(t.sharedKey, name === t.def ? null : name);
      cx.notify();
      return;
    }
    if (this.demo || this.busy) return;
    this.busy = true;
    cx.notify();
    try {
      const path = this.layoutPath();
      const raw = await readTextFile(path);
      if (raw == null) {
        this.error = `Layout file not found: ${path}`;
        return;
      }
      const parsed = JSON.parse(raw);
      parsed.font = name;
      const next = `${JSON.stringify(parsed, null, 2)}\n`;
      await writeTextFile(path, next, raw);
      this.layoutText = next;
      this.termFont = name;
    } catch (e) {
      this.error = `Could not update layout font: ${e?.message ?? e}`;
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  async resetAll(cx) {
    setShared("herdrmon.fontRegion", null);
    setShared("herdrmon.fontPixel", null);
    setShared("herdrmon.fontUi", null);
    if (this.termFont !== DEFAULT_TERM_FONT) {
      await this.chooseFont(TARGETS[3], DEFAULT_TERM_FONT, cx);
    } else {
      cx.notify();
    }
  }

  allFontNames() {
    if (checking()) return BUNDLED;
    const raw = typeof fonts === "function" ? fonts() : [];
    const set = new Set(BUNDLED);
    if (Array.isArray(raw)) {
      for (const f of raw) if (typeof f === "string" && f.trim()) set.add(f.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  render(_cx) {
    const X = this.X;
    const ui = uiFont();
    const curTarget = TARGETS.find((t) => t.key === this.selected) ?? TARGETS[0];
    const curFont = this.currentOf(curTarget);
    const customCount = TARGETS.filter((t) => !this.isDefault(t)).length;

    const btn = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id)
      .flex_none().px(8).py(3).rounded(4).border(2).border_color(P.line).cursor_pointer()
      .bg(active ? P.pick : P.sea)
      .hover((s) => s.bg(active ? P.pick : P.seaHi))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(11.5).text_color(P.paper).child(label));

    const targetRow = (t) => {
      const active = t.key === curTarget.key;
      const val = this.currentOf(t);
      const changed = val !== t.def;
      return div().id(`hm-ft-t-${t.key}`).flex_none().flex().flex_col().gap(2).px(8).py(6).rounded(5).cursor_pointer()
        .bg(active ? P.pick : changed ? P.seaHi : "#2f6dad")
        .border(2).border_color(active ? P.gold : changed ? "#78c0f8" : "#5c9ee0")
        .hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.selected = t.key; this.error = null; cx.notify(); })
        .child(div().flex().items_center().justify_between().gap(4)
          .child(div().font_family(ui).text_size(12).text_color(P.paper).child(t.label))
          .when(changed, (e) => e.child(div().px(4).rounded(2).bg(P.gold).font_family(ui).text_size(9).text_color(P.line).child("Custom"))))
        .child(div().font_family(val).text_size(t.key === "region" ? 10 : 12).text_color("#e6f2ff").truncate().child(val));
    };

    const q = this.query.trim().toLowerCase();
    const all = this.allFontNames();
    const matched = q ? all.filter((f) => f.toLowerCase().includes(q)) : all;
    const cap = checking() ? 4 : MAX_VISIBLE;
    const visible = matched.slice(0, cap);

    const fontRow = (name, i) => {
      const selected = name === curFont;
      const isDef = name === curTarget.def;
      const isBundled = BUNDLED.includes(name);
      return div().id(`hm-ft-item-${i}`).flex_none().flex().items_center().justify_between().gap(8).px(10).py(5).rounded(4).cursor_pointer()
        .bg(selected ? P.pick : i % 2 ? "#24578c" : "#2b629c")
        .border(1).border_color(selected ? P.gold : "#4a88c8")
        .hover((s) => s.bg(selected ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => this.chooseFont(curTarget, name, cx))
        .child(div().flex().items_center().gap(6).min_w(0).flex_1()
          .child(div().font_family(name).text_size(curTarget.key === "region" ? 11 : 13).text_color(P.paper).truncate().child(name))
          .when(isDef, (e) => e.child(div().px(4).py(0).rounded(3).bg(P.emeraldLo).border(1).border_color(P.line).font_family(ui).text_size(9.5).text_color(P.gold).child("Default")))
          .when(!isDef && isBundled, (e) => e.child(div().px(4).py(0).rounded(3).bg(P.seaLo).font_family(ui).text_size(9.5).text_color("#a8c0d8").child("Bundled"))))
        .child(div().font_family(name).text_size(curTarget.key === "region" ? 10 : 12).text_color("#d4e8fc").truncate().child(clip(curTarget.sample, 24)));
    };

    return div().id("hm-fonts").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); closeOverlay(props()?.overlay); }
      })
      .child(div().flex_none().flex().items_center().justify_between().px(12).py(7).bg(P.emeraldLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(10)
          .child(txt(`${X.title} FONTS`, { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(11.5).text_color("#d4e8fc").child("Customize region, pixel, UI & terminal fonts")))
        .child(div().flex().items_center().gap(6)
          .when(customCount > 0, (e) => e.child(btn("hm-ft-reset-all", `Reset all (${customCount})`, (_e, cx) => this.resetAll(cx))))
          .child(btn("hm-ft-close", "Close", () => closeOverlay(props()?.overlay)))))
      .child(div().flex_1().min_h(0).flex()
        .child(div().w(224).flex_none().h_full().flex().flex_col().gap(5).p(8).bg(P.seaLo).border_r(2).border_color(P.line)
          .child(div().font_family(ui).text_size(10.5).text_color(P.gold).px(2).child("FONT TARGETS"))
          .child(div().id("hm-ft-targets").flex_1().min_h(0).flex().flex_col().gap(5).overflow_y_scroll().track_scroll(this.leftScroll)
            .children(TARGETS.map(targetRow)))
          .child(div().font_family(ui).text_size(10.5).text_color("#a8c0d8").whitespace_normal().px(2)
            .child("Bundled: Silkscreen & Pixelify Sans (SIL OFL), plus Geist & JetBrains Mono, or any installed font.")))
        .child(div().flex_1().min_w(0).h_full().flex().flex_col().bg(P.sea)
          .child(div().flex_none().flex().items_center().justify_between().gap(10).px(12).py(8).bg(P.seaLo).border_b(2).border_color(P.line)
            .child(div().flex_1().min_w(0).flex().flex_col().gap(2)
              .child(div().flex().items_center().gap(8)
                .child(txt(curTarget.label, { size: 16, color: P.paper, shadow: P.line }))
                .child(div().px(5).py(1).rounded(3).bg(P.sea).border(1).border_color("#4a88c8").font_family(curFont).text_size(curTarget.key === "region" ? 10 : 12).text_color(P.gold).child(curFont)))
              .child(div().font_family(ui).text_size(11.5).text_color("#d4e8fc").child(curTarget.desc))
              .child(div().mt(2).px(8).py(4).rounded(4).bg("#1e4878").border(1).border_color("#4a88c8")
                .font_family(curFont).text_size(curTarget.key === "region" ? 10 : 14).text_color(P.paper).truncate().child(curTarget.sample))
              .when(!!this.error, (e) => e.child(div().font_family(ui).text_size(11).text_color(P.blocked).child(this.error))))
            .when(!this.isDefault(curTarget), (e) => e.child(btn("hm-ft-reset", "Reset", (_e, cx) => this.chooseFont(curTarget, curTarget.def, cx), { tip: `Restore default (${curTarget.def})` }))))
          .child(div().flex_none().flex().items_center().gap(6).px(12).py(8).border_b(2).border_color(P.seaLo)
            .child(div().flex_1().min_w(0).px(8).py(2).bg(P.paper).border(2).border_color(P.line).rounded(4)
              .child(Input.new(this.input).h(22).text_size(12).text_color(P.ink)))
            .child(div().font_family(ui).text_size(11).text_color("#d4e8fc").child(`${matched.length} font${matched.length === 1 ? "" : "s"}`)))
          .child(div().flex_none().flex().flex_wrap().gap(5).px(12).py(6).border_b(1).border_color(P.seaLo)
            .children(BUNDLED.map((name, idx) => btn(`hm-ft-quick-${idx}`, name, (_e, cx) => this.chooseFont(curTarget, name, cx), { active: name === curFont }))))
          .child(div().id("hm-ft-list").flex_1().min_h(0).flex().flex_col().gap(4).p(10).overflow_y_scroll().track_scroll(this.listScroll)
            .children(visible.length
              ? [
                  ...visible.map(fontRow),
                  ...(matched.length > visible.length
                    ? [div().pt(4).font_family(ui).text_size(11).text_color("#a8c0d8")
                        .child(`Showing ${visible.length} of ${matched.length} — type above to filter`)]
                    : []),
                ]
              : [div().p(16).font_family(ui).text_size(12).text_color("#d4e8fc").child("No installed fonts match that filter.")]))));
  }
}
