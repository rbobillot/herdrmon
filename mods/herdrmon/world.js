// The overworld: the shown space's town, drawn from the real map, with every trainer standing in it.
//
//   working  the trainer steps in place, its partner hops at a wild Pokémon out of the tall grass
//   blocked  a "!" bobs just above the partner Pokémon; the message box asks for you
//   done     a "♥" and sparkles: it grew a level (the party and the message box say so)
//   idle     standing still, the partner asleep ("z")
//
// It also keeps the levels: one per finished task (working → done or idle), with evolutions, and
// plays the region's weather (Groudon's drought, Kyogre's rain, Rayquaza when the skies clear).

import { div, image } from "gpui-kit";
import { checking, focused, nextCommand, panes, playSound, run, setAgentOrder, setShared, settings, shared, spaces, window } from "herdr";
import { D, P, FONT, txt, upper, clip, hash, walker, walkerSize, icon, partnerIcon, effect, flick, shinySparkle, textWindow, pick, front, animOn, shouldHop } from "./kit.js";
import { cast, demoTown, towns, weather, levels, speciesAt, shinyOdds, START_LEVEL } from "./model.js";
import { isShiny } from "./shiny.js";
import { monLabel } from "./editions/pokedex.js";
import { gitStore } from "./git.js";

const T = 16 * D; // one map block on screen
const MSG_MS = 5000;

export default class World {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.size = { width: 1200, height: 320 };
    this.prev = {};      // address → last status, to see tasks finish
    this.msgs = [];      // { text, until }
    this.ray = null;     // Rayquaza's flight: { phase, until }
    this.wasBusy = false;
    this.visible = window()?.visible !== false;
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    if (!checking()) {
      // Messages expire on their own: redraw once a second only while one is up or due, and watch visibility.
      cx.timer.every(1000, (cx) => {
        const v = window()?.visible !== false, now = Date.now();
        if (v !== this.visible || (v && this.msgs.some((m) => m.until > now - 1000))) {
          this.visible = v;
          cx.notify();
        }
      });
      // herdrmon.rayquaza (a key, or herdr-app do): summon the flyover.
      cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "rayquaza" && !this.ray) { this.fly(cx); cx.notify(); } } });
    }
  }

  // Levels and messages from status changes. Only the overworld writes levels, so a finished task
  // counts once however many copies are shown.
  observe(list, cx) {
    const lv = { ...levels() }, now = Date.now();
    const sfxOn = !this.demo && !checking() && shared("herdrmon.sfx") === true;
    let changed = false, sfxDone = false, sfxBlocked = false;
    for (const p of list) {
      if (p.kind !== "agent") continue;
      const was = this.prev[p.address];
      this.prev[p.address] = p.status;
      if (was == null || was === p.status) continue;
      if (was === "working" && (p.status === "done" || p.status === "idle")) {
        const before = lv[p.address] ?? START_LEVEL, after = before + 1;
        lv[p.address] = after; changed = true;
        if (p.status === "done") sfxDone = true;
        if (p.line) {
          const a = speciesAt(p.line, before), b = speciesAt(p.line, after);
          this.say(`${upper(monLabel(a))} grew to Lv. ${after}!`, now);
          if (a !== b) this.say(`What? ${upper(monLabel(a))} is evolving! … Congratulations! Your ${upper(monLabel(a))} evolved into ${upper(monLabel(b))}!`, now + MSG_MS);
        } else {
          this.say(`${upper(p.displaySpecies ?? p.species)} grew to Lv. ${after}!`, now);
        }
      }
      if (p.status === "blocked") {
        sfxBlocked = true;
        this.say(`${upper(p.displaySpecies ?? p.species)} is waiting for your command…`, now);
      }
    }
    if (changed && !this.demo) setShared("herdrmon.levels", lv);
    if (sfxOn && sfxBlocked) playSound("blocked");
    else if (sfxOn && sfxDone) playSound("done");
    // When the last agent stops working and nobody waits, Rayquaza crosses the sky.
    const w = weather(list), busy = w.working > 0;
    if (this.wasBusy && !busy && w.blocked === 0 && !this.ray) this.fly(cx);
    this.wasBusy = busy;
  }

  say(text, from) { this.msgs.push({ text, from, until: from + MSG_MS }); this.msgs = this.msgs.slice(-4); }

  fly(cx) {
    this.ray = { phase: 0 };
    cx.timer.after(150, (cx) => { this.ray = { phase: 1 }; cx.notify(); });
    cx.timer.after(7000, (cx) => { this.ray = null; cx.notify(); });
    this.say("RAYQUAZA flew across the sky. The weather cleared!", Date.now());
  }

  close() { this.unsub?.(); }

  // Spots: each person gets a free walkable block of the town, stable for its address, kept two
  // blocks from everyone else (partners and sub-agents stand beside it).
  place(list, town, seed = "", demo = false) {
    const [ox, oy, w, h] = town.town;
    const inTown = demo
      ? town.walk.filter(([x, y]) => x >= ox + 2 && y >= oy + 12 && x < ox + w - 3 && y <= oy + 17)
      : town.walk.filter(([x, y]) => x >= ox + 1 && y >= oy + 2 && x < ox + w - 2 && y < oy + h - 1);
    const spots = inTown.length ? inTown : town.walk, taken = [], out = {};
    for (const p of [...list].sort((a, b) => (a.address < b.address ? -1 : 1))) {
      let i = hash(seed ? `${seed}:${p.address}` : p.address) % spots.length, tries = 0, s;
      do { s = spots[i]; i = (i + 37) % spots.length; tries++; }
      while (tries < spots.length && taken.some(([x, y]) => Math.abs(x - s[0]) < (demo ? 4 : 3) && Math.abs(y - s[1]) < (demo ? 3 : 2)));
      taken.push(s);
      out[p.address] = { x: s[0], y: s[1], grass: s[2] === 1 };
    }
    return out;
  }

  render(cx) {
    const X = this.X;
    const fs = focused(), allSpaces = this.demo ? [] : spaces(), ps = this.demo ? [] : panes();
    const spaceId = this.demo ? "demo" : fs?.space ?? allSpaces.find((s) => s.active)?.id;
    const list = cast(X, { space: spaceId, demo: this.demo });
    this.observe(list, cx);
    if (!this.demo) setAgentOrder(list.filter((p) => p.kind === "agent").map((p) => p.address));
    const townInfo = this.demo ? demoTown(X) : (towns(X, allSpaces, gitStore.snapshot(), ps)[spaceId] ?? X.towns[0]);
    const town = X.art.towns[townInfo.key];
    const spots = this.place(list, town, townInfo.linked ? spaceId : "", this.demo);
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;

    // Camera: on the focused person, else the middle of the town; never past the map's edge.
    const me = list.find((p) => p.focused) ?? list[0];
    const [ox, oy, tw, th] = town.town;
    const at = this.demo ? { x: 33, y: 20 } : me ? spots[me.address] : { x: ox + tw / 2, y: oy + th / 2 };
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    const w = weather(list), now = Date.now(), rayAnim = animOn("world"), anim = rayAnim && !this.ray;
    const msg = this.msgs.find((m) => m.from <= now && m.until > now);

    // People sort by their feet so the lower one is drawn in front.
    const order = [...list].sort((a, b) => spots[a.address].y - spots[b.address].y);
    const mapEl = div().id("hm-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(order.map((p) => this.person(p, spots[p.address], anim)));
    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(anim ? mapEl.transition("left", { duration: 700, easing: "ease-out" }).transition("top", { duration: 700, easing: "ease-out" }) : mapEl)
      .when(w.kind === "drought", (e) => e.children(this.drought(vw, vh, anim)))
      .when(w.kind === "rain", (e) => e.children(this.rain(vw, vh, anim)))
      .when(!!this.ray, (e) => e.children(this.rayquaza(vw, vh, rayAnim)))
      .when(!!msg, (e) => e.child(div().absolute().left(8).right(8).bottom(8).child(
        textWindow(X, this.frameN(), txt(msg.text, { size: 16 }).whitespace_normal()))));
  }

  frameN() { return this.X.frameN?.() ?? 1; }

  person(p, s, anim) {
    const X = this.X, { w: sw, h: sh } = walkerSize(X, p.trainer);
    const left = s.x * T + (T - sw) / 2, top = (s.y + 1) * T - sh;
    const working = p.status === "working", id = `hm-${p.address}`;
    const face = p.kind === "agent" && working ? "right" : "down";
    const out = [];
    const focus = (_e, cx) => { cx.stop_propagation?.(); run(p.kind === "agent" ? "agent.focus" : "pane.focus", p.kind === "agent" ? { terminal: p.address } : { pane: p.pane }); };

    // The trainer.
    out.push(div().id(`${id}-t`).absolute().left(left).top(top).cursor_pointer().on_click(focus)
      .child(walker(X, p.trainer, face, anim && working, `${id}-w`)));

    if (p.kind === "agent") {
      // The partner beside it, and a wild Pokémon out of the grass while it works.
      const px = (s.x + 1) * T - 16, py = (s.y + 1) * T - 32 * D + 4;
      out.push(div().id(`${id}-p`).absolute().left(px).top(py).cursor_pointer().on_click(focus)
        .child(partnerIcon(X, p, shouldHop(p, anim), `${id}-pi`)));
      if (p.shiny) {
        const sp = shinySparkle(X, `${id}-psp`, anim);
        if (sp) out.push(div().absolute().left(px - 2).top(py).child(sp));
      }
      if (working) {
        const wildKey = `${p.address}:${Math.floor(Date.now() / 60000)}`;
        const wild = pick(X.wild, wildKey);
        const wildShiny = !this.demo && isShiny(`wild:${wildKey}`, shinyOdds());
        const wx = (s.x + 2) * T + 8;
        out.push(div().absolute().left(wx).top(py).child(icon(X, wild, anim, `${id}-wild`, D, wildShiny)));
        if (wildShiny) {
          const wsp = shinySparkle(X, `${id}-wsp`, anim);
          if (wsp) out.push(div().absolute().left(wx - 2).top(py).child(wsp));
        }
        out.push(div().absolute().left((s.x + 2) * T + 16).top(s.y * T + 8).child(effect(X, "tall_grass", `${id}-g`, 600, anim)));
      }
      // Sub-agents: the rest of the party, around the trainer.
      const ring = [[-1, 0], [-1, 1], [0, 1], [1, 1], [2, 1], [-2, 0], [-2, 1], [3, 0]];
      p.subs.slice(0, ring.length).forEach((sub, i) => {
        const [dx, dy] = ring[i];
        const sx = (s.x + dx) * T - 16, sy = (s.y + dy + 1) * T - 32 * D + 4;
        out.push(div().id(`${id}-s${i}`).absolute().left(sx).top(sy)
          .child(icon(X, sub.species, anim && sub.status === "working" ? "fast" : false, `${id}-si${i}`, D, !!sub.shiny)));
        if (sub.shiny) {
          const ssp = shinySparkle(X, `${id}-ssp${i}`, anim);
          if (ssp) out.push(div().absolute().left(sx - 2).top(sy).child(ssp));
        }
      });
      // Emotes: "!" and "♥" bob directly above the partner Pokémon's head; "zZz" floats over sleeping partners.
      const bubbleLeft = px + (32 * D - 16 * D) / 2;
      const bubbleTop = py - (p.customFile ? 12 : 6) * D;
      if (p.status === "blocked") {
        const iconEl = div().id(`${id}-exb`).relative().child(effect(X, "exclamation", `${id}-ex`));
        out.push(div().absolute().left(bubbleLeft).top(bubbleTop).child(anim ? iconEl.loop("top", { from: 0, to: -6, period: 500 }) : iconEl));
      }
      if (p.status === "done") {
        const heartEl = div().id(`${id}-hxb`).relative().child(effect(X, "heart", `${id}-hx`));
        const sp = X.art.effects.sparkle;
        out.push(div().absolute().left(bubbleLeft).top(bubbleTop).child(anim ? heartEl.loop("top", { from: 0, to: -4, period: 700 }) : heartEl));
        out.push(div().absolute().left(px + 18 * D).top(py + 4).child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `${id}-sp`)));
      }
      if (p.status === "idle") {
        out.push(div().absolute().left(px + 18 * D).top(py - 4 * D).child(txt("zZz", { size: 14, color: P.paper, shadow: P.line })));
      }
    }
    // A nameplate under the focused one.
    if (p.focused) out.push(div().absolute().left(left - 40).w(sw + 80).top(top + sh + 2).flex().justify_center()
      .child(div().px(4).bg("#000000a0").child(txt(clip(upper(p.tabName || p.name), 14), { size: 12, color: P.paper, shadow: "#000000" }))));
    return div().absolute().left(0).top(0).children(out);
  }

  drought(vw, vh, anim) {
    const X = this.X;
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#ffb02822"),
      div().absolute().right(24).top(12).child(this.big("groudon", 0, 1, 900, anim)).opacity(0.85),
    ];
  }

  rain(vw, vh, anim) {
    const drops = Array.from({ length: Math.ceil(vw / 40) }, (_, i) => i);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#1838781e"),
      ...drops.map((i) => {
        const d = div().absolute().left(i * 40 + (i % 3) * 11).w(2).h(18).bg("#c8e0ff90");
        return anim
          ? d.loop("top", { from: -20 - (i % 5) * 30, to: vh, period: 500 + (i % 4) * 90, easing: "linear" })
          : d.top(((i * 67) % Math.max(60, Math.round(vh) - 20)));
      }),
      div().absolute().right(24).bottom(12).child(this.big("kyogre", 0, 1, 900, anim)).opacity(0.85),
    ];
  }

  big(key, a, b, period, anim) {
    const X = this.X, w = X.art.walkers[key], n = w.frames >= 9 ? w.frames + 3 : w.frames, cw = w.fw * D, ch = w.fh * D;
    const one = (i, sid) => div().id(sid).relative().w(cw).h(ch).overflow_hidden()
      .child(image(`${X.dir}/${w.file}`).absolute().left(-i * cw).top(0).w(n * cw).h(ch));
    if (!anim) return one(a, `${key}-a`);
    return div().relative().w(cw).h(ch)
      .child(one(a, `${key}-a`).absolute().left(0).top(0).loop("opacity", { from: 7, to: -6, period, easing: "linear" }))
      .child(one(b, `${key}-b`).absolute().left(0).top(0).loop("opacity", { from: -6, to: 7, period, easing: "linear" }));
  }

  // Its overworld frames are the Sky Pillar awakening (coiled), so it flies as its battle sprite,
  // gliding right to left with a slow bob over a darkened sky.
  rayquaza(vw, vh, anim) {
    const left = this.ray.phase === 0 ? vw + 40 : -280;
    const bob = div().id("hm-ray-bob").relative().child(front(this.X, "rayquaza", 64 * D));
    const el = div().id("hm-ray").absolute().top(4).left(left).child(anim ? bob.loop("top", { from: 0, to: 18, period: 1400 }) : bob);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#06101c68"),
      anim ? el.transition("left", { duration: 6500, easing: "linear" }) : el,
    ];
  }
}
