// Route 117 Pokémon Sanctuary: the full regional herd on baked map art, with filtering,
// grouping, keyboard navigation, trainer travel, battles, weather, speech, and quick actions.

import { div, image } from "gpui-kit";
import {
  checking, closeOverlay, focused, hc, home, machines, openOverlay, props, run, setShared,
  settings, shared, spaces, terminals, window,
} from "herdr";
import {
  D, P, STATE, animOn, clearEvolutionWake, clip, effect, fieldPartner, frameT, front, icon, koStars, renderAttack,
  rayquazaSprite, renderBallFx, sanctuaryTabShown, setPaneMode, shinySparkle, swimmerKey, syncEvolutionWake, textWindow,
  txt, uiFont, uiSz, upper, walker, walkerSize, waterRipple,
} from "./kit.js";
import { ballActorsOf, ballIsHidden, ballTickDelay, createBallState, FIELD_KEY, monBallId, subBallId, trackBallActors } from "./balls.js";
import { evolutionIsStationary } from "./evolution.js";
import { SOOTOPOLIS_DEMO_KEY, sootopolisDemoPlaying } from "./demo-scenes.js";
import { DEFAULT_CHOICES, LINES_PER_PAGE, dialogueCols, readyMachinesOf, wrapText } from "./dialogue.js";
import { colorway } from "./appearance.js";
import { pickAttack } from "./attacks.js";
import { bfsPath, evolutionAnchor, faceToward, fieldPresentation, placePastures } from "./field.js";
import { fieldSpriteBox } from "./interactions.js";
import { cast, demoSpaces, shinyOdds, weather } from "./model.js";
import {
  SANCTUARY_FILTERS, SANCTUARY_GROUPS, filterSanctuary, groupSanctuary,
  normalizeSanctuaryFilter, normalizeSanctuaryGroup, spatialNeighbor,
} from "./sanctuary-model.js";
import { extractLastAgentMessage } from "./speech.js";
import { SANCTUARY_SPACE, sanctuarySpace } from "./spaces.js";
import { ROLLS_KEY, encounterPoolAt, readRolls, wildEncounter } from "./rolls.js";
import { FLIGHT_MS, SKY_FLIGHT_KEY, flightShiny, flightToShow, rayquazaMessage } from "./rayquaza.js";
import { EMU_KEY } from "./emu.js";
import { subagentsStore } from "./subagents.js";
import { GLOBAL_VIEW_KEY, normalizeGlobalView } from "./pc-model.js";
import { pcKey, renderPC } from "./pc.js";

const T = 16 * D;
const HEADER = 42;
const BUSY_KEY = "herdrmon.sanctuaryBusy";
const BACK_KEY = "herdrmon.sanctuaryBack";
const FILTER_KEY = "herdrmon.sanctuaryFilter";
const GROUP_KEY = "herdrmon.sanctuaryGroup";
const stop = (_event, cx) => cx.stop_propagation();
const headerButton = (id, label, onClick, tip) => div().id(id).px(7).py(2).bg(P.seaLo).border(1).border_color(P.line).rounded(3)
  .cursor_pointer().hover((state) => state.bg(P.seaHi).border_color(P.gold)).on_mouse_down("left", stop).on_click(onClick)
  .tooltip(tip).child(div().font_family(uiFont()).text_size(uiSz(11)).text_color(P.paper).child(label));
const faceAt = (spot, toward) => faceToward(spot.x, spot.y, toward.x, toward.y);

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

export default class Sanctuary {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.demoView = pr.demoView ?? null;
    this.overlay = pr.overlay ?? null;
    this.focus = cx.focus_handle();
    this.size = { width: 900, height: 580 };
    this.selected = null;
    this.page = 0;
    this.speech = {};
    this.speechTargets = [];
    this.speechPolling = false;
    this.dismissed = new Set();
    this.ballState = createBallState();
    this.said = null;
    this.flights = [];
    this.bootAt = Date.now();
    this.lastRayToken = null;
    this.ray = null;
    this.trainer = null;
    this.animLoop = false;
    this.lastVisible = [];
    this.lastPages = [];
    this.evoAnchors = new Map();
    if (checking() || this.demo) return;
    this.unsubSubs = subagentsStore.subscribe(cx);
    this.ignoredDemoToken = shared(SOOTOPOLIS_DEMO_KEY)?.token ?? null;
    cx.timer.every(2500, (c) => {
      if (checking()) return;
      if (!this.surfaceVisible()) return;
      if (this.speechTargets.length) this.pollSpeech(c);
    });
    cx.timer.every(900, (c) => {
      if (!this.surfaceVisible()) {
        this.ballState = createBallState();
        return;
      }
      if (this.flights.length) c.notify();
    });
  }

  surfaceVisible() {
    if (window()?.visible === false) return false;
    return !!(this.overlay || props()?.overlay) || sanctuaryTabShown();
  }

  close() { this.unsubSubs?.(); clearEvolutionWake(this); }

  async pollSpeech(cx) {
    if (this.speechPolling || this.demo || checking() || !this.surfaceVisible()) return;
    const targets = [...this.speechTargets];
    if (!targets.length) return;
    this.speechPolling = true;
    try {
      let changed = false, index = 0;
      const worker = async () => {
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
      };
      // Plain loop, not Array.from(async): the latter crashed Herdr's QuickJS.
      const workers = [];
      for (let k = Math.min(4, targets.length); k > 0; k--) workers.push(worker());
      await Promise.all(workers);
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

  // Swap between the meadow and the PC from either view's header (V); demo keeps it local.
  switchView(cx) {
    const next = this.view === "pc" ? "sanctuary" : "pc";
    if (this.demo) this.demoView = next;
    else setShared(GLOBAL_VIEW_KEY, next);
    this.pcMenu = null;
    cx?.notify?.();
  }

  cycleState(key, values, current, cx) {
    const index = Math.max(0, values.indexOf(current));
    setShared(key, values[(index + 1) % values.length]);
    this.page = 0;
    cx.notify();
  }

  handleKey(event, cx, filter, grouping) {
    if (this.view === "pc") {
      pcKey(this, event, cx, { filter, grouping, filterKey: FILTER_KEY, groupKey: GROUP_KEY, overlay: this.overlay ?? props()?.overlay });
      return;
    }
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
    } else if (key === "v") {
      this.switchView(cx);
    } else if (key === "escape" && (this.overlay || props()?.overlay)) {
      closeOverlay(this.overlay ?? props()?.overlay);
    } else {
      return;
    }
    cx.stop_propagation();
  }

  trainerLook() {
    const gender = !this.demo && shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
    const color = colorway(this.demo ? null : shared("herdrmon.trainerColor")).key;
    return { gender, color, walk: `${gender}_${color}`, run: `${gender}_run_${color}` };
  }

  trainerPosition(pageKey, target, page, anim, now, cx) {
    if (!target) return (this.trainer = null);
    const goal = target.trainerSpot ?? target;
    const facing = target.terrain === "water" ? faceAt(goal, target) : "down";
    if (!this.trainer || this.trainer.pageKey !== pageKey || !anim) {
      this.trainer = { pageKey, x: goal.x, y: goal.y, tx: goal.x, ty: goal.y, face: facing, path: null, at: now, step: 120 };
      return { ...this.trainer, moving: false };
    }
    const current = this.currentTrainerPosition(now);
    if (this.trainer.tx !== goal.x || this.trainer.ty !== goal.y) {
      const path = bfsPath(page.walkSet, Math.round(current.x), Math.round(current.y), goal.x, goal.y, page.entityTiles)
        ?? (target.terrain === "water" ? null
          : bfsPath(page.walkSet, Math.round(current.x), Math.round(current.y), goal.x, goal.y));
      const moving = path?.length > 1;
      this.trainer = {
        pageKey, x: moving ? current.x : goal.x, y: moving ? current.y : goal.y, tx: goal.x, ty: goal.y,
        face: moving ? faceToward(...path[0], ...path[1]) : facing, facing,
        path: moving ? path : null, at: now,
        step: path?.length > 16 ? Math.max(70, Math.round(1800 / (path.length - 1))) : 120,
      };
      if (this.trainer.path) this.ensureTicker(cx);
    } else {
      this.trainer.facing = facing;
      if (!this.trainer.path) this.trainer.face = facing;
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
      trainer.face = trainer.facing;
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

  ensureTicker(cx) {
    if (this.animLoop || this.demo || checking()) return;
    this.animLoop = true;
    const tick = (c) => {
      const visible = this.surfaceVisible() && animOn();
      if (!visible) this.ballState = createBallState();
      if (!visible || !(this.trainer?.path || this.ballState.fx.size || this.ballState.pending.size)) {
        this.animLoop = false;
        return;
      }
      c.notify();
      c.timer.after(ballTickDelay(this.ballState, Date.now(), 40), tick);
    };
    cx.timer.after(ballTickDelay(this.ballState, Date.now(), 40), tick);
  }

  syncBallEffects({ fxOn, fullHerd, allSpaces, page, pageKey, visible, now }, cx) {
    const actors = ballActorsOf(fullHerd, visible ? page.out : {}, {
      decorate: (_id, spot, who, root, rootSpot, index) => {
        if (who === root.ko) return { ...spot, face: faceAt(spot, rootSpot), footOffset: 8 };
        const face = faceAt(rootSpot, (root.status === "working" && !evolutionIsStationary(root.evoDisplay) && rootSpot.wildSpot)
          || rootSpot.trainerSpot || rootSpot);
        const subTarget = index != null && who.status === "working" ? rootSpot.subWildSpots?.[index] : null;
        return { ...spot, face: subTarget ? faceAt(spot, subTarget) : face };
      },
    });
    const ledger = this.demo ? null : shared(FIELD_KEY);
    this.ballState = trackBallActors(this.ballState, {
      enabled: fxOn, scope: "sanctuary", surface: pageKey, actors, ledger: ledger ?? this.ballState.ledger,
      ready: this.demo ? new Set([""]) : readyMachinesOf(allSpaces, machines()), now,
    });
    if (!this.demo && this.ballState.ledger !== (ledger ?? null)) setShared(FIELD_KEY, this.ballState.ledger);
    if (this.ballState.fx.size || this.ballState.pending.size) this.ensureTicker(cx);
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

  observeSky(now, visible, encounters, cx) {
    if (this.demo || checking()) return;
    if (!visible || shared(EMU_KEY)?.terminal
      || sootopolisDemoPlaying(shared(SOOTOPOLIS_DEMO_KEY), this.ignoredDemoToken)) {
      this.ray = null;
      return;
    }
    const flight = flightToShow(shared(SKY_FLIGHT_KEY), { now, bootAt: this.bootAt, lastToken: this.lastRayToken });
    if (!flight) return;
    const { token, weatherKind } = flight;
    this.lastRayToken = token;
    this.ray = { token, phase: 0, shiny: flightShiny(flight, encounters.rolls, encounters.odds), weatherKind };
    cx.timer.after(150, (c) => {
      if (this.ray?.token !== token) return;
      this.ray.phase = 1;
      c.notify();
    });
    cx.timer.after(FLIGHT_MS, (c) => {
      if (this.ray?.token !== token) return;
      this.ray = null;
      c.notify();
    });
  }

  renderRayquaza(vw, vh, anim) {
    if (!this.ray) return null;
    const size = 64 * D, top = Math.max(24, Math.round(vh * 0.22));
    const left = !anim ? Math.round((vw - size) / 2) : this.ray.phase === 0 ? vw + 40 : -size - 40;
    const ray = div().id("hm-sanc-rayquaza").absolute().left(left).top(top).w(size).h(size)
      .child(rayquazaSprite(this.X, "hm-sanc-rayquaza", this.ray.shiny, anim));
    if (anim) return ray.transition("left", { duration: 6500, easing: "ease-in-out" })
      .loop("top", { from: top - 10, to: top + 10, period: 1100 });
    return ray;
  }

  renderEntity(person, spot, anim, selected, encounters, look) {
    const X = this.X, id = `hm-sanc-${person.address}`;
    const elements = [];
    const click = (_event, cx) => { cx.stop_propagation(); this.select(person.address, cx); };
    if (person.kind === "shell") {
      const wet = spot.terrain === "water", key = wet ? swimmerKey(X, person.trainer) : person.trainer;
      const { w, h } = walkerSize(X, key);
      elements.push(div().id(`${id}-shell`).absolute().left(spot.x * T + (T - w) / 2).top((spot.y + 1) * T - h)
        .cursor_pointer().on_click(click)
        .child(walker(X, key, wet ? faceAt(spot, spot.trainerSpot) : "down", false, `${id}-walker`))
        .when(wet, (e) => e.child(waterRipple(X, `${id}-ripple`, anim).absolute().left(0).bottom(-3 * D))));
      if (person.ko && spot.koSpot) {
        const x = spot.koSpot.x * T + (T - 32 * D) / 2, y = (spot.koSpot.y + 1) * T - 32 * D + 8;
        elements.push(div().absolute().left(x).top(y).cursor_pointer().on_click(click)
          .child(fieldPartner(X, person.ko, spot.koSpot, faceAt(spot.koSpot, spot), { id: `${id}-ko`, anim, look })));
        elements.push(div().absolute().left(x + 32).top(y - 4).children(koStars(`${id}-stars`, anim, 1.2)));
        elements.push(div().absolute().left(x + 42).top(y + 42).px(3).bg(P.blocked).border(1).border_color(P.line)
          .child(txt("KO", { size: 9, color: P.paper, shadow: null, scale: false })));
      }
      return elements;
    }

    const evolving = anim && evolutionIsStationary(person.evoDisplay);
    const working = person.status === "working" && !evolving;
    const opponent = working ? spot.wildSpot : null;
    const face = faceAt(spot, opponent ?? spot.trainerSpot ?? spot);
    const hidden = ballIsHidden(this.ballState, monBallId(person.address));
    const { left: x, top: y } = fieldSpriteBox(spot, { tile: T, scale: D, presentation: fieldPresentation(person, spot) });
    if (!hidden) elements.push(div().id(`${id}-mon`).absolute().left(x).top(y).cursor_pointer().on_click(click)
      .child(fieldPartner(X, person, spot, face, { id: `${id}-icon`, anim, evolving, hop: anim && working ? "fast" : false, look })));
    if (person.shiny && !hidden && !evolving) {
      const sparkle = shinySparkle(X, `${id}-shiny`, anim);
      if (sparkle) elements.push(div().absolute().left(x - 2).top(y).child(sparkle));
    }
    if (opponent && !hidden) elements.push(...this.renderWildAttack(person, spot, opponent, anim, id, encounters));
    for (let index = 0; index < (spot.subSpots ?? []).length; index++) {
      const sub = person.subs?.[index], subSpot = spot.subSpots[index];
      if (!sub || ballIsHidden(this.ballState, subBallId(person.address, sub.address))) continue;
      const target = !this.demo && sub.status === "working" ? spot.subWildSpots?.[index] : null;
      const subId = `${id}-sub-${index}`;
      const { left, top } = fieldSpriteBox(subSpot, { tile: T, scale: D, presentation: fieldPresentation(sub, subSpot) });
      elements.push(
        div().absolute().left(left).top(top)
        .cursor_pointer().on_click(click)
        .child(fieldPartner(X, sub, subSpot, target ? faceAt(subSpot, target) : face,
          { id: subId, anim, hop: anim && sub.status === "working" ? "fast" : false, look })));
      if (target) elements.push(...this.renderWildAttack(sub, subSpot, target, anim, subId, encounters));
    }
    if (!hidden) {
      if (person.status === "blocked") elements.push(div().absolute().left(x + 16).top(y - 24).child(effect(X, "exclamation", `${id}-blocked`, 500, anim)));
      if (person.status === "done") elements.push(div().absolute().left(x + 16).top(y - 24).child(effect(X, "heart", `${id}-done`, 650, anim)));
      if (person.status === "idle") elements.push(div().absolute().left(x + 42).top(y + 2)
        .child(txt("zZz", { size: 12, color: P.paper, shadow: P.line })));
      if (selected) elements.push(div().absolute().left(x - 28).top((spot.y + 1) * T + 3).w(120).flex().justify_center()
        .child(div().px(4).bg("#000000b0").child(txt(clip(upper(person.tabName || person.name), 16), { size: 11, color: P.paper, shadow: P.line }))));
    }
    return elements;
  }

  renderWildAttack(person, spot, opponent, anim, id, { rolls, odds, map }) {
    const X = this.X, encounter = wildEncounter(encounterPoolAt(X.wild, map, opponent), rolls, person, odds, this.demo);
    if (!encounter) return [];
    const { species, shiny } = encounter;
    const wx = opponent.x * T + (T - 32 * D) / 2, wy = (opponent.y + 1) * T - 32 * D + 4;
    const elements = [
      div().absolute().left(opponent.x * T + 8).top(opponent.y * T + 4)
        .child(opponent.terrain === "water" ? waterRipple(X, `${id}-splash`, anim, D, null, "water_surfacing")
          : effect(X, "tall_grass", `${id}-grass`, 600, anim)),
      div().absolute().left(wx).top(wy)
        .child(icon(X, species, anim ? "fast" : false, `${id}-wild`, D, shiny, faceToward(opponent.x, opponent.y, spot.x, spot.y))),
    ];
    if (shiny) {
      const sparkle = shinySparkle(X, `${id}-wild-shiny`, anim);
      if (sparkle) elements.push(div().absolute().left(wx - 2).top(wy).child(sparkle));
    }
    const move = pickAttack(person.species, person.customFile, person.address);
    if (!move) return elements;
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
    return elements;
  }

  // The selected speaker (or the first with news) talks in the game's bottom
  // text box, with the same REPLY / OPEN PANES window as the overworld.
  // Clicking the box moves on to the next speaker.
  renderTalk(people, vw) {
    const speakers = people.filter((person) => !this.dismissed.has(person.address)
      && ((person.status !== "idle" && this.speech[person.address]?.text) || person.address === this.selected));
    const person = speakers.find((p) => p.address === this.selected) ?? speakers[0];
    if (!person) return null;
    const X = this.X, n = X.frameN(), size = 16;
    const name = person.displaySpecies ?? person.species;
    const said = this.speech[person.address]?.text || (person.status === "blocked" ? `${name} needs you!`
      : `${name} is ${STATE[person.status]?.word?.toLowerCase() ?? "resting"}.`);
    const menuW = 2 * (frameT() + 4) + 14 + size * (1 + 0.8 * Math.max(...DEFAULT_CHOICES.map((c) => c.label.length)));
    const lines = wrapText(`${upper(person.tabName || person.name)}: ${said}`, dialogueCols(vw - menuW - 24, size * 0.72));
    const shown = lines.slice(0, LINES_PER_PAGE);
    if (lines.length > LINES_PER_PAGE) shown[LINES_PER_PAGE - 1] = clip(`${shown[LINES_PER_PAGE - 1]}…`, shown[LINES_PER_PAGE - 1].length);
    const text = (value) => txt(value, { size, scale: false });
    const act = { reply: () => this.openReply(person), "open-panes": () => this.focusPerson(person, { reopen: true }) };
    const cursor = Math.min(this.talkCursor ?? 0, DEFAULT_CHOICES.length - 1);
    const menu = textWindow(X, n, div().flex().flex_col().children(DEFAULT_CHOICES.map((choice, i) =>
      div().id(`hm-sanc-choice-${choice.id}`).flex().items_center().gap(6).px(4).cursor_pointer()
        .hover((style) => style.bg("#00000012"))
        .on_hover((hovered, cx) => { if (hovered && this.talkCursor !== i) { this.talkCursor = i; cx.notify(); } })
        .on_mouse_down("left", stop)
        .on_click((_event, cx) => { cx.stop_propagation(); act[choice.id]?.(); })
        .child(div().w(size).flex_none().child(text(cursor === i ? "▶" : "")))
        .child(text(choice.label))))).id("hm-sanc-choices").flex_none();
    const box = textWindow(X, n, div().min_w(0).min_h(Math.ceil(size * 1.4) * LINES_PER_PAGE)
      .children(shown.map(text))
      .when(speakers.length > 1, (element) => element.child(div().absolute().right(0).bottom(0).child(txt("▼", { size: 12 })))))
      .id("hm-sanc-talk").flex_1().min_w(0).cursor_pointer()
      .on_mouse_down("left", stop)
      .on_click((_event, cx) => { cx.stop_propagation(); this.dismissed.add(person.address); cx.notify(); });
    return div().id("hm-sanc-dialogue").absolute().left(8).right(8).bottom(8).flex().flex_row().items_end().gap(2)
      .child(box).child(menu);
  }

  // The PC Boxes view (Options → Work → Global view): same herd, filters and actions, no meadow.
  renderPCView({ groups, grouping, filter, filtered, fullHerd, allSpaces }) {
    const X = this.X;
    this.ballState = createBallState();
    const zoom = Number(settings()?.zoom) || 1;
    const vw = Math.max(240, this.size.width / zoom), vh = Math.max(160, (this.size.height - HEADER) / zoom);
    const { info, body } = renderPC(this, { groups, grouping, filtered, fullHerd, vw, vh });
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
          .child(txt("LANETTE'S PC", { size: 15, color: P.paper, shadow: P.line }))
          .child(div().font_family(uiFont()).text_size(uiSz(10.5)).text_color(P.gold).truncate().child(info)))
        .child(div().flex().items_center().gap(5).flex_none()
          .child(headerButton("hm-sanc-filter", `Filter: ${filter}`, (_event, c) => this.cycleState(FILTER_KEY, SANCTUARY_FILTERS, filter, c), "F · All / Blocked / Working"))
          .child(headerButton("hm-sanc-group", `Group: ${grouping}`, (_event, c) => this.cycleState(GROUP_KEY, SANCTUARY_GROUPS, grouping, c), "G · Boxes: none / per space / per town"))
          .child(headerButton("hm-view-switch", "⇄ Sanctuary", (_event, c) => this.switchView(c), "V · Show the Route 117 Sanctuary instead"))
          .child(headerButton("hm-pc-jump", "Jump", (_event, c) => { this.pcMenu = { kind: "jump", index: this.pcBox ?? 0 }; c.notify(); }, "J · Jump to another Box"))
          .when(!this.demo, (element) => element.child(headerButton("hm-sanc-space", own?.active ? "↩ Back" : "⧉ Space", (_event, c) => toggleSanctuarySpace(X, c), "Toggle dedicated Pokemons space")))
          .when(!!overlay, (element) => element.child(headerButton("hm-sanc-close", "✕", () => closeOverlay(overlay), "Close")))))
      .child(body);
  }

  render(cx) {
    const X = this.X;
    if (checking()) {
      this.ballState = createBallState();
      return div().id("hm-sanctuary").size_full().flex().flex_col().bg("#4f9f58").border(2).border_color(P.line)
        .child(div().px(10).py(6).bg(P.versionLo).child(txt("POKéMON SANCTUARY · ROUTE 117", { size: 15, color: P.paper, shadow: P.line })))
        .child(div().id("hm-check-sanctuary-agent").m(12).w(140).h(78).bg("#75bd68").border(2).border_color(P.gold)
          .child(txt("TREECKO · WORKING", { size: 12, color: P.paper, shadow: P.line })));
    }

    const allSpaces = this.demo ? demoSpaces(X).all : spaces();
    const termList = this.demo ? [] : terminals();
    const now = Date.now(), rolls = this.demo ? null : readRolls(shared(ROLLS_KEY));
    const roster = cast(X, { demo: this.demo, spaceList: allSpaces, terminalList: termList, rolls, now });
    // A kept child can outlive its parent. Suppress its standalone row only
    // when the parent actually represents it in this cast.
    const nested = new Set(roster.flatMap((p) => (p.subs ?? []).filter((s) => s.kind === "terminal").map((s) => s.address)));
    const fullHerd = roster
      .filter((person) => (person.kind === "agent" && !nested.has(person.address)) || (person.kind === "shell" && person.ko))
      .map((person) => {
        const space = allSpaces.find((item) => item.id === person.space);
        const rawTown = this.demo ? null : (shared("herdrmon.towns") ?? {})[person.space];
        const townEntry = typeof rawTown === "number" ? X.towns[rawTown] : X.towns.find((item) => item.key === rawTown);
        return { ...person, spaceName: space?.name ?? "SPACE", town: townEntry?.name ?? "HOENN", townKey: townEntry?.key ?? null };
      });
    this.updateFlights(termList, fullHerd);
    const filter = normalizeSanctuaryFilter(this.demo ? "all" : shared(FILTER_KEY));
    const grouping = normalizeSanctuaryGroup(this.demo ? "none" : shared(GROUP_KEY));
    const filtered = filterSanctuary(fullHerd, filter);
    const grouped = groupSanctuary(filtered, grouping);
    const groups = grouped.length ? grouped : [{ key: "all", label: "Pasture", people: [] }];
    this.view = normalizeGlobalView(this.demo ? this.demoView : shared(GLOBAL_VIEW_KEY));
    if (this.view === "pc") return this.renderPCView({ groups, grouping, filter, filtered, fullHerd, allSpaces });
    const map = X.art.locations?.[X.sanctuaryLocation] ?? X.art.towns[X.towns[0].key];
    const encounters = { rolls, odds: this.demo ? 0 : shinyOdds(), map };
    const visible = this.demo || this.surfaceVisible();
    const anim = animOn() && visible;
    const evoScope = JSON.stringify([map.file, filter, grouping]);
    if (evoScope !== this.evoScope) this.evoAnchors.clear();
    this.evoScope = evoScope;
    const pinned = new Map(), pinPages = new Map();
    if (anim) for (const person of filtered) {
      const previous = this.evoAnchors.get(person.address);
      if (previous && evolutionIsStationary(person.evoDisplay)) {
        pinned.set(person.address, evolutionAnchor(person, previous, previous));
        pinPages.set(person.address, previous.page);
      }
    }
    const pages = groups.flatMap((group) => placePastures(group.people, map, `sanctuary:${group.key}`, { demo: this.demo, pinned, pinPages })
      .map((page, index) => ({ ...page, groupLabel: group.label, groupKey: group.key, index })));
    this.lastVisible = filtered;
    this.lastPages = pages;
    if (this.page >= pages.length) this.page = Math.max(0, pages.length - 1);
    if (!filtered.some((person) => person.address === this.selected)) this.selected = filtered[0]?.address ?? null;
    const selectedPage = pages.findIndex((page) => page.out[this.selected]);
    if (selectedPage >= 0 && !pages[this.page]?.out[this.selected]) this.page = selectedPage;
    const page = pages[this.page] ?? placePastures([], map, "sanctuary:empty")[0];
    const people = filtered.filter((person) => page.out[person.address]);
    const fxOn = !this.demo && !checking() && anim;
    this.observeSky(now, visible, encounters, cx);
    const pageKey = JSON.stringify([filter, grouping, page.groupKey, page.index]);
    this.syncBallEffects({ fxOn, fullHerd, allSpaces, page, pageKey, visible, now }, cx);
    const drawnRoots = people.filter((p) => p.kind !== "agent" || !ballIsHidden(this.ballState, monBallId(p.address)));
    this.speechTargets = drawnRoots.filter((person) => person.kind === "agent" && person.status !== "idle")
      .map((person) => ({ address: person.address, status: person.status }));
    this.evoAnchors = new Map(drawnRoots.filter((person) => person.kind === "agent")
      .map((person) => {
        const spot = page.out[person.address];
        const anchor = anim && evolutionIsStationary(person.evoDisplay) ? evolutionAnchor(person, spot, pinned.get(person.address)) : spot;
        return [person.address, { ...anchor, page: page.index }];
      }));
    syncEvolutionWake(this, cx, drawnRoots, now,
      { visible: () => this.surfaceVisible() });
    const selected = people.find((person) => person.address === this.selected) ?? people[0] ?? null;
    const selectedSpot = selected ? page.out[selected.address] : null;
    const trainer = this.trainerPosition(pageKey, selectedSpot, page, anim, now, cx);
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
    const entities = people.flatMap((person) => this.renderEntity(person, page.out[person.address], anim, person.address === this.selected, encounters, look));
    const messageSpots = Object.fromEntries(drawnRoots.map((p) => [p.address, page.out[p.address]]));
    for (const person of people) {
      const spot = page.out[person.address];
      for (let index = 0; index < (person.subs ?? []).length; index++) {
        const sub = person.subs[index];
        if (spot.subSpots?.[index] && !ballIsHidden(this.ballState, subBallId(person.address, sub.address))) {
          messageSpots[sub.address] = spot.subSpots[index];
        }
      }
    }
    const ballFx = [...this.ballState.fx.values()].map((fx) => renderBallFx(X, fx, now, "hm-sanc"));
    const field = div().id("hm-sanc-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${map.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(entities)
      .children(ballFx)
      .children(this.renderFlights(messageSpots, anim))
      .when(!!trainerEl, (element) => element.child(trainerEl));
    const talk = this.ray ? null : this.renderTalk(drawnRoots, vw);
    const regionalWeather = this.ray ? "clear" : weather(fullHerd).kind;
    const ui = uiFont();
    const button = headerButton;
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
          .child(button("hm-view-switch", "⇄ PC", (_event, c) => this.switchView(c), "V · Show the PC Boxes instead"))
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
        .when(regionalWeather === "drought", (element) => element
          .child(div().absolute().left(0).right(0).top(0).bottom(0).bg("#ffb02822"))
          .child(div().absolute().right(18).top(18).opacity(0.85).child(front(X, "groudon", 92))))
        .when(regionalWeather === "rain", (element) => element
          .child(div().absolute().left(0).right(0).top(0).bottom(0).bg("#2878c833"))
          .child(div().absolute().right(18).bottom(18).opacity(0.85).child(front(X, "kyogre", 92))))
        .when(!filtered.length, (element) => element.child(div().absolute().left(0).right(0).top(0).bottom(0).flex().items_center().justify_center()
          .child(txt("NO POKéMON MATCH THIS FILTER", { size: 15, color: P.paper, shadow: P.line }))))
        .when(!!talk, (element) => element.child(talk))
        .when(!!this.ray, (element) => element.child(this.renderRayquaza(vw, vh, anim))
          .child(div().id("hm-sanc-ray-notice").absolute().left(8).right(8).bottom(8).child(textWindow(X, X.frameN(),
            txt(rayquazaMessage(this.ray.shiny, this.ray.weatherKind), { size: 16 }).whitespace_normal())))));
  }
}
