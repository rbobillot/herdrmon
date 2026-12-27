// Agent Pokémon & Custom Sprite picker (bar "Sprites" button, PartyHead "Sprites", or herdrmon.sprites).
// Lets users bind any Gen 1–3 Emerald Pokémon sprite (or upload their own image saved under
// ~/.config/herdr-app/herdrmon/sprites/) to any agent, persisted in shared("herdrmon.partners").

import * as fs from "fs/promises";
import { div, image } from "gpui-kit";
import { Input, InputState, ScrollHandle } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, knownAgents, pickFiles, props, setShared, shared } from "herdr";
import { P, clip, customSprite, front, icon, partnerIcon, txt, uiFont, uiSz, upper } from "./kit.js";
import { monLabel } from "./editions/pokedex.js";
import { customPartners, partnerKeyOf, partnerOf } from "./model.js";
import { EVERSTONE_KEY, EVOLVING_KEY, everstoneEntries, evolutionEntries, evolutionState } from "./evolution.js";

const DEFAULT_NAMES = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
  gemini: "Gemini",
  copilot: "Copilot",
  amp: "Amp",
  pi: "Pi",
  grok: "Grok",
  kiro: "Kiro",
  goose: "goose",
  aider: "Aider",
  droid: "Droid",
  kimi: "Kimi",
  hermes: "Hermes",
  antigravity: "Antigravity",
  crush: "Crush",
  omp: "oh-my-pi",
  pig: "PiG",
  "dsh-tui": "DeepSeek Harness",
  mastracode: "Mastra Code",
  qoder: "Qoder",
  muse: "Muse",
  "command-code": "Command Code",
  "prime-agent": "Prime",
  ollama: "Ollama",
  agent: "Other agents",
};

const SPRITES_REL_DIR = "herdrmon/sprites";
const IMG_RE = /\.(png|jpe?g|gif|webp|svg)$/i;
const PAGE_SIZE = 24;
const stop = (_e, cx) => cx.stop_propagation();

export default class Sprites {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.selectedAgent = X.mainAgents?.[0] ?? "claude";
    this.tab = "all"; // "all" | "1" | "2" | "3" | "custom"
    this.page = 0;
    this.query = "";
    this.error = null;
    this.busy = false;
    this.known = [];
    this.customFiles = [];
    this.agentScroll = ScrollHandle.new();
    this.gridScroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Search name or #…" });
    this.input.on("change", () => {
      this.query = String(this.input.value() ?? "");
      this.page = 0;
      cx.notify();
    });
    if (!this.demo && !checking()) {
      this.loadAsync(cx);
      this.input.focus();
      cx.timer.after(40, () => this.input?.focus());
    }
  }

  close() {
    this.agentScroll?.release();
    this.gridScroll?.release();
  }

  async loadAsync(cx) {
    try {
      if (typeof knownAgents === "function") {
        const list = await knownAgents().catch(() => []);
        if (Array.isArray(list)) this.known = list;
      }
    } catch {}
    await this.refreshCustomFiles();
    cx.notify();
  }

  spritesDir() {
    return `${appHome()}/${SPRITES_REL_DIR}`;
  }

  async refreshCustomFiles() {
    const dir = this.spritesDir();
    try {
      if (!(await fs.exists(dir))) {
        this.customFiles = [];
        return;
      }
      const names = await fs.readdir(dir);
      this.customFiles = names
        .filter((n) => IMG_RE.test(n) && !n.startsWith("."))
        .sort((a, b) => a.localeCompare(b))
        .map((n) => ({ name: n.replace(/\.[^.]+$/, ""), fileName: n, file: `${SPRITES_REL_DIR}/${n}` }));
    } catch {
      this.customFiles = [];
    }
  }

  agentList() {
    const X = this.X;
    const byKey = new Map();
    const put = (key, name, group) => {
      if (!key) return;
      const cur = byKey.get(key);
      if (!cur) byKey.set(key, { key, name: name || DEFAULT_NAMES[key] || key, group });
      else if (name && cur.name === cur.key) cur.name = name;
    };
    const main = X.mainAgents ?? [];
    for (const k of main) put(k, DEFAULT_NAMES[k] ?? k, "main");
    for (const k of Object.keys(X.partners ?? {})) if (k !== "agent") put(k, DEFAULT_NAMES[k] ?? k, main.includes(k) ? "main" : "other");
    for (const a of this.known) {
      if (!a?.key || a.key === "agent") continue;
      put(a.key, a.name, main.includes(a.key) ? "main" : "other");
    }
    if (!this.demo && !checking()) {
      for (const a of agents()) {
        const k = a.program?.key;
        if (k && k !== "agent") put(k, a.program?.name ?? k, main.includes(k) ? "main" : "other");
      }
    }
    for (const k of Object.keys(customPartners())) {
      if (k !== "agent") put(k, DEFAULT_NAMES[k] ?? k, main.includes(k) ? "main" : "other");
    }
    put("agent", DEFAULT_NAMES.agent, "fallback");
    const all = [...byKey.values()];
    return [
      ...all.filter((a) => a.group === "main"),
      ...all.filter((a) => a.group === "other").sort((a, b) => a.name.localeCompare(b.name)),
      ...all.filter((a) => a.group === "fallback"),
    ];
  }

  updateOverride(agentKey, value) {
    if (this.demo || checking()) return;
    const previous = customPartners(), next = { ...previous };
    if (value == null) delete next[agentKey];
    else next[agentKey] = value;
    const switched = new Set(agents().filter(({ program, app }) =>
      partnerKeyOf(this.X, program, app, previous) !== partnerKeyOf(this.X, program, app, next)).map((p) => p.address));
    for (const [key, read] of [[EVOLVING_KEY, evolutionEntries], [EVERSTONE_KEY, everstoneEntries]]) {
      const entries = Object.entries(read(shared(key)));
      const kept = entries.filter(([address, entry]) => entry.partnerKey !== agentKey && !switched.has(address));
      if (kept.length !== entries.length) setShared(key, evolutionState(Object.fromEntries(kept)));
    }
    setShared("herdrmon.partners", Object.keys(next).length ? next : null);
  }

  bindMon(agentKey, species) {
    this.error = null;
    this.updateOverride(agentKey, { kind: "mon", species, evolve: false });
  }

  toggleEvolve(agentKey) {
    const ov = customPartners()[agentKey];
    if (ov?.kind !== "mon" || !this.X.evolutions?.[ov.species]) return;
    this.updateOverride(agentKey, { ...ov, evolve: !ov.evolve });
  }

  /** Each of this agent's sessions gets its own first-stage Pokémon (`partnerOf()` with an address). */
  bindRandom(agentKey) {
    this.error = null;
    this.updateOverride(agentKey, { kind: "random" });
  }

  bindCustom(agentKey, file, name) {
    this.error = null;
    this.updateOverride(agentKey, { kind: "custom", file, name });
  }

  resetAgent(agentKey) {
    this.error = null;
    this.updateOverride(agentKey, null);
  }

  resetAll() {
    if (this.demo || checking()) return;
    this.error = null;
    if (shared(EVOLVING_KEY)) setShared(EVOLVING_KEY, null);
    if (shared(EVERSTONE_KEY)) setShared(EVERSTONE_KEY, null);
    setShared("herdrmon.partners", null);
  }

  async uploadSprite(cx) {
    if (this.busy || this.demo || checking()) return;
    this.error = null;
    this.busy = true;
    cx.notify();
    try {
      const picked = await pickFiles({ prompt: "Choose a sprite image (PNG, GIF, JPG, SVG, WEBP)", multiple: false });
      const src = picked?.[0];
      if (!src) return;
      if (!IMG_RE.test(src)) {
        this.error = "Unsupported file type. Use PNG, GIF, JPG, SVG, or WEBP.";
        return;
      }
      const base = src.split(/[\\/]/).pop() ?? "sprite.png";
      const ext = (base.match(/\.[^.]+$/)?.[0] ?? ".png").toLowerCase();
      const stem = base.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "sprite";
      const fileName = `${stem}-${Date.now().toString(36)}${ext}`;
      const dir = this.spritesDir();
      const dst = `${dir}/${fileName}`;
      await fs.mkdir(dir, { recursive: true });
      try {
        const bytes = await fs.readFile(src);
        await fs.writeFile(dst, bytes);
      } catch {
        await exec("cp", [src, dst]);
      }
      await this.refreshCustomFiles();
      this.bindCustom(this.selectedAgent, `${SPRITES_REL_DIR}/${fileName}`, stem);
      this.tab = "custom";
    } catch (e) {
      this.error = `Upload failed: ${e?.message ?? String(e)}`;
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  async deleteCustomFile(item, cx) {
    this.error = null;
    try {
      await fs.unlink(`${appHome()}/${item.file}`).catch(() => {});
      const cur = { ...customPartners() };
      let changed = false;
      for (const [k, v] of Object.entries(cur)) {
        if (v?.kind === "custom" && v.file === item.file) {
          delete cur[k];
          changed = true;
        }
      }
      if (changed) setShared("herdrmon.partners", Object.keys(cur).length ? cur : null);
      await this.refreshCustomFiles();
    } catch (e) {
      this.error = `Delete failed: ${e?.message ?? String(e)}`;
    }
    cx.notify();
  }

  filteredMons() {
    const q = this.query.trim().toLowerCase().replace(/^#/, "");
    const key = `${this.X.key}|${this.tab}|${q}`;
    if (this._monsKey === key) return this._monsList;
    const dex = this.X.pokedex ?? [];
    const cap = checking() ? 4 : dex.length;
    const start = this.tab === "2" ? 151 : this.tab === "3" ? 251 : 0;
    const end = Math.min(dex.length, this.tab === "1" ? 151 : this.tab === "2" ? 251 : dex.length);
    const out = [];
    for (let i = start; i < end; i++) {
      const sp = dex[i];
      const num = i + 1;
      const gen = i < 151 ? 1 : i < 251 ? 2 : 3;
      if (q) {
        const label = monLabel(sp);
        const numStr = String(num).padStart(3, "0");
        if (!sp.includes(q) && !label.toLowerCase().includes(q) && !numStr.includes(q) && String(num) !== q) continue;
        out.push({ sp, num, gen, label });
      } else {
        out.push({ sp, num, gen });
      }
      if (out.length >= cap) break;
    }
    this._monsKey = key;
    return (this._monsList = out);
  }

  render() {
    const X = this.X;
    const ui = uiFont();
    const overrides = customPartners();
    const overrideCount = Object.keys(overrides).length;
    const allAgents = this.agentList();
    if (!allAgents.some((a) => a.key === this.selectedAgent)) this.selectedAgent = allAgents[0]?.key ?? "claude";
    const selObj = allAgents.find((a) => a.key === this.selectedAgent) ?? allAgents[0];
    const selPartner = partnerOf(X, { key: selObj.key, name: selObj.name }, null, 5, overrides);
    const selOverride = overrides[selObj.key] ?? null;
    const canEvolve = selOverride?.kind === "mon" && !!X.evolutions?.[selOverride.species];
    const selRandom = selOverride?.kind === "random";

    const btn = (id, label, onClick, { active = false, danger = false, tip = null } = {}) => div().id(id)
      .flex_none().px(8).py(3).rounded(4).border(2).border_color(P.line).cursor_pointer()
      .bg(danger ? P.blocked : active ? P.pick : P.sea)
      .hover((s) => s.bg(danger ? P.pick : active ? P.pick : P.seaHi))
      .on_mouse_down("left", stop)
      .when(!!tip, (e) => e.tooltip(tip))
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(label));

    const agentRow = (a) => {
      const p = partnerOf(X, { key: a.key, name: a.name }, null, 5, overrides);
      const selected = a.key === selObj.key;
      const isCustom = !!overrides[a.key];
      return div().id(`hm-sp-ag-${a.key}`).flex_none().flex().items_center().gap(6).px(6).py(4).rounded(5).cursor_pointer()
        .bg(selected ? P.pick : isCustom ? P.seaHi : "#2f6dad")
        .border(2).border_color(selected ? P.gold : isCustom ? "#78c0f8" : "#5c9ee0")
        .hover((s) => s.bg(selected ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.selectedAgent = a.key; this.error = null; cx.notify(); })
        .child(partnerIcon(X, p, selected, `hm-sp-ai-${a.key}`, 1))
        .child(div().flex_1().min_w(0).flex().flex_col().gap(1)
          .child(div().flex().items_center().gap(4).min_w(0)
            .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).truncate().child(a.name))
            .when(isCustom, (e) => e.child(div().px(3).rounded(2).bg(P.gold).font_family(ui).text_size(uiSz(9)).text_color(P.line).child("★"))))
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#d4e8fc").truncate().child(overrides[a.key]?.kind === "random" ? "RANDOM" : upper(p.displaySpecies))));
    };

    const allMain = allAgents.filter((a) => a.group === "main");
    const allOther = allAgents.filter((a) => a.group !== "main");
    const mainRows = checking() ? allMain.slice(0, 4) : allMain;
    const otherRows = checking() ? allOther.slice(0, 2) : allOther;

    const preview = selRandom
      ? txt("?", { size: 34, color: P.paper, shadow: P.line })
      : selPartner.customFile
      ? customSprite(selPartner.customFile, 64, false, "hm-sp-preview")
      : front(X, selPartner.species, 64);

    const lineText = selRandom
      ? "Each session gets its own random Pokémon"
      : selPartner.customFile
      ? `Custom image (${selPartner.customFile})`
      : selPartner.line && selPartner.line.length > 1
        ? selPartner.line.map((x, idx) => (typeof x === "number" ? `→(Lv${x})` : upper(monLabel(x)))).join(" ")
        : `${upper(selPartner.displaySpecies)} (fixed sprite)`;

    const tabBtn = (id, label) => {
      const active = this.tab === id;
      return div().id(`hm-sp-tab-${id}`).flex_none().px(8).py(3).rounded(4).cursor_pointer()
        .bg(active ? P.pick : P.seaLo).border(2).border_color(active ? P.gold : P.line)
        .hover((s) => s.bg(active ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.tab = id; this.page = 0; cx.notify(); })
        .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(label));
    };

    const monCard = ({ sp, num, gen, label }) => {
      const textLabel = label ?? monLabel(sp);
      const bound = !selRandom && !selPartner.customFile && (selOverride?.kind === "mon" ? selOverride.species === sp : selPartner.species === sp);
      return div().id(`hm-sp-mon-${sp}`).w(86).h(84).flex_none().flex().flex_col().items_center().justify_between().p(4).rounded(5).cursor_pointer()
        .bg(bound ? P.pick : "#2f6dad")
        .border(2).border_color(bound ? P.gold : "#5c9ee0")
        .hover((s) => s.bg(bound ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.bindMon(selObj.key, sp); cx.notify(); })
        .child(div().w_full().flex().items_center().justify_between()
          .child(div().font_family(ui).text_size(uiSz(9)).text_color("#d4e8fc").child(`#${String(num).padStart(3, "0")}`))
          .child(div().font_family(ui).text_size(uiSz(8.5)).text_color(bound ? P.gold : "#a8c0d8").child(`G${gen}`)))
        .child(icon(X, sp, bound, `hm-sp-mi-${sp}`, 1))
        .child(div().w_full().flex().justify_center().truncate()
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.paper).truncate().child(clip(textLabel, 11))));
    };

    const customCard = (item) => {
      const bound = selPartner.customFile === item.file;
      return div().id(`hm-sp-cf-${item.fileName}`).relative().w(96).h(94).flex_none().flex().flex_col().items_center().justify_between().p(6).rounded(5).cursor_pointer()
        .bg(bound ? P.pick : "#2f6dad")
        .border(2).border_color(bound ? P.gold : "#5c9ee0")
        .hover((s) => s.bg(bound ? P.pick : P.seaHi).border_color(P.gold))
        .on_click((_e, cx) => { this.bindCustom(selObj.key, item.file, item.name); cx.notify(); })
        .child(div().id(`hm-sp-del-${item.fileName}`).absolute().right(3).top(3).px(4).py(0).rounded(3).bg(P.seaLo).cursor_pointer()
          .hover((s) => s.bg(P.blocked))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); this.deleteCustomFile(item, cx); })
          .tooltip("Delete uploaded sprite")
          .child(div().font_family(ui).text_size(uiSz(10)).text_color(P.paper).child("×")))
        .child(div().mt(6).child(image(item.file).w(44).h(44).flex_none()))
        .child(div().w_full().flex().justify_center().truncate()
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.paper).truncate().child(clip(item.name, 12))));
    };

    const mons = this.tab === "custom" ? [] : this.filteredMons();
    const pageSize = checking() ? 4 : PAGE_SIZE;
    const totalPages = Math.max(1, Math.ceil(mons.length / pageSize));
    if (this.page >= totalPages) this.page = totalPages - 1;
    const pageMons = mons.slice(this.page * pageSize, (this.page + 1) * pageSize);
    const customList = this.tab === "custom"
      ? this.customFiles.filter((c) => !this.query.trim() || c.name.toLowerCase().includes(this.query.trim().toLowerCase()))
      : [];

    return div().id("hm-sprites").size_full().flex().flex_col().bg(P.sea).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); closeOverlay(props()?.overlay); }
      })
      .child(div().flex_none().flex().items_center().justify_between().px(12).py(7).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(10)
          .child(txt(`${X.title} AGENT SPRITES`, { size: 16, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").child("Gen 1–3 Emerald sprites & custom uploads")))
        .child(div().flex().items_center().gap(6)
          .when(overrideCount > 0, (e) => e.child(btn("hm-sp-reset-all", `Reset all (${overrideCount})`, (_e, cx) => { this.resetAll(); cx.notify(); })))
          .child(btn("hm-sp-close", "Close", () => closeOverlay(props()?.overlay)))))
      .child(div().flex_1().min_h(0).flex()
        // Left column: agent list
        .child(div().w(232).flex_none().h_full().flex().flex_col().gap(4).p(8).bg(P.seaLo).border_r(2).border_color(P.line)
          .child(div().id("hm-sp-agents").flex_1().min_h(0).flex().flex_col().gap(4).overflow_y_scroll().track_scroll(this.agentScroll)
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.gold).px(2).child("MAIN AGENTS (STARTERS)"))
            .children(mainRows.map(agentRow))
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color("#a8c0d8").px(2).pt(6).child("OTHER AGENTS"))
            .children(otherRows.map(agentRow))))
        // Right column: sprite picker
        .child(div().flex_1().min_w(0).h_full().flex().flex_col().bg(P.sea)
          // Selected agent banner
          .child(div().flex_none().flex().items_center().gap(10).px(12).py(8).bg(P.seaLo).border_b(2).border_color(P.line)
            .child(div().w(68).h(68).flex_none().flex().items_center().justify_center().bg("#2f6dad").border(2).border_color("#5c9ee0").rounded(6).child(preview))
            .child(div().flex_1().min_w(0).flex().flex_col().gap(3)
              .child(div().flex().items_center().gap(8)
                .child(txt(selObj.name, { size: 17, color: P.paper, shadow: P.line }))
                .when(!!selOverride, (e) => e.child(div().px(5).py(1).rounded(3).bg(P.gold).font_family(ui).text_size(uiSz(10)).text_color(P.line).child("Custom"))))
              .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc").truncate().child(lineText))
              .when(!!this.error, (e) => e.child(div().font_family(ui).text_size(uiSz(11)).text_color(P.blocked).child(this.error))))
            .child(div().flex_none().flex().items_center().gap(6)
              .when(canEvolve, (e) => e.child(btn("hm-sp-evolve", selOverride.evolve ? "Evolve: On" : "Evolve: Off", (_e, cx) => { this.toggleEvolve(selObj.key); cx.notify(); }, { active: selOverride.evolve, tip: "Toggle level-based evolutions for this Pokémon" })))
              .child(btn("hm-sp-random", "Random", (_e, cx) => { this.bindRandom(selObj.key); cx.notify(); }, { active: selRandom, tip: "Give each session of this agent its own random Pokémon" }))
              .when(!!selOverride, (e) => e.child(btn("hm-sp-reset", "Reset", (_e, cx) => { this.resetAgent(selObj.key); cx.notify(); }, { tip: "Restore default starter/Pokémon" })))
              .child(btn("hm-sp-upload", this.busy ? "Uploading…" : "+ Upload sprite…", (_e, cx) => this.uploadSprite(cx), { active: true, tip: "Pick an image file (saved under ~/.config/herdr-app/herdrmon/sprites/)" }))))
          // Filter bar & tabs
          .child(div().flex_none().flex().items_center().gap(6).px(12).py(8).border_b(2).border_color(P.seaLo)
            .child(div().flex_1().min_w(0).px(8).py(2).bg(P.paper).border(2).border_color(P.line).rounded(4)
              .child(Input.new(this.input).h(22).text_size(uiSz(12)).text_color(P.ink)))
            .child(tabBtn("all", `All (${(X.pokedex ?? []).length})`))
            .child(tabBtn("1", "Gen 1"))
            .child(tabBtn("2", "Gen 2"))
            .child(tabBtn("3", "Gen 3"))
            .child(tabBtn("custom", `Custom (${this.customFiles.length})`)))
          // Grid
          .child(div().id("hm-sp-grid").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.gridScroll).p(10)
            .when(this.tab !== "custom", (e) => e.child(pageMons.length
              ? div().flex().flex_col().gap(8)
                  .child(div().flex().flex_wrap().gap(6).children(pageMons.map(monCard)))
                  .when(totalPages > 1, (el) => el.child(div().flex().items_center().justify_between().pt(4)
                    .child(div().font_family(ui).text_size(uiSz(11)).text_color("#d4e8fc")
                      .child(`Showing ${this.page * PAGE_SIZE + 1}–${Math.min(mons.length, (this.page + 1) * PAGE_SIZE)} of ${mons.length}`))
                    .child(div().flex().items_center().gap(6)
                      .child(btn("hm-sp-prev", "◂ Prev", (_e, cx) => { this.page = Math.max(0, this.page - 1); cx.notify(); }))
                      .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child(`Box ${this.page + 1} / ${totalPages}`))
                      .child(btn("hm-sp-next", "Next ▸", (_e, cx) => { this.page = Math.min(totalPages - 1, this.page + 1); cx.notify(); })))))
              : div().p(16).font_family(ui).text_size(uiSz(12)).text_color("#d4e8fc").child("No Pokémon match that filter.")))
            .when(this.tab === "custom", (e) => e.child(div().flex().flex_col().gap(8)
              .child(div().font_family(ui).text_size(uiSz(11.5)).text_color("#d4e8fc")
                .child(`Custom sprites are copied to ~/.config/herdr-app/${SPRITES_REL_DIR}/ so updates keep them.`))
              .child(customList.length
                ? div().flex().flex_wrap().gap(8).children(customList.map(customCard))
                : div().p(16).bg(P.seaLo).rounded(6).border(2).border_color(P.line)
                    .child(div().font_family(ui).text_size(uiSz(12)).text_color(P.paper).child("No custom sprites uploaded yet. Click “+ Upload sprite…” above to add one."))))))));
  }
}
