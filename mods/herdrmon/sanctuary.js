// Pokémon Sanctuary / Daycare view: all live agents across every space in one Emerald meadow,
// sorted with blocked agents first, plus a toggleable pinned "Pokemons" space.

import { div, image } from "gpui-kit";
import { checking, closeOverlay, home, props, run, setShared, settings, shared, spaces, terminals, window } from "herdr";
import { D, P, STATE, animOn, clip, effect, flick, icon, partnerIcon, pick, renderAttack, shinySparkle, shouldHop, txt, uiFont, uiSz, upper } from "./kit.js";
import { pickAttack } from "./attacks.js";
import { cast, demoSpaces } from "./model.js";
import { SANCTUARY_SPACE, sanctuarySpace } from "./spaces.js";

const CELL = { w: 156, h: 146 };
const STAGE = { w: 118, h: 72 };
const PAD = 16;
const HEADER = 38;
const SCROLLBAR = 10;
const ARRIVE_MS = 750;
const DEPART_MS = 700;
const FLIGHT_MS = 850;
const FADE_MS = 280;
const BUBBLE_MS = 2600;
const DOOR_X = -CELL.w;
const BUSY_KEY = "herdrmon.sanctuaryBusy";
const BACK_KEY = "herdrmon.sanctuaryBack";
const SAY_LABELS = ["agent-arcade.say", "herdrmon.say"];
const FRONT = { blocked: 0, working: 1, done: 2, idle: 3 };
const RANK = { blocked: 4, error: 4, done: 3, working: 2, idle: 1 };

const at = (el, left, top) => el.absolute().left(left).top(top);
const stop = (_e, cx) => cx.stop_propagation();

const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : RANK[s] ? s : "idle";
};

function sayValue(t) {
  for (const k of SAY_LABELS) {
    if (t.labels?.[k]) return t.labels[k];
  }
  return null;
}

export function toggleSanctuarySpace(X, cx) {
  if (checking()) return;
  const now = Date.now();
  if ((shared(BUSY_KEY) ?? 0) > now) return;
  setShared(BUSY_KEY, now + 450);

  const all = spaces();
  const mine = sanctuarySpace(all);
  if (mine) {
    const pinned = Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : [];
    if (!pinned.includes(mine.id)) setShared("herdrmon.pinned", [mine.id, ...pinned]);
    if (all.find((s) => !s.machine)?.id !== mine.id) run("space.move", { id: mine.id, index: 1 });
  }
  if (mine?.active) {
    const back = shared(BACK_KEY);
    if (all.some((s) => s.id === back)) run("space.select", { id: back });
    return;
  }

  const shown = all.find((s) => s.active);
  if (shown) setShared(BACK_KEY, shown.id);
  if (mine) {
    run("space.select", { id: mine.id });
    return;
  }

  // Create the dedicated "Pokemons" space at home() so git worktrees never claim it,
  // open a Sanctuary mod tab, and close the initial shell tab.
  setShared(BUSY_KEY, now + 5000);
  run("space.new", { name: SANCTUARY_SPACE, tab: SANCTUARY_SPACE, folder: home(), machine: "" });
  const settle = (tries, c) => {
    const made = sanctuarySpace(spaces());
    if (!made) {
      if (tries > 0) c.timer.after(100, (c2) => settle(tries - 1, c2));
      else setShared(BUSY_KEY, null);
      return;
    }
    const pinned = Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : [];
    if (!pinned.includes(made.id)) setShared("herdrmon.pinned", [made.id, ...pinned]);
    if (spaces().find((s) => !s.machine)?.id !== made.id) run("space.move", { id: made.id, index: 1 });
    const shells = made.tabs.map((tab) => tab.id);
    run("tab.new", { space: made.id, mod: "herdrmon", props: { role: "sanctuary", edition: X.key }, name: SANCTUARY_SPACE });
    for (const id of shells) run("tab.close", { id, confirmed: true });
    setShared(BUSY_KEY, null);
  };
  cx.timer.after(100, (c) => settle(30, c));
}

export default class Sanctuary {
  init(pr, X) {
    this.X = X;
    this.demo = !!pr.demo;
    this.size = { width: 760, height: 480 };
    this.seen = null; // null on first render so initial Pokémon don't fly in
    this.entering = new Set();
    this.arriving = new Map(); // address -> untilMs
    this.leaving = new Map();  // address -> { p, index, out }
    this.crews = null;
    this.said = null;
    this.flights = new Map();  // id -> { from, to, kind, phase, at }
    this.bubbles = new Map();  // address -> { at, text, until }
    this.flightSeq = 0;
    this.stepping = 0;
    this.wake = null;
  }

  ownSpace() {
    return sanctuarySpace(spaces());
  }

  toggleSpace(cx) {
    if (this.demo || checking()) return;
    toggleSanctuarySpace(this.X, cx);
  }

  sendFlight(from, to, kind) {
    this.flights.set(this.flightSeq++, { from, to, kind, phase: "start", at: 0 });
  }

  schedule(cx) {
    if (this.demo || checking()) return;
    const now = Date.now();
    const flights = [...this.flights.values()];
    const pending = this.entering.size
      || [...this.leaving.values()].some((l) => !l.out)
      || flights.some((f) => f.phase === "start");

    if (pending && !(this.stepping > now - 1000)) {
      this.stepping = now;
      cx.timer.after(40, (c) => {
        this.stepping = 0;
        const t = Date.now();
        for (const a of this.entering) this.arriving.set(a, t + ARRIVE_MS);
        this.entering.clear();
        for (const l of this.leaving.values()) if (!l.out) l.out = t;
        for (const f of this.flights.values()) if (f.phase === "start") Object.assign(f, { phase: "fly", at: t + FLIGHT_MS });
        c.notify();
      });
    }

    const next = Math.min(
      ...[...this.arriving.values()],
      ...[...this.leaving.values()].map((l) => (l.out ?? Infinity) + DEPART_MS),
      ...flights.filter((f) => f.phase !== "start").map((f) => f.at),
      ...[...this.bubbles.values()].map((b) => b.until),
    );
    if (Number.isFinite(next) && (next !== this.wake || now > next + 1000)) {
      this.wake = next;
      cx.timer.after(Math.max(16, next - Date.now() + 20), (c) => {
        this.wake = null;
        const t = Date.now();
        for (const [a, until] of this.arriving) if (until <= t) this.arriving.delete(a);
        for (const [a, l] of this.leaving) if (l.out && l.out + DEPART_MS <= t) this.leaving.delete(a);
        for (const [id, f] of this.flights) {
          if (f.phase === "fly" && f.at <= t) Object.assign(f, { phase: "land", at: t + FADE_MS });
          else if (f.phase === "land" && f.at <= t) this.flights.delete(id);
        }
        for (const [a, b] of this.bubbles) if (b.until <= t) this.bubbles.delete(a);
        c.notify();
      });
    }
  }

  render(cx) {
    const X = this.X;
    const isCheck = checking();
    if (isCheck) {
      return div().id("hm-sanctuary").size_full().flex().flex_col().bg("#4f9f58").border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).border_b(2).border_color(P.line)
          .child(txt("POKéMON SANCTUARY", { size: 15, color: P.paper, shadow: P.line })))
        .child(div().id("hm-check-sanctuary-agent").m(12).w(118).h(72).relative().bg("#75bd68").border(2).border_color(P.gold)
          .child(div().absolute().left(10).top(10)
            .child(txt("TREECKO · IDLE", { size: 12, color: P.paper, shadow: P.line }))));
    }
    const anim = animOn() && !isCheck && (this.demo || window()?.visible !== false);
    const allSpaces = this.demo ? demoSpaces(X).all : spaces();
    const spaceById = Object.fromEntries(allSpaces.map((s) => [s.id, s]));
    const savedTowns = this.demo ? {} : (shared("herdrmon.towns") ?? {});

    const allCast = cast(X, { demo: this.demo }).filter((p) => p.kind === "agent");
    const listed = new Map(allCast.map((p) => [p.address, p.status]));
    const allTerms = this.demo || isCheck ? [] : terminals();
    const liveTerms = allTerms.filter((t) => t.state === "live");
    const nested = new Set();
    const kidsByParent = new Map();
    for (const t of liveTerms) {
      if (!t.parent) continue;
      if (listed.has(t.parent)) {
        if (listed.has(t.address)) nested.add(t.address);
        const arr = kidsByParent.get(t.parent);
        if (arr) arr.push(t);
        else kidsByParent.set(t.parent, [t]);
      }
    }
    const castByAddr = new Map(allCast.map((p) => [p.address, p]));

    const peopleAll = allCast
      .filter((p) => !nested.has(p.address))
      .map((p, i) => ({ p, i }))
      .sort((a, b) => (FRONT[a.p.status] ?? 3) - (FRONT[b.p.status] ?? 3) || a.i - b.i)
      .map(({ p }) => p);
    const people = isCheck ? peopleAll.slice(0, 2) : peopleAll;

    if (this.seen && !this.demo && !isCheck) {
      for (const p of people) {
        if (!this.seen.has(p.address)) this.entering.add(p.address);
        this.leaving.delete(p.address);
      }
      const here = new Set(people.map((p) => p.address));
      for (const [addr, last] of this.seen) {
        if (!here.has(addr) && !this.leaving.has(addr)) this.leaving.set(addr, { ...last, out: null });
      }
    }
    this.seen = new Map(people.map((p, index) => [p.address, { p, index }]));

    const zoom = Number(settings()?.zoom) || 1;
    const roomW = Math.max(240, this.size.width / zoom - SCROLLBAR);
    const roomH = Math.max(180, this.size.height / zoom - HEADER);
    const cols = Math.max(1, Math.floor((roomW - PAD * 2) / CELL.w));
    const spots = Math.max(people.length, ...[...this.leaving.values()].map((l) => l.index + 1), 1);
    const rows = Math.ceil(spots / cols);
    const x0 = Math.max(PAD, Math.round((roomW - Math.min(cols, spots) * CELL.w) / 2));
    const y0 = Math.max(14, Math.round((roomH - rows * CELL.h) / 2));
    const spot = (i) => ({ left: x0 + (i % cols) * CELL.w, top: y0 + Math.floor(i / cols) * CELL.h });

    // Sub-agents (both headless and pane-hosted) stand beside their parent Pokémon.
    const crews = new Map(people.map((p) => {
      if (this.demo) return [p.address, p.subs];
      const rawKids = kidsByParent.get(p.address);
      if (!rawKids) return [p.address, []];
      const combined = [];
      for (const k of rawKids) {
        const subCast = nested.has(k.address) ? castByAddr.get(k.address) : null;
        if (subCast) {
          combined.push({
            address: subCast.address,
            status: subCast.status,
            species: subCast.species,
            shiny: !!subCast.shiny,
            name: subCast.tabName || subCast.name,
          });
        } else {
          combined.push({
            address: k.address,
            status: kidStatus(k, listed),
            species: pick(X.party, k.address),
            shiny: false,
            name: k.name || k.program?.name || k.address,
          });
        }
      }
      return [p.address, combined];
    }));

    const whereIs = (addr) => {
      if (crews.has(addr)) return [addr];
      for (const [parent, crew] of crews) {
        const i = crew.findIndex((k) => k.address === addr);
        if (i >= 0) return [parent, i];
      }
      return null;
    };

    if (this.crews && !this.demo && !isCheck) {
      for (const [parent, crew] of crews) {
        const before = this.crews.get(parent);
        if (!before) continue;
        crew.forEach((k, i) => { if (!before.includes(k.address)) this.sendFlight([parent], [parent, i], "task"); });
        before.forEach((kAddr, i) => { if (!crew.some((k) => k.address === kAddr)) this.sendFlight([parent, i], [parent], "report"); });
      }
    }
    this.crews = new Map([...crews].map(([parent, crew]) => [parent, crew.map((k) => k.address)]));

    if (!this.demo && !isCheck) {
      const said = new Map(liveTerms.map((t) => [t.address, sayValue(t)]).filter(([, v]) => Boolean(v)));
      if (this.said) {
        for (const [from, val] of said) {
          if (this.said.get(from) === val) continue;
          const [to, , ...words] = val.split(":");
          const a = whereIs(from), b = whereIs(to);
          if (a && b) this.sendFlight(a, b, "message");
          if (a && words.length) this.bubbles.set(from, { at: a, text: words.join(":"), until: Date.now() + BUBBLE_MS });
        }
      }
      this.said = said;
    }

    const standing = new Map([
      ...people.map((p, i) => [p.address, spot(i)]),
      ...[...this.leaving.values()].map((l) => [l.p.address, spot(l.index)]),
    ]);

    const pointOf = ([addr, slot]) => {
      const s = standing.get(addr);
      if (!s) return null;
      const stageLeft = s.left + Math.round((CELL.w - STAGE.w) / 2);
      return slot === undefined
        ? { x: stageLeft + 26, y: s.top + 18 }
        : { x: stageLeft + STAGE.w - 18, y: s.top + 14 + Math.min(slot, 2) * 20 };
    };

    const wingull = X.art.walkers.wingull;
    const flightEl = (id, f) => {
      const pt = pointOf(f.phase === "start" ? f.from : f.to);
      if (!pt) return null;
      const badge = f.kind === "report"
        ? div().size(16).rounded(8).bg(P.working).border(1).border_color(P.line)
            .flex().items_center().justify_center()
            .child(div().font_family(uiFont()).text_size(uiSz(10)).text_color(P.line).child("✓"))
        : wingull
          ? div().w(14 * D).h(14 * D).overflow_hidden()
              .child(image(`${X.dir}/${wingull.file}`).w(wingull.fw * D).h(wingull.fh * D))
          : div().px(4).py(1).bg(P.paper).border(1).border_color(P.line).rounded(3)
              .child(div().font_family(uiFont()).text_size(uiSz(10)).text_color(P.ink).child("✉"));
      return at(div().id(`hm-sanc-fly-${id}`), pt.x, pt.y)
        .transition("left", { duration: FLIGHT_MS, easing: "ease-in-out" })
        .transition("top", { duration: FLIGHT_MS, easing: "ease-in-out" })
        .opacity(f.phase === "land" ? 0 : 1)
        .transition("opacity", { duration: FADE_MS })
        .child(badge);
    };

    const bubbleEl = (b) => {
      const pt = pointOf(b.at);
      if (!pt) return null;
      return at(
        div().max_w(CELL.w + 24).px(6).py(2).rounded(4).bg(P.paper).border(2).border_color(P.line)
          .child(div().font_family(uiFont()).text_size(uiSz(10.5)).text_color(P.ink).truncate().child(b.text)),
        Math.max(4, pt.x - 36),
        Math.max(4, pt.y - 24),
      );
    };

    const overlay = props()?.overlay;
    const ui = uiFont();
    const sz12 = uiSz(12);
    const sz11 = uiSz(11);
    const sz105 = uiSz(10.5);
    const sz10 = uiSz(10);
    const sp = X.art.effects.sparkle;
    const glow = X.art.effects.pokeball_glow;
    const nowMin = Math.floor(Date.now() / 60000);
    const dense = people.length > 24;
    const focusAgent = (addr, cx) => {
      cx?.stop_propagation?.();
      if (this.demo) return;
      if (overlay) closeOverlay(overlay);
      run("agent.focus", { terminal: addr });
    };

    const renderCell = (p, i, leaving = null) => {
      const s = spot(i);
      const going = Boolean(leaving);
      const isEntering = this.entering.has(p.address);
      const isArriving = this.arriving.has(p.address);
      const left = isEntering || (going && leaving.out) ? DOOR_X : s.left;
      const status = going ? "idle" : p.status;
      const working = status === "working";
      const crew = going ? [] : (crews.get(p.address) ?? []);
      const spaceObj = spaceById[p.space];
      const spaceName = this.demo
        ? (p.address === "demo0" ? "herdrmon" : p.address === "demo1" ? "feat/auth" : "pokeball-cli")
        : (spaceObj?.name ?? "space");
      const townIdx = this.demo ? null : savedTowns[p.space];
      const townInfo = townIdx != null ? X.towns[townIdx] : null;
      const townShort = townInfo ? townInfo.name.replace(/\s+(CITY|TOWN)$/i, "") : "";
      const st = STATE[status] ?? STATE.idle;
      const monLeft = working ? 2 : Math.round((STAGE.w - 32 * D) / 2) - (crew.length ? 10 : 0);
      const monTop = 8;
      const hop = shouldHop(p, anim && (!dense || working || status === "blocked"));

      const stage = div().relative().w(STAGE.w).h(STAGE.h)
        .child(at(div().w(34).h(8).rounded(4).bg("#396d31").opacity(0.65), monLeft + 15, 56))
        .child(at(
          partnerIcon(X, p, hop, `hm-sanc-p-${p.address}`, D, working ? "right" : "left"),
          monLeft,
          monTop,
        ));

      if (p.shiny) {
        const ssp = shinySparkle(X, `hm-sanc-sp-${p.address}`, anim);
        if (ssp) stage.child(at(ssp, monLeft - 2, monTop));
      }

      if (working) {
        const wild = pick(X.wild, `${p.address}:${nowMin}`);
        const move = pickAttack(p.species, p.customFile, p.address);
        const wx = STAGE.w - 38;
        const wy = 24;
        stage.child(at(effect(X, "tall_grass", `hm-sanc-tg-${p.address}`, 600, anim, 1.3), wx + 8, wy + 16));
        stage.child(at(icon(X, wild, anim ? "fast" : false, `hm-sanc-w-${p.address}`, 1.35, false, "left"), wx, wy));
        if (move) {
          stage.child(at(
            div().w(58).h(46).overflow_hidden().children(renderAttack(move, anim, `hm-sanc-atk-${p.address}`, { scale: 1.05, outline: P.line, minSize: 5, minOpacity: 0.4 })),
            34,
            14,
          ));
        }
      } else if (status === "blocked") {
        const ex = div().id(`hm-sanc-ex-${p.address}`).relative().child(effect(X, "exclamation", `hm-sanc-exi-${p.address}`, 500, anim, 1.5));
        stage.child(at(anim ? ex.loop("top", { from: 0, to: -5, period: 500 }) : ex, monLeft + 18, 0));
      } else if (status === "done") {
        const ht = div().id(`hm-sanc-ht-${p.address}`).relative().child(effect(X, "heart", `hm-sanc-hti-${p.address}`, 500, anim, 1.5));
        stage.child(at(anim ? ht.loop("top", { from: 0, to: -4, period: 700 }) : ht, monLeft + 18, 0));
        if (sp) stage.child(at(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `hm-sanc-dn-${p.address}`, 1.5), monLeft + 40, 10));
      } else if (!going) {
        const zzz = div().id(`hm-sanc-z-${p.address}`).font_family(ui).text_size(sz11).text_color("#e6f6e0").child("zZz");
        stage.child(at(anim && !dense ? zzz.loop("top", { from: 0, to: -4, period: 1400 }) : zzz, monLeft + 44, 6));
      }

      if ((isEntering || isArriving) && glow) {
        stage.child(at(effect(X, "pokeball_glow", `hm-sanc-gl-${p.address}`, 360, anim, 2), monLeft + 24, 24));
      }

      if (crew.length > 0 && !working) {
        stage.child(at(
          div().flex().flex_col().gap(2)
            .children(crew.slice(0, 3).map((k, idx) => div().id(`hm-sanc-kid-${k.address}-${idx}`)
              .w(24).h(22).cursor_pointer().tooltip(k.name || k.address)
              .on_mouse_down("left", stop)
              .on_click((_e, c) => focusAgent(k.address, c))
              .child(icon(X, k.species, anim && k.status === "working" ? "fast" : false, `hm-sanc-ki-${k.address}-${idx}`, 0.75, !!k.shiny, "left"))))
            .when(crew.length > 3, (e) => e.child(div().font_family(ui).text_size(uiSz(9.5)).text_color(P.gold).child(`+${crew.length - 3}`))),
          STAGE.w - 28,
          6,
        ));
      }

      const cardBg = status === "blocked" ? "#466e40" : p.focused ? "#4d8646" : "#44783e";
      const cardBorder = status === "blocked" ? P.blocked : p.focused ? P.gold : "#2d5529";
      const label = clip(p.tabName || p.name, 17);
      const subText = going ? "leaving…" : `${upper(p.displaySpecies ?? p.species)} Lv ${p.level}`;
      const locText = townShort ? `${townShort} · ${spaceName}` : spaceName;

      const card = div().id(`hm-sanc-${p.address}`).absolute().left(left).top(s.top).w(CELL.w).h(CELL.h - 6)
        .flex().flex_col().items_center().px(6).py(5).rounded(7)
        .bg(cardBg).border(2).border_color(cardBorder)
        .when(isEntering || isArriving || going, (e) => e
          .transition("left", { duration: ARRIVE_MS, easing: "ease-in-out" })
          .transition("top", { duration: ARRIVE_MS, easing: "ease-in-out" }))
        .when(going, (e) => e.opacity(leaving.out ? 0 : 1).transition("opacity", { duration: DEPART_MS }))
        .when(!going, (e) => e.cursor_pointer().hover((h) => h.border_color(P.gold).bg("#508e48"))
          .on_mouse_down("left", stop)
          .on_click((_e, c) => focusAgent(p.address, c)))
        .tooltip(`${p.tabName || p.name} · ${subText} (${st.word})\n${locText}`)
        .child(stage)
        .child(div().w_full().flex().items_center().justify_center().gap(4).mt(2)
          .child(div().w(6).h(6).rounded(3).flex_none().bg(st.color))
          .child(div().font_family(ui).text_size(sz12).text_color(P.paper).truncate().child(label)))
        .child(div().w_full().flex().items_center().justify_center().gap(3)
          .when(!!p.shiny, (e) => e.child(div().font_family(ui).text_size(sz10).text_color(P.gold).child("★")))
          .child(div().font_family(ui).text_size(sz105).text_color("#d8f0d0").truncate().child(subText)))
        .child(div().w_full().flex().justify_center()
          .child(div().font_family(ui).text_size(sz10).text_color(status === "blocked" ? "#ffd0c4" : "#b8dcb0").truncate().child(clip(locText, 22))));

      return card;
    };

    const counts = { blocked: 0, working: 0, done: 0, idle: 0 };
    for (const p of people) counts[p.status] = (counts[p.status] ?? 0) + 1;
    const summaryChips = [
      counts.blocked > 0 && { key: "blocked", label: `${counts.blocked} needs you!`, bg: P.blocked, fg: P.paper },
      counts.working > 0 && { key: "working", label: `${counts.working} working`, bg: P.working, fg: P.line },
      counts.done > 0 && { key: "done", label: `${counts.done} done`, bg: P.done, fg: P.line },
      counts.idle > 0 && { key: "idle", label: `${counts.idle} idle`, bg: P.seaLo, fg: P.paper },
    ].filter(Boolean);

    const own = this.demo ? null : this.ownSpace();
    const spaceBtnLabel = own?.active ? "↩ Back" : "⧉ Space";

    // Subtle checkered meadow tiles across the field (skipped during herdr-app check)
    const fieldH = Math.max(roomH, y0 + rows * CELL.h + 12);
    const patches = [];
    if (!isCheck) {
      const tile = 96;
      const patchCols = Math.max(1, Math.ceil(roomW / tile));
      const patchRows = Math.max(1, Math.ceil(fieldH / tile));
      for (let r = 0; r < patchRows && patches.length < 48; r++) {
        for (let c = 0; c < patchCols && patches.length < 48; c++) {
          if ((r + c) % 2 === 1) patches.push(div().absolute().left(c * tile).top(r * tile).w(tile).h(tile).bg("#539848").opacity(0.45));
        }
      }
    }

    const meadow = div().relative().w_full().h(fieldH).overflow_hidden().bg("#5ea852")
      .children(patches)
      .children(people.map((p, i) => renderCell(p, i)))
      .children([...this.leaving.values()].map((l) => renderCell(l.p, l.index, l)))
      .children([...this.flights].map(([id, f]) => flightEl(id, f)).filter(Boolean))
      .children([...this.bubbles.values()].map(bubbleEl).filter(Boolean));

    this.schedule(cx);

    const hdrBtn = (id, label, onClick, tip) => div().id(id).flex_none().px(8).py(2).rounded(4)
      .bg(P.seaLo).border(2).border_color(P.line).cursor_pointer()
      .hover((h) => h.bg(P.sea).border_color(P.gold))
      .on_mouse_down("left", stop)
      .on_click(onClick)
      .when(!!tip, (e) => e.tooltip(tip))
      .child(div().font_family(ui).text_size(sz12).text_color(P.paper).child(label));

    return div().id("hm-sanctuary").size_full().flex().flex_col().bg(P.versionLo).border(2).border_color(P.line)
      .on_size_change((s, c) => {
        if (Math.abs(s.width - this.size.width) >= 1 || Math.abs(s.height - this.size.height) >= 1) {
          this.size = s;
          c.notify();
        }
      })
      .child(div().flex_none().h(HEADER).px(12).flex().items_center().justify_between().gap(10).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(10).min_w(0)
          .child(txt("POKéMON SANCTUARY", { size: 16, color: P.paper, shadow: P.line }))
          .child(div().flex().items_center().gap(5)
            .children(summaryChips.map((ch) => div().px(6).py(1).rounded(3).bg(ch.bg).border(1).border_color(P.line)
              .child(div().font_family(ui).text_size(sz11).text_color(ch.fg).child(ch.label))))))
        .child(div().flex().items_center().gap(6).flex_none()
          .when(!this.demo, (e) => e.child(hdrBtn("hm-sanc-space", spaceBtnLabel, (_e, c) => this.toggleSpace(c),
            own?.active ? "Return to previous space" : "Open & pin dedicated Pokemons space")))
          .when(Boolean(overlay), (e) => e.child(hdrBtn("hm-sanc-close", "✕", () => closeOverlay(overlay), "Close")))))
      .child(people.length || this.leaving.size
        ? div().id("hm-sanc-scroll").flex_1().min_h(0).overflow_y_scroll().child(meadow)
        : div().flex_1().flex().flex_col().items_center().justify_center().gap(6).px(24).bg("#5ea852")
            .child(txt("NO POKéMON IN THE SANCTUARY YET", { size: 15, color: P.paper, shadow: P.line }))
            .child(div().font_family(ui).text_size(uiSz(12.5)).text_color("#e6f6e0")
              .child("Start an agent in any space and its partner Pokémon will join the meadow.")));
  }
}
