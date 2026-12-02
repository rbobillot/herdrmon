// Font customizer dialog (opened from Herdrmon ▾ → Fonts…, or herdrmon.fonts).
// Lets the player customize font families AND sizes for Region title (HOENN),
// Pixel text, UI text, and the active layout's Terminal font.

import { div } from "gpui-kit";
import { Input, InputState, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, fonts, props, readTextFile, setShared, shared, writeTextFile } from "herdr";
import {
  DEFAULT_PIXEL_FONT, DEFAULT_PIXEL_SIZE, DEFAULT_REGION_FONT, DEFAULT_REGION_SIZE,
  DEFAULT_TERM_FONT, DEFAULT_TERM_SIZE, DEFAULT_UI_FONT, DEFAULT_UI_SIZE,
  P, clip, invalidateFontPrefs, pixelFont, pixelSize, regionFont, regionSize, txt, uiFont, uiSize, uiSz,
} from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();
const BUNDLED = [...new Set([DEFAULT_REGION_FONT, DEFAULT_PIXEL_FONT, DEFAULT_UI_FONT, "Pixelify Sans", "Geist Mono", DEFAULT_TERM_FONT])];
const MAX_VISIBLE = 80;

const TARGETS = [
  { key: "region", label: "Region title", desc: "Sidebar header (e.g. HOENN)", def: DEFAULT_REGION_FONT, defSize: DEFAULT_REGION_SIZE, min: 8, max: 28, sharedKey: "herdrmon.fontRegion", sizeKey: "herdrmon.fontRegionSize", sample: "HOENN" },
  { key: "pixel", label: "Pixel text", desc: "Towns, Pokémon, weather, dialogue", def: DEFAULT_PIXEL_FONT, defSize: DEFAULT_PIXEL_SIZE, min: 10, max: 24, sharedKey: "herdrmon.fontPixel", sizeKey: "herdrmon.fontPixelSize", sample: "LITTLEROOT TOWN" },
  { key: "ui", label: "UI text", desc: "Spaces, branches, tracks, menus", def: DEFAULT_UI_FONT, defSize: DEFAULT_UI_SIZE, min: 9, max: 20, sharedKey: "herdrmon.fontUi", sizeKey: "herdrmon.fontUiSize", sample: "feat/sound-effects · 3 working" },
  { key: "terminal", label: "Terminal", desc: "Layout terminal font & size (updates layout JSON)", def: DEFAULT_TERM_FONT, defSize: DEFAULT_TERM_SIZE, min: 9, max: 28, sharedKey: null, sizeKey: null, sample: "const mon = 'Treecko';" },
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
    this.termSize = DEFAULT_TERM_SIZE;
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
      const raw = await readTextFile(this.layoutPath());
      if (raw != null) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.font === "string" && parsed.font.trim()) this.termFont = parsed.font.trim();
        if (Number.isFinite(Number(parsed?.font_size))) this.termSize = Math.round(Number(parsed.font_size));
      }
    } catch {
      // Keep defaults if layout JSON isn't readable.
    }
    cx.notify();
  }

  currentOf(t) {
    if (t.key === "region") return regionFont();
    if (t.key === "pixel") return pixelFont();
    if (t.key === "ui") return uiFont();
    return this.termFont;
  }

  sizeOf(t) {
    if (t.key === "region") return regionSize();
    if (t.key === "pixel") return pixelSize();
    if (t.key === "ui") return uiSize();
    return this.termSize;
  }

  isDefault(t) {
    return this.currentOf(t) === t.def && this.sizeOf(t) === t.defSize;
  }

  async updateLayout(mutator, cx) {
    if (this.demo || this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    try {
      const path = this.layoutPath();
      const raw = await readTextFile(path);
      if (raw == null) {
        this.error = `Layout file not found: ${path}`;
        return;
      }
      const parsed = JSON.parse(raw);
      mutator(parsed);
      const next = `${JSON.stringify(parsed, null, 2)}\n`;
      await writeTextFile(path, next, raw);
      if (typeof parsed.font === "string" && parsed.font.trim()) this.termFont = parsed.font.trim();
      this.termSize = Number.isFinite(Number(parsed.font_size)) ? Math.round(Number(parsed.font_size)) : DEFAULT_TERM_SIZE;
    } catch (e) {
      this.error = `Could not update layout font: ${e?.message ?? e}`;
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  async chooseFont(t, name, cx) {
    this.error = null;
    if (t.sharedKey) {
      setShared(t.sharedKey, name === t.def ? null : name);
      invalidateFontPrefs();
      cx.notify();
      return;
    }
    await this.updateLayout((p) => { p.font = name; }, cx);
  }

  async chooseSize(t, size, cx) {
    const clamped = Math.max(t.min, Math.min(t.max, Math.round(size)));
    this.error = null;
    if (t.sizeKey) {
      setShared(t.sizeKey, clamped === t.defSize ? null : clamped);
      invalidateFontPrefs();
      cx.notify();
      return;
    }
    await this.updateLayout((p) => {
      if (clamped === DEFAULT_TERM_SIZE) delete p.font_size;
      else p.font_size = clamped;
    }, cx);
  }

  async resetTarget(t, cx) {
    if (t.sharedKey) {
      setShared(t.sharedKey, null);
      setShared(t.sizeKey, null);
      invalidateFontPrefs();
      cx.notify();
      return;
    }
    await this.updateLayout((p) => {
      p.font = DEFAULT_TERM_FONT;
      delete p.font_size;
    }, cx);
  }

  async resetAll(cx) {
    setShared("herdrmon.fontRegion", null);
    setShared("herdrmon.fontRegionSize", null);
    setShared("herdrmon.fontPixel", null);
    setShared("herdrmon.fontPixelSize", null);
    setShared("herdrmon.fontUi", null);
    setShared("herdrmon.fontUiSize", null);
    invalidateFontPrefs();
    if (!this.isDefault(TARGETS[3])) {
      await this.resetTarget(TARGETS[3], cx);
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
    const curSize = this.sizeOf(curTarget);
    const customCount = TARGETS.filter((t) => !this.isDefault(t)).length;

    const btn = (id, label, onClick, { active = false, tip = null } = {}) => div().id(id)
      .flex_none().px(8).py(3).rounded(4).border(2).border_color(P.line).cursor_pointer()
      .bg(active ? P.pick : P.sea)
      .hover((s) => s.bg(active ? P.pick : P.seaHi))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(label));

    const targetRow = (t) => {
      const active = t.key === curTarget.key;
      const val = this.currentOf(t);
      const sz = this.sizeOf(t);
      const changed = !this.isDefault(t);
      return div().id(`hm-ft-t-${t.key}`).flex_none().flex().flex_col().gap(2).px(8).py(6).rounded(5).cursor_pointer()
        .bg(active ? P.pick : changed ? P.seaHi : "#2f6dad")
        .border(2).border_color(active ? P.gold : changed ? "#78c0f8" : "#5c9ee0")
        .hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.selected = t.key; this.error = null; cx.notify(); })
        .child(div().flex().items_center().justify_between().gap(4)
          .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child(t.label))
          .when(changed, (e) => e.child(div().px(4).rounded(2).bg(P.gold).font_family(ui).text_size(uiSz(9)).text_color(P.line).child("Custom"))))
        .child(div().font_family(val).text_size(11.5).text_color("#e6f2ff").truncate().child(`${val} · ${sz} px`));
    };

    const q = this.query.trim().toLowerCase();
    const all = this.allFontNames();
    const matched = q ? all.filter((f) => f.toLowerCase().includes(q)) : all;
    const cap = checking() ? 2 : MAX_VISIBLE;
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
          .child(div().font_family(name).text_size(12.5).text_color(P.paper).truncate().child(name))
          .when(isDef, (e) => e.child(div().px(4).py(0).rounded(3).bg(P.versionLo).border(1).border_color(P.line).font_family(ui).text_size(uiSz(9.5)).text_color(P.gold).child("Default")))
          .when(!isDef && isBundled, (e) => e.child(div().px(4).py(0).rounded(3).bg(P.seaLo).font_family(ui).text_size(uiSz(9.5)).text_color("#a8c0d8").child("Bundled"))))
        .child(div().font_family(name).text_size(12).text_color("#d4e8fc").truncate().child(clip(curTarget.sample, 24)));
    };

    return div().id("hm-fonts").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); closeOverlay(props()?.overlay); }
      })
      .child(div().flex_none().flex().items_center().justify_between().px(12).py(7).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(10)
          .child(txt(`${X.title} FONTS`, { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("Customize region, pixel, UI & terminal fonts and sizes")))
        .child(div().flex().items_center().gap(6)
          .when(customCount > 0, (e) => e.child(btn("hm-ft-reset-all", `Reset all (${customCount})`, (_e, cx) => this.resetAll(cx))))
          .child(btn("hm-ft-close", "Close", () => closeOverlay(props()?.overlay)))))
      .child(div().flex_1().min_h(0).flex()
        .child(div().w(232).flex_none().h_full().flex().flex_col().gap(5).p(8).bg(P.seaLo).border_r(2).border_color(P.line)
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.gold).px(2).child("FONT TARGETS"))
          .child(div().id("hm-ft-targets").flex_1().min_h(0).flex().flex_col().gap(5).overflow_y_scroll().track_scroll(this.leftScroll)
            .children(TARGETS.map(targetRow)))
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#a8c0d8").whitespace_normal().px(2)
            .child("Bundled: Silkscreen & Pixelify Sans (SIL OFL), plus Geist & JetBrains Mono, or any installed font.")))
        .child(div().flex_1().min_w(0).h_full().flex().flex_col().bg(P.sea)
          .child(div().flex_none().flex().items_center().justify_between().gap(10).px(12).py(8).bg(P.seaLo).border_b(2).border_color(P.line)
            .child(div().flex_1().min_w(0).flex().flex_col().gap(3)
              .child(div().flex().items_center().gap(8)
                .child(txt(curTarget.label, { size: 16, color: P.paper, shadow: P.line }))
                .child(div().px(5).py(1).rounded(3).bg(P.sea).border(1).border_color("#4a88c8").font_family(curFont).text_size(11.5).text_color(P.gold).child(curFont)))
              .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child(curTarget.desc))
              .child(div().flex().items_center().gap(8)
                .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("Size:"))
                .child(btn("hm-ft-sz-down", "−", (_e, cx) => this.chooseSize(curTarget, curSize - 1, cx), { tip: "Smaller font size" }))
                .child(div().w(44).flex().justify_center().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child(`${curSize} px`))
                .child(btn("hm-ft-sz-up", "+", (_e, cx) => this.chooseSize(curTarget, curSize + 1, cx), { tip: "Larger font size" })))
              .child(div().mt(2).px(8).py(4).rounded(4).bg("#1e4878").border(1).border_color("#4a88c8")
                .font_family(curFont).text_size(curSize).text_color(P.paper).truncate().child(curTarget.sample))
              .when(!!this.error, (e) => e.child(div().font_family(ui).text_size(uiSz(11)).text_color(P.blocked).child(this.error))))
            .when(!this.isDefault(curTarget), (e) => e.child(btn("hm-ft-reset", "Reset", (_e, cx) => this.resetTarget(curTarget, cx), { tip: `Restore default (${curTarget.def}, ${curTarget.defSize} px)` }))))
          .child(div().flex_none().flex().items_center().gap(6).px(12).py(8).border_b(2).border_color(P.seaLo)
            .child(div().flex_1().min_w(0).px(8).py(2).bg(P.paper).border(2).border_color(P.line).rounded(4)
              .child(Input.new(this.input).h(22).text_size(uiSz(12)).text_color(P.ink)))
            .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc").child(`${matched.length} font${matched.length === 1 ? "" : "s"}`)))
          .child(div().flex_none().flex().flex_wrap().gap(5).px(12).py(6).border_b(1).border_color(P.seaLo)
            .children(BUNDLED.map((name, idx) => btn(`hm-ft-quick-${idx}`, name, (_e, cx) => this.chooseFont(curTarget, name, cx), { active: name === curFont }))))
          .child(div().id("hm-ft-list").flex_1().min_h(0).flex().flex_col().gap(4).p(10).overflow_y_scroll().track_scroll(this.listScroll)
            .children(visible.length
              ? [
                  ...visible.map(fontRow),
                  ...(matched.length > visible.length
                    ? [div().pt(4).font_family(ui).text_size(uiSz(11)).text_color("#a8c0d8")
                        .child(`Showing ${visible.length} of ${matched.length} — type above to filter`)]
                    : []),
                ]
              : [div().p(16).font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child("No installed fonts match that filter.")]))));
  }
}
