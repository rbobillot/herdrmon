// Route 117 Pokémon Sanctuary: the full regional herd on baked map art, with filtering,
// grouping, keyboard navigation, trainer travel, battles, weather, speech, and quick actions.

import { div, image } from "gpui-kit";
import {
  checking, closeOverlay, focused, hc, home, openOverlay, panes, props, run, setShared,
  settings, shared, spaces, terminals, window,
} from "herdr";
import {
  D, P, STATE, animOn, clip, effect, front, icon, koStars, partnerIcon, renderAttack,
  setPaneMode, shinySparkle, txt, uiFont, uiSz, upper, walker, walkerSize,
} from "./kit.js";
import { colorway } from "./appearance.js";
import { pickAttack } from "./attacks.js";
import { bfsPath, faceToward, placePastures } from "./field.js";
import { cast, demoSpaces, weather } from "./model.js";
import {
  SANCTUARY_FILTERS, SANCTUARY_GROUPS, filterSanctuary, groupSanctuary,
  normalizeSanctuaryFilter, normalizeSanctuaryGroup, spatialNeighbor,
} from "./sanctuary-model.js";
import { extractLastAgentMessage } from "./speech.js";
import { SANCTUARY_SPACE, sanctuarySpace } from "./spaces.js";
import { pick } from "./shiny.js";

const T = 16 * D;
const HEADER = 42;
const BUSY_KEY = "herdrmon.sanctuaryBusy";
const BACK_KEY = "herdrmon.sanctuaryBack";
const FILTER_KEY = "herdrmon.sanctuaryFilter";
const GROUP_KEY = "herdrmon.sanctuaryGroup";
const stop = (_event, cx) => cx.stop_propagation();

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
    if (all.find((space) => !space.machine)?.id !== mine.id) run("space.move", { id: mine.id, index: 1 });
  }
  if (mine?.active) {
    const back = shared(BACK_KEY);
    if (all.some((space) => space.id === back)) run("space.select", { id: back });
    return;
  }
  const shown = all.find((space) => space.active);
  if (shown) setShared(BACK_KEY, shown.id);
  if (mine) {
    run("space.select", { id: mine.id });
    return;
  }
  setShared(BUSY_KEY, now + 5000);
  run("space.new", { name: SANCTUARY_SPACE, tab: SANCTUARY_SPACE, folder: home(), machine: "" });
  const settle = (tries, c) => {
    const made = sanctuarySpace(spaces());
    if (!made) {
      if (tries > 0) c.timer.after(100, (next) => settle(tries - 1, next));
      else setShared(BUSY_KEY, null);
      return;
    }
    const pinned = Array.isArray(shared("herdrmon.pinned")) ? shared("herdrmon.pinned") : [];
    if (!pinned.includes(made.id)) setShared("herdrmon.pinned", [made.id, ...pinned]);
    if (spaces().find((space) => !space.machine)?.id !== made.id) run("space.move", { id: made.id, index: 1 });
    const shells = made.tabs.map((tab) => tab.id);
    run("tab.new", { space: made.id, mod: "herdrmon", props: { role: "sanctuary", edition: X.key }, name: SANCTUARY_SPACE });
    for (const id of shells) run("tab.close", { id, confirmed: true });
    setShared(BUSY_KEY, null);
  };
  cx.timer.after(100, (c) => settle(30, c));
}

function overlapArea(a, b) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return x * y;
}

export default class Sanctuary {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.overlay = pr.overlay ?? null;
    this.focus = cx.focus_handle();
    this.size = { width: 900, height: 580 };
    this.selected = null;
    this.page = 0;
    this.speech = {};
    this.speechTargets = [];
    this.speechPolling = false;
    this.dismissed = new Set();
    this.seen = null;
    this.arriving = new Map();
    this.leaving = new Map();
    this.said = null;
    this.flights = [];
    this.wasBusy = false;
    this.ray = null;
    this.trainer = null;
    this.trainerAnimating = false;
    this.lastVisible = [];
    this.lastPages = [];
    this.lastSpots = {};
    if (checking() || this.demo) return;
    cx.timer.every(2500, (c) => {
      if (checking()) return;
      if (!this.surfaceVisible()) return;
      if (this.speechTargets.length) this.pollSpeech(c);
    });
    cx.timer.every(900, (c) => {
      if (!this.surfaceVisible()) return;
      if (this.arriving.size || this.leaving.size || this.flights.length) c.notify();
    });
  }

  surfaceVisible() {
    if (window()?.visible === false) return false;
    if (this.overlay || props()?.overlay) return true;
    const own = sanctuarySpace(spaces());
    if (!own?.active) return false;
    const activeTab = own.tabs?.find((tab) => tab.active);
    if (!activeTab) return false;
    return panes().some((pane) => pane.tab === activeTab.id && pane.mod === "herdrmon");
  }

  async pollSpeech(cx) {
    if (this.speechPolling || this.demo || checking() || !this.surfaceVisible()) return;
    const targets = [...this.speechTargets];
    if (!targets.length) return;
    this.speechPolling = true;
    try {
      let changed = false, index = 0;
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
        while (index < targets.length) {
          const { address, status } = targets[index++];
          try {
            const result = await hc(["read", address, "--lines", "160", "--json"]);
            if (result?.code !== 0 || !result?.stdout) continue;
            const text = extractLastAgentMessage(JSON.parse(result.stdout)?.text ?? "", { status, maxChars: 220 })
              || (status === "blocked" ? "Waiting for your command…" : "");
            if (this.speech[address]?.text !== text || this.speech[address]?.status !== status) changed = true;
            this.speech[address] = { text, status, at: Date.now() };
          } catch { /* terminal may have closed */ }
        }
      }));
      if (changed && this.surfaceVisible()) cx.notify();
    } finally {
      this.speechPolling = false;
    }
  }

  focusPerson(person, { reopen = false } = {}) {
    if (!person || this.demo) return;
    if (reopen) setPaneMode("split");
    run(person.kind === "shell" ? "pane.focus" : "agent.focus", person.kind === "shell" ? { pane: person.pane } : { terminal: person.address });
    const overlay = this.overlay ?? props()?.overlay;
    if (overlay && !reopen) closeOverlay(overlay);
  }

  openReply(person) {
    if (!person) return;
    const program = person.program?.name || person.shellBin || (person.kind === "agent" ? "Agent" : "Shell");
    const lastSaid = this.speech[person.address]?.text ?? "";
    openOverlay({
      mod: "herdrmon",
      props: {
        role: "reply", demo: this.demo, edition: this.X.key, address: person.address,
        kind: person.kind, status: person.status, shellBin: person.shellBin,
        title: person.tabName || person.name, species: person.displaySpecies ?? person.species,
        level: person.level, progName: program, lastSaid,
      },
      kind: "popup",
      width: 420,
      height: lastSaid ? 256 : 176,
    });
  }

  select(address, cx) {
    if (!address) return;
    this.selected = address;
    this.dismissed.delete(address);
    const page = this.lastPages.findIndex((item) => item.out[address]);
    if (page >= 0) this.page = page;
    cx?.notify?.();
  }

  cycleState(key, values, current, cx) {
    const index = Math.max(0, values.indexOf(current));
    setShared(key, values[(index + 1) % values.length]);
    this.page = 0;
    cx.notify();
  }

  handleKey(event, cx, filter, grouping) {
    const key = String(event.key ?? "").toLowerCase();
    const currentPage = this.lastPages[this.page];
    const pagePeople = this.lastVisible.filter((person) => currentPage?.out[person.address]);
    if (["left", "right", "up", "down"].includes(key)) {
      const next = spatialNeighbor(this.selected, key, pagePeople, currentPage?.out ?? {});
      if (next) this.select(next, cx);
    } else if (key === "home") {
      this.select(this.lastVisible[0]?.address, cx);
    } else if (key === "end") {
      this.select(this.lastVisible[this.lastVisible.length - 1]?.address, cx);
    } else if (key === "enter") {
      this.focusPerson(this.lastVisible.find((person) => person.address === this.selected));
    } else if (key === "r") {
      this.openReply(this.lastVisible.find((person) => person.address === this.selected));
    } else if (key === "o") {
      this.focusPerson(this.lastVisible.find((person) => person.address === this.selected), { reopen: true });
    } else if (key === "f") {
      this.cycleState(FILTER_KEY, SANCTUARY_FILTERS, filter, cx);
    } else if (key === "g") {
      this.cycleState(GROUP_KEY, SANCTUARY_GROUPS, grouping, cx);
    } else if (key === "escape" && (this.overlay || props()?.overlay)) {
      closeOverlay(this.overlay ?? props()?.overlay);
    } else {
      return;
    }
    cx.stop_propagation();
  }

  trainerLook() {
    const gender = shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
    const color = colorway(shared("herdrmon.trainerColor")).key;
    return { walk: `${gender}_${color}`, run: `${gender}_run_${color}` };
  }

  trainerPosition(pageKey, target, page, anim, now, cx) {
    if (!target) return null;
    const goal = target.trainerSpot ?? target;
    if (!this.trainer || this.trainer.pageKey !== pageKey || !anim) {
      this.trainer = { pageKey, x: goal.x, y: goal.y, tx: goal.x, ty: goal.y, face: "down", path: null, at: now, step: 120 };
      return { ...this.trainer, moving: false };
    }
    const current = this.currentTrainerPosition(now);
    if (this.trainer.tx !== goal.x || this.trainer.ty !== goal.y) {
      const path = bfsPath(page.walkSet, Math.round(current.x), Math.round(current.y), goal.x, goal.y, page.entityTiles)
        ?? bfsPath(page.walkSet, Math.round(current.x), Math.round(current.y), goal.x, goal.y);
      this.trainer = {
        pageKey, x: current.x, y: current.y, tx: goal.x, ty: goal.y,
        face: path?.length > 1 ? faceToward(...path[0], ...path[1]) : "down",
        path, at: now, step: path?.length > 16 ? Math.max(70, Math.round(1800 / (path.length - 1))) : 120,
      };
      this.ensureTrainerTicker(cx);
    }
    return this.currentTrainerPosition(now);
  }

  currentTrainerPosition(now) {
    const trainer = this.trainer;
    if (!trainer?.path || trainer.path.length < 2) return { ...trainer, moving: false };
    const elapsed = now - trainer.at;
    const total = (trainer.path.length - 1) * trainer.step;
    if (elapsed >= total) {
      trainer.x = trainer.tx;
      trainer.y = trainer.ty;
      trainer.path = null;
      return { ...trainer, moving: false };
    }
    const value = elapsed / trainer.step;
    const index = Math.min(trainer.path.length - 2, Math.floor(value));
    const fraction = value - index;
    const [x0, y0] = trainer.path[index], [x1, y1] = trainer.path[index + 1];
    trainer.x = x0 + (x1 - x0) * fraction;
    trainer.y = y0 + (y1 - y0) * fraction;
    trainer.face = faceToward(x0, y0, x1, y1);
    return { ...trainer, moving: true };
  }

  ensureTrainerTicker(cx) {
    if (this.trainerAnimating || this.demo || checking()) return;
    this.trainerAnimating = true;
    const tick = (c) => {
      if (!this.trainer?.path || !this.surfaceVisible() || !animOn()) {
        this.trainerAnimating = false;
        return;
      }
      c.notify();
      c.timer.after(40, tick);
    };
    cx.timer.after(40, tick);
  }

  updateArrivals(fullHerd) {
    const now = Date.now();
    const current = new Map(fullHerd.map((person) => [person.address, person]));
    if (this.seen && !this.demo) {
      for (const person of fullHerd) if (!this.seen.has(person.address)) this.arriving.set(person.address, now + 900);
      for (const [address, person] of this.seen) {
        if (!current.has(address)) this.leaving.set(address, {
          person,
          spot: this.lastSpots[address] ?? null,
          page: this.page,
          until: now + 700,
        });
      }
    }
    this.seen = current;
    for (const [address, until] of this.arriving) if (until <= now) this.arriving.delete(address);
    for (const [address, item] of this.leaving) if (item.until <= now) this.leaving.delete(address);
  }

  updateFlights(termList, fullHerd) {
    const now = Date.now();
    const said = new Map();
    for (const terminal of termList) {
      const value = terminal.labels?.["agent-arcade.say"] || terminal.labels?.["herdrmon.say"];
      if (value) said.set(terminal.address, value);
    }
    if (this.said) {
      const owner = new Map();
      for (const person of fullHerd) {
        owner.set(person.address, person.address);
        for (const sub of person.subs ?? []) owner.set(sub.address, person.address);
      }
      for (const [from, value] of said) {
        if (this.said.get(from) === value) continue;
        const [to, , ...words] = String(value).split(":");
        if (owner.has(from) && owner.has(to)) {
          this.flights.push({ from, to, text: words.join(":"), until: now + 2600 });
          if (words.length) this.speech[owner.get(from)] = { text: words.join(":"), status: "working", at: now };
        }
      }
    }
    this.said = said;
    this.flights = this.flights.filter((flight) => flight.until > now);
  }

  renderFlights(spots, anim) {
    const wingull = this.X.art.walkers.wingull;
    if (!wingull) return [];
    return this.flights.map((flight, index) => {
      const from = spots[flight.from], to = spots[flight.to];
      if (!from || !to) return null;
      const x1 = from.x * T + T / 2, y1 = from.y * T - 18;
      const x2 = to.x * T + T / 2, y2 = to.y * T - 18;
      let bird = div().id(`hm-sanc-flight-${index}`).absolute()
        .left(anim ? x1 : Math.round((x1 + x2) / 2))
        .top(anim ? y1 : Math.round((y1 + y2) / 2))
        .w(14 * D).h(14 * D).overflow_hidden()
        .child(image(`${this.X.dir}/${wingull.file}`).w(wingull.fw * D).h(wingull.fh * D));
      if (anim) bird = bird.loop("left", { from: x1, to: x2, period: 900, easing: "ease-in-out" })
        .loop("top", { from: y1, to: y2, period: 900, easing: "ease-in-out" });
      return bird;
    }).filter(Boolean);
  }

  observeWeather(summary, cx) {
    const busy = summary.working > 0;
    if (!this.demo && this.wasBusy && !busy && summary.blocked === 0 && !this.ray) {
      this.ray = { phase: 0 };
      cx.timer.after(150, (c) => { this.ray = { phase: 1 }; c.notify(); });
      cx.timer.after(7000, (c) => { this.ray = null; c.notify(); });
    }
    this.wasBusy = busy;
  }

  renderRayquaza(vw, vh, anim) {
    const sprite = this.X.art.walkers.rayquaza;
    if (!sprite || !this.ray) return null;
    const frames = sprite.frames >= 9 ? sprite.frames + 3 : sprite.frames;
    const width = sprite.fw * D, height = sprite.fh * D;
    let ray = div().id("hm-sanc-rayquaza").absolute()
      .left(this.ray.phase === 0 ? vw + 40 : -width - 40)
      .top(Math.max(24, Math.round(vh * 0.22)))
      .w(width).h(height).overflow_hidden()
      .transition("left", { duration: 6500, easing: "ease-in-out" })
      .child(image(`${this.X.dir}/${sprite.file}`).absolute().left(0).top(0).w(frames * width).h(height));
    if (anim) ray = ray.loop("top", { from: Math.max(20, Math.round(vh * 0.22) - 10), to: Math.max(28, Math.round(vh * 0.22) + 10), period: 1100 });
    return ray;
  }

  renderEntity(person, spot, anim, selected, now) {
    const X = this.X, id = `hm-sanc-${person.address}`;
    const elements = [];
    const click = (_event, cx) => { cx.stop_propagation(); this.select(person.address, cx); };
    if (person.kind === "shell") {
      const { w, h } = walkerSize(X, person.trainer);
      elements.push(div().id(`${id}-shell`).absolute().left(spot.x * T + (T - w) / 2).top((spot.y + 1) * T - h)
        .cursor_pointer().on_click(click).child(walker(X, person.trainer, "down", false, `${id}-walker`)));
      if (person.ko && spot.koSpot) {
        const x = spot.koSpot.x * T + (T - 32 * D) / 2, y = (spot.koSpot.y + 1) * T - 32 * D + 8;
        elements.push(div().absolute().left(x).top(y).cursor_pointer().on_click(click)
          .child(partnerIcon(X, person.ko, false, `${id}-ko`, D, faceToward(spot.koSpot.x, spot.koSpot.y, spot.x, spot.y))));
        elements.push(div().absolute().left(x + 32).top(y - 4).children(koStars(`${id}-stars`, anim, 1.2)));
        elements.push(div().absolute().left(x + 42).top(y + 42).px(3).bg(P.blocked).border(1).border_color(P.line)
          .child(txt("KO", { size: 9, color: P.paper, shadow: null, scale: false })));
      }
      return elements;
    }

    const working = person.status === "working";
    const opponent = working ? spot.wildSpot : null;
    const face = opponent ? faceToward(spot.x, spot.y, opponent.x, opponent.y) : faceToward(spot.x, spot.y, spot.trainerSpot.x, spot.trainerSpot.y);
    const x = spot.x * T + (T - 32 * D) / 2, y = (spot.y + 1) * T - 32 * D + 4;
    elements.push(div().id(`${id}-mon`).absolute().left(x).top(y).cursor_pointer().on_click(click)
      .child(partnerIcon(X, person, anim && working ? "fast" : false, `${id}-icon`, D, face)));
    if (person.shiny) {
      const sparkle = shinySparkle(X, `${id}-shiny`, anim);
      if (sparkle) elements.push(div().absolute().left(x - 2).top(y).child(sparkle));
    }
    if (opponent) {
      const wild = pick(X.wild, `${person.address}:${Math.floor(now / 60000)}`);
      const wx = opponent.x * T + (T - 32 * D) / 2, wy = (opponent.y + 1) * T - 32 * D + 4;
      elements.push(div().absolute().left(opponent.x * T + 8).top(opponent.y * T + 4)
        .child(effect(X, "tall_grass", `${id}-grass`, 600, anim)));
      elements.push(div().absolute().left(wx).top(wy)
        .child(icon(X, wild, anim ? "fast" : false, `${id}-wild`, D, false, faceToward(opponent.x, opponent.y, spot.x, spot.y))));
      const move = pickAttack(person.species, person.customFile, person.address);
      if (move) {
        const dx = opponent.x - spot.x, dy = opponent.y - spot.y;
        const midX = (spot.x + opponent.x + 1) * T / 2, midY = (spot.y + opponent.y + 1) * T / 2;
        elements.push(div().absolute().left(midX - 50).top(midY - 42).w(100).h(84).overflow_hidden()
          .children(renderAttack(move, anim, `${id}-attack`, {
            scale: 1.7, mirrorX: Math.abs(dx) >= Math.abs(dy) && dx < 0,
            vertical: Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0,
            outline: P.line, minSize: 6, minOpacity: 0.4,
          })));
        const hit = div().absolute().left(wx + 22).top(wy + 20).size(20)
          .child(div().absolute().left(1).top(8).w(18).h(4).bg(P.gold).border(1).border_color(P.line))
          .child(div().absolute().left(8).top(1).w(4).h(18).bg(P.gold).border(1).border_color(P.line));
        elements.push(anim ? hit.loop("opacity", { from: 0, to: 1, period: 420 }) : hit.opacity(0.85));
      }
    }
    for (let index = 0; index < (spot.subSpots ?? []).length; index++) {
      const sub = person.subs?.[index], subSpot = spot.subSpots[index];
      if (!sub) continue;
      elements.push(div().absolute().left(subSpot.x * T + (T - 32 * D) / 2).top((subSpot.y + 1) * T - 32 * D + 4)
        .cursor_pointer().on_click(click)
        .child(icon(X, sub.species, anim && sub.status === "working" ? "fast" : false, `${id}-sub-${index}`, D, !!sub.shiny, face)));
    }
    if (person.status === "blocked") elements.push(div().absolute().left(x + 16).top(y - 24).child(effect(X, "exclamation", `${id}-blocked`, 500, anim)));
    if (person.status === "done") elements.push(div().absolute().left(x + 16).top(y - 24).child(effect(X, "heart", `${id}-done`, 650, anim)));
    if (person.status === "idle") elements.push(div().absolute().left(x + 42).top(y + 2)
      .child(txt("zZz", { size: 12, color: P.paper, shadow: P.line })));
    if (this.arriving.has(person.address)) elements.push(div().absolute().left(x + 24).top(y + 24).child(effect(X, "pokeball_glow", `${id}-arrive`, 360, anim, 2)));
    if (selected) elements.push(div().absolute().left(x - 28).top((spot.y + 1) * T + 3).w(120).flex().justify_center()
      .child(div().px(4).bg("#000000b0").child(txt(clip(upper(person.tabName || person.name), 16), { size: 11, color: P.paper, shadow: P.line }))));
    return elements;
  }

  renderBubbles(people, spots, camX, camY, vw, vh) {
    const speakers = people.filter((person) => !this.dismissed.has(person.address)
      && ((person.status !== "idle" && this.speech[person.address]?.text) || person.address === this.selected));
    const placed = [], bubbles = [], ui = uiFont();
    for (const person of speakers) {
      const spot = spots[person.address];
      if (!spot) continue;
      const text = this.speech[person.address]?.text || `${person.displaySpecies ?? person.species} is ${STATE[person.status]?.word?.toLowerCase() ?? "resting"}.`;
      const width = Math.min(300, Math.max(220, Math.round(vw * 0.3))), height = 96;
      const px = spot.x * T + T / 2, py = spot.y * T;
      const clampX = (x) => Math.max(camX + 8, Math.min(camX + vw - width - 8, x));
      const clampY = (y) => Math.max(camY + 8, Math.min(camY + vh - height - 8, y));
      const candidates = [
        { x: clampX(px - width / 2), y: clampY(py - height - 24) },
        { x: clampX(px + 50), y: clampY(py - height / 2) },
        { x: clampX(px - width - 50), y: clampY(py - height / 2) },
        { x: clampX(px - width / 2), y: clampY(py + 70) },
      ];
      let best = candidates[0], score = Infinity;
      for (const candidate of candidates) {
        const box = { ...candidate, w: width, h: height };
        const value = placed.reduce((total, previous) => total + overlapArea(box, previous), 0);
        if (value < score) { best = candidate; score = value; }
        if (value === 0) break;
      }
      placed.push({ ...best, w: width, h: height });
      bubbles.push(div().id(`hm-sanc-bubble-${person.address}`).absolute().left(best.x).top(best.y).w(width).h(height)
        .bg(P.paper).border(2).border_color(P.line).rounded(5).overflow_hidden()
        .child(div().h(25).px(7).flex().items_center().justify_between().bg(P.cream).border_b(1).border_color(P.shade)
          .child(txt(clip(upper(person.tabName || person.name), 20), { size: 11, color: P.ink, shadow: null }))
          .child(div().px(4).cursor_pointer().font_family(ui).text_size(uiSz(11)).text_color(P.ink)
            .on_click((_event, cx) => { cx.stop_propagation(); this.dismissed.add(person.address); cx.notify(); }).child("×")))
        .child(div().h(43).px(8).py(4).font_family(ui).text_size(uiSz(11)).text_color(P.ink).whitespace_normal().child(clip(text, 150)))
        .child(div().h(27).px(7).flex().items_center().justify_between().bg(P.cream).border_t(1).border_color(P.shade)
          .child(div().px(6).py(2).bg(P.versionLo).border(1).border_color(P.line).rounded(3).cursor_pointer()
            .on_mouse_down("left", stop).on_click(() => this.openReply(person))
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.paper).child("Reply…")))
          .child(div().px(6).py(2).bg(P.seaLo).border(1).border_color(P.line).rounded(3).cursor_pointer()
            .on_mouse_down("left", stop).on_click(() => this.focusPerson(person, { reopen: true }))
            .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.paper).child("Open panes ▸")))));
    }
    return bubbles;
  }

  render(cx) {
    const X = this.X;
    if (checking()) {
      return div().id("hm-sanctuary").size_full().flex().flex_col().bg("#4f9f58").border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).child(txt("POKéMON SANCTUARY · ROUTE 117", { size: 15, color: P.paper, shadow: P.line })))
        .child(div().id("hm-check-sanctuary-agent").m(12).w(140).h(78).bg("#75bd68").border(2).border_color(P.gold)
          .child(txt("TREECKO · WORKING", { size: 12, color: P.paper, shadow: P.line })));
    }

    const allSpaces = this.demo ? demoSpaces(X).all : spaces();
    const termList = this.demo ? [] : terminals();
    const nested = new Set(termList.filter((terminal) => terminal.parent).map((terminal) => terminal.address));
    const fullHerd = cast(X, { demo: this.demo })
      .filter((person) => (person.kind === "agent" && !nested.has(person.address)) || (person.kind === "shell" && person.ko))
      .map((person) => {
        const space = allSpaces.find((item) => item.id === person.space);
        const rawTown = this.demo ? null : (shared("herdrmon.towns") ?? {})[person.space];
        const town = typeof rawTown === "number" ? X.towns[rawTown]?.name : X.towns.find((item) => item.key === rawTown)?.name;
        return { ...person, spaceName: space?.name ?? "SPACE", town: town ?? "HOENN" };
      });
    this.updateArrivals(fullHerd);
    this.updateFlights(termList, fullHerd);
    const filter = normalizeSanctuaryFilter(this.demo ? "all" : shared(FILTER_KEY));
    const grouping = normalizeSanctuaryGroup(this.demo ? "none" : shared(GROUP_KEY));
    const filtered = filterSanctuary(fullHerd, filter);
    const grouped = groupSanctuary(filtered, grouping);
    const groups = grouped.length ? grouped : [{ key: "all", label: "Pasture", people: [] }];
    const map = X.art.locations?.[X.sanctuaryLocation] ?? X.art.towns[X.towns[0].key];
    const pages = groups.flatMap((group) => placePastures(group.people, map, `sanctuary:${group.key}`)
      .map((page) => ({ ...page, groupLabel: group.label })));
    this.lastVisible = filtered;
    this.lastPages = pages;
    if (this.page >= pages.length) this.page = Math.max(0, pages.length - 1);
    if (!filtered.some((person) => person.address === this.selected)) this.selected = filtered[0]?.address ?? null;
    const selectedPage = pages.findIndex((page) => page.out[this.selected]);
    if (selectedPage >= 0 && !pages[this.page]?.out[this.selected]) this.page = selectedPage;
    const page = pages[this.page] ?? placePastures([], map, "sanctuary:empty")[0];
    const people = filtered.filter((person) => page.out[person.address]);
    this.lastSpots = page.out;
    this.speechTargets = people.filter((person) => person.kind === "agent" && person.status !== "idle")
      .map((person) => ({ address: person.address, status: person.status }));
    const now = Date.now();
    const anim = animOn() && (this.demo || this.surfaceVisible());
    const selected = people.find((person) => person.address === this.selected) ?? people[0] ?? null;
    const selectedSpot = selected ? page.out[selected.address] : null;
    const trainer = this.trainerPosition(`${this.page}:${page.groupLabel}`, selectedSpot, page, anim, now, cx);
    const zoom = Number(settings()?.zoom) || 1;
    const vw = Math.max(240, this.size.width / zoom);
    const vh = Math.max(180, (this.size.height - HEADER) / zoom);
    const mw = map.w * T, mh = map.h * T;
    const focusSpot = selectedSpot ?? { x: map.town[0] + map.town[2] / 2, y: map.town[1] + map.town[3] / 2 };
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, focusSpot.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, focusSpot.y * T - vh / 2)));
    const look = this.trainerLook();
    const trainerEl = trainer && selectedSpot ? (() => {
      const key = trainer.moving ? look.run : look.walk;
      const { w, h } = walkerSize(X, key);
      return div().id("hm-sanc-trainer").absolute().left(trainer.x * T + (T - w) / 2).top((trainer.y + 1) * T - h)
        .child(walker(X, key, trainer.face, anim && trainer.moving, "hm-sanc-trainer-walk", D, { period: 240 }));
    })() : null;
    const entities = people.flatMap((person) => this.renderEntity(person, page.out[person.address], anim, person.address === this.selected, now));
    const messageSpots = { ...page.out };
    for (const person of people) {
      const spot = page.out[person.address];
      for (let index = 0; index < (person.subs ?? []).length; index++) {
        messageSpots[person.subs[index].address] = spot.subSpots?.[index] ?? spot;
      }
    }
    const departures = [...this.leaving.values()]
      .filter((item) => item.page === this.page && item.spot)
      .flatMap(({ person, spot }) => this.renderEntity(person, spot, false, false, now).map((element) => element.opacity(0.35)));
    const field = div().id("hm-sanc-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${map.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(entities)
      .children(departures)
      .children(this.renderFlights(messageSpots, anim))
      .when(!!trainerEl, (element) => element.child(trainerEl))
      .children(this.renderBubbles(people, page.out, camX, camY, vw, vh));
    const regionalWeather = weather(fullHerd);
    this.observeWeather(regionalWeather, cx);
    const ui = uiFont();
    const button = (id, label, onClick, tip) => div().id(id).px(7).py(2).bg(P.seaLo).border(1).border_color(P.line).rounded(3)
      .cursor_pointer().hover((state) => state.bg(P.seaHi).border_color(P.gold)).on_mouse_down("left", stop).on_click(onClick)
      .tooltip(tip).child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child(label));
    const own = this.demo ? null : sanctuarySpace(allSpaces);
    const overlay = this.overlay ?? props()?.overlay;

    return div().id("hm-sanctuary").size_full().relative().flex().flex_col().bg(P.night).border(2).border_color(P.line)
      .track_focus(this.focus)
      .on_key_down((event, c) => this.handleKey(event, c, filter, grouping))
      .on_mouse_down("left", () => this.focus.focus())
      .on_size_change((size, c) => {
        if (Math.abs(size.width - this.size.width) > 1 || Math.abs(size.height - this.size.height) > 1) {
          this.size = size;
          c.notify();
        }
      })
      .child(div().flex_none().h(HEADER).px(10).flex().items_center().justify_between().gap(8).bg(P.versionLo).border_b(2).border_color(P.line)
        .child(div().flex().items_center().gap(8).min_w(0)
          .child(txt("POKéMON SANCTUARY", { size: 15, color: P.paper, shadow: P.line }))
          .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(P.gold).truncate()
            .child(`${page.groupLabel} · PASTURE ${this.page + 1}/${pages.length} · ${filtered.length}/${fullHerd.length}`)))
        .child(div().flex().items_center().gap(5).flex_none()
          .child(button("hm-sanc-filter", `Filter: ${filter}`, (_event, c) => this.cycleState(FILTER_KEY, SANCTUARY_FILTERS, filter, c), "F · All / Blocked / Working"))
          .child(button("hm-sanc-group", `Group: ${grouping}`, (_event, c) => this.cycleState(GROUP_KEY, SANCTUARY_GROUPS, grouping, c), "G · None / Space / Town"))
          .when(pages.length > 1, (element) => element
            .child(button("hm-sanc-prev", "‹", (_event, c) => { this.page = (this.page + pages.length - 1) % pages.length; this.selected = Object.keys(pages[this.page].out)[0] ?? null; c.notify(); }, "Previous real-map pasture"))
            .child(button("hm-sanc-next", "›", (_event, c) => { this.page = (this.page + 1) % pages.length; this.selected = Object.keys(pages[this.page].out)[0] ?? null; c.notify(); }, "Next real-map pasture")))
          .when(!this.demo, (element) => element.child(button("hm-sanc-space", own?.active ? "↩ Back" : "⧉ Space", (_event, c) => toggleSanctuarySpace(X, c), "Toggle dedicated Pokemons space")))
          .when(!!overlay, (element) => element.child(button("hm-sanc-close", "✕", () => closeOverlay(overlay), "Close")))))
      .child(div().relative().flex_1().min_h(0).overflow_hidden()
        .child(anim ? field.transition("left", { duration: 700, easing: "ease-out" }).transition("top", { duration: 700, easing: "ease-out" }) : field)
        .child(div().absolute().left(10).top(10).px(7).py(3).bg("#000000a8").border(2).border_color(P.gold)
          .child(txt(page.groupLabel, { size: 12, color: P.paper, shadow: P.line })))
        .when(regionalWeather.kind === "drought", (element) => element
          .child(div().absolute().left(0).right(0).top(0).bottom(0).bg("#ffb02822"))
          .child(div().absolute().right(18).top(18).opacity(0.85).child(front(X, "groudon", 92))))
        .when(regionalWeather.kind === "rain", (element) => element
          .child(div().absolute().left(0).right(0).top(0).bottom(0).bg("#2878c833"))
          .child(div().absolute().right(18).bottom(18).opacity(0.85).child(front(X, "kyogre", 92))))
        .when(!!this.ray, (element) => element.child(this.renderRayquaza(vw, vh, anim)))
        .when(!filtered.length, (element) => element.child(div().absolute().left(0).right(0).top(0).bottom(0).flex().items_center().justify_center()
          .child(txt("NO POKéMON MATCH THIS FILTER", { size: 15, color: P.paper, shadow: P.line })))));
  }
}
