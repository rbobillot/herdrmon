// The overworld: the shown space's town, drawn from the real map.
//
//   agents     appear as Pokémon alone on walkable tiles (with sub-agents and wild encounters)
//   shells     appear as townsfolk dressed for what runs in them
//   player     one trainer (Brendan or May, with Emerald / Ruby / Sapphire colors chosen in settings).
//              Switching agents in the same town runs along walkable tiles; switching to another
//              town plays the Gen 3 Fly animation.

import { div, image } from "gpui-kit";
import { checking, focused, hc, nextCommand, openOverlay, panes, playSound, run, setAgentOrder, setShared, settings, shared, spaces, window } from "herdr";
import { D, P, STATE, txt, uiFont, uiSz, upper, clip, walker, walkerSize, icon, partnerIcon, effect, flick, koStars, renderAttack, shinySparkle, textWindow, pick, front, animOn, shouldHop, blockShown, paneMode, setPaneMode } from "./kit.js";
import { pickAttack } from "./attacks.js";
import { colorway } from "./appearance.js";
import { extractLastAgentMessage, extractShellCommandResult } from "./speech.js";
import { cast, demoTown, towns, weather, levels, speciesAt, shinyOdds, START_LEVEL } from "./model.js";
import { isShiny } from "./shiny.js";
import { monLabel } from "./editions/pokedex.js";
import { gitStore } from "./git.js";
import { bfsPath, faceToward, placeCast } from "./field.js";
import { resolveScene, resolveWorldView, resolveWorldWeather, sceneTransitionMode } from "./scenes.js";
import { planScene, sceneFrame } from "./scene-choreography.js";
import { SOOTOPOLIS_DEMO_TIMING, normalizeDemoScene, sootopolisDemoStage } from "./demo-scenes.js";

const T = 16 * D; // one map block on screen
const MSG_MS = 5000;
const SOOTOPOLIS_DEMO_KEY = "herdrmon.sootopolisDemo";
const FLY_DEST_KEY = "herdrmon.flyDestination";
const FLY_SWOOP_MS = 850;
const FLY_JUMP_MS = 300;
const FLY_DEPART_MS = 500;
const FLY_TOTAL_MS = FLY_SWOOP_MS + FLY_JUMP_MS + FLY_DEPART_MS;
const DOOR_FADE_MS = 260;
const DOOR_RUN_DELAY_MS = 120;

function playerLook() {
  const gender = shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
  const color = colorway(shared("herdrmon.trainerColor")).key;
  return {
    gender,
    color,
    walkKey: `${gender}_${color}`,
    runKey: `${gender}_run_${color}`,
    walkShoeKey: null,
    runShoeKey: null,
  };
}

export default class World {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.demoScene = this.demo ? normalizeDemoScene(pr.demoScene) : null;
    this.size = { width: 1200, height: 320 };
    this.prev = {};      // address → last status, to see tasks finish
    this.prevKind = {};  // address → last kind ("agent" | "shell"), to spot crashes
    this.msgs = [];      // { text, until }
    this.ray = null;     // Rayquaza's flight: { phase, until }
    this.wasBusy = false;
    this.visible = window()?.visible !== false;
    this.player = null;  // { spaceId, townKey, targetAddr, x, y, face, mode, path, stepMs, startedAt, tx, ty, endFace }
    this.doorFade = null; // { startedAt, until } for interior map changes
    this.animLoop = false;
    this.speech = {};    // address -> { text, status, at }
    this.speechTargets = [];
    this.speechPolling = false;
    this.shellState = {}; // address -> { sentAt, cmd, baseline, tagged, finished, finishedAt, exitCode, output, dismissed }
    this.shellPolling = false;
    this.prevShell = {}; // address -> { status, focused }
    this.shellOutcome = {}; // address -> { kind: "success" | "failure", at, fromSentAt, autoClearAt }
    this.hasWorkingShell = false;
    this.dismissedBubbles = {}; // address -> true while bubble was manually dismissed with ×
    this.lastFocusedAddr = null;
    this.replyAnchor = null;
    this.townsfolkSpace = null;
    this.prevTownsfolk = {}; // address -> { p, spot }
    this.townsfolkFlies = []; // { address, kind: "in" | "out", p, spot, startedAt }
    this.sceneResolved = { id: "town", cue: null, locationKey: null, reason: "town", participants: [], challengers: [], arbitrators: [] };
    this.scenePending = null;
    this.scenePendingN = 0;
    this.sceneStartedAt = Date.now();
    this.sceneMotionActive = false;
    this.sootopolisDemo = null;
    this.sootopolisDemoGen = 0;
    this.ignoredDemoToken = checking() ? null : (shared(SOOTOPOLIS_DEMO_KEY)?.token ?? null);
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
      // Poll last-said messages for non-idle agents only while in overworld-only mode.
      cx.timer.every(2500, (cx) => {
        if (!this.demo && !blockShown("middle") && window()?.visible !== false && this.speechTargets.length) {
          this.pollSpeech(cx);
        }
      });
      // Poll active townfolk commands quickly while running in overworld-only mode.
      cx.timer.every(450, (cx) => {
        if (!this.demo && !blockShown("middle") && window()?.visible !== false) {
          const active = Object.values(this.shellState).some((s) => !s.finished && !s.dismissed);
          if (active) this.pollShells(cx);
        }
      });
      // Animate working townfolk "..." emote bubbles and expire timed outcomes.
      cx.timer.every(420, (cx) => {
        if (this.demo || window()?.visible === false) return;
        const now = Date.now();
        const expired = Object.values(this.shellOutcome).some((o) => o?.autoClearAt && now >= o.autoClearAt);
        if (((this.hasWorkingShell || this.sceneMotionActive) && animOn("world")) || expired) cx.notify();
      });
      // herdrmon.rayquaza / herdrmon.reply (keys or herdr-app do).
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "rayquaza" && !this.ray) { this.fly(cx); cx.notify(); }
          else if (c === "sootopolis_demo") { this.startSootopolisDemo(); cx.notify(); }
          else if (c === "sootopolis_demo_stop") { this.stopSootopolisDemo(); cx.notify(); }
          else if (c === "reply") {
            const fs = focused(), allSpaces = this.demo ? [] : spaces();
            const spaceId = this.demo ? "demo" : fs?.space ?? allSpaces.find((s) => s.active)?.id;
            const list = cast(this.X, { space: spaceId, demo: this.demo, demoScene: this.demoScene });
            const target = list.find((p) => p.focused) ?? list.find((p) => p.kind === "agent") ?? list[0] ?? null;
            if (target) { this.replyAnchor = null; this.openReply(target, cx); cx.notify(); }
          }
        }
      });
    }
  }

  async pollSpeech(cx) {
    if (this.speechPolling || this.demo || checking() || blockShown("middle") || window()?.visible === false) return;
    const targets = [...this.speechTargets];
    if (!targets.length) return;
    this.speechPolling = true;
    try {
      let changed = false;
      const limit = Math.min(4, targets.length);
      let idx = 0;
      await Promise.all(Array.from({ length: limit }, async () => {
        while (idx < targets.length) {
          const { address, status } = targets[idx++];
          try {
            const r = await hc(["read", address, "--lines", "160", "--json"]);
            if (!r || r.code !== 0 || !r.stdout) continue;
            const parsed = JSON.parse(r.stdout);
            const extracted = extractLastAgentMessage(parsed?.text ?? "", { status, maxChars: 240 });
            const text = extracted || (status === "blocked" ? "Waiting for your command…" : "");
            const prev = this.speech[address];
            if (!prev || prev.text !== text || prev.status !== status) changed = true;
            this.speech[address] = { text, status, at: Date.now() };
          } catch { /* terminal may have closed */ }
        }
      }));
      if (changed && !blockShown("middle")) cx.notify();
    } finally {
      this.speechPolling = false;
    }
  }

  async pollShells(cx) {
    if (this.shellPolling || this.demo || checking() || blockShown("middle") || window()?.visible === false) return;
    const entries = Object.entries(this.shellState).filter(([, s]) => s && !s.finished && !s.dismissed);
    if (!entries.length) return;
    this.shellPolling = true;
    const SHELLS = new Set(["zsh", "bash", "sh", "dash", "ksh", "mksh", "ash", "fish", "nu", "nushell"]);
    try {
      let changed = false;
      await Promise.all(entries.map(async ([address, st]) => {
        try {
          const [gr, rr] = await Promise.all([
            hc(["get", address, "--json"]),
            hc(["read", address, "--lines", "80", "--json"]),
          ]);
          let busy = false;
          if (gr?.code === 0 && gr.stdout) {
            const info = JSON.parse(gr.stdout);
            const fg = String(info?.foreground?.name ?? "").toLowerCase();
            if (fg && !SHELLS.has(fg)) busy = true;
          }
          if (!rr || rr.code !== 0 || !rr.stdout) return;
          const afterText = JSON.parse(rr.stdout)?.text ?? "";
          const grace = Date.now() - st.sentAt < 450;
          const res = extractShellCommandResult(st.baseline, afterText, st.cmd, {
            tagged: st.tagged,
            busy: busy || grace,
            maxChars: 240,
          });
          st.idleChecks = busy || grace ? 0 : (st.idleChecks ?? 0) + 1;
          const finished = res.finished || (!busy && !grace && st.idleChecks >= 3);
          if (st.output !== res.output || st.exitCode !== res.exitCode || st.finished !== finished) {
            changed = true;
          }
          st.output = res.output;
          st.exitCode = res.exitCode;
          st.finished = finished;
          if (finished && !st.finishedAt) st.finishedAt = Date.now();
        } catch { /* terminal may have closed */ }
      }));
      if (changed && !blockShown("middle")) cx.notify();
    } finally {
      this.shellPolling = false;
    }
  }

  focusEntity(p, cx, { reopen = false } = {}) {
    cx?.stop_propagation?.();
    if (this.dismissedBubbles?.[p.address]) {
      delete this.dismissedBubbles[p.address];
      cx?.notify?.();
    }
    if (reopen && p.kind === "shell") {
      delete this.shellOutcome[p.address];
      if (this.shellState[p.address]?.finished) this.shellState[p.address].dismissed = true;
    }
    if (reopen && !this.demo && !blockShown("middle")) setPaneMode("split");
    run(p.kind === "agent" ? "agent.focus" : "pane.focus", p.kind === "agent" ? { terminal: p.address } : { pane: p.pane });
  }

  openReply(p, cx) {
    cx?.stop_propagation?.();
    if (this.dismissedBubbles) delete this.dismissedBubbles[p.address];
    const progName = typeof p.program === "string" ? p.program : (p.program?.name || p.shellBin || (p.kind === "agent" ? "Agent" : "Shell"));
    const lastSaid = p.kind === "agent" && p.status !== "idle" ? (this.speech[p.address]?.text ?? "") : "";
    const width = 420;
    const height = lastSaid ? 256 : 176;
    const b = this.replyAnchor;
    const at = b
      ? { x: Math.max(12, Math.round(b.x)), y: Math.max(12, Math.round(b.y + b.height + 6)) }
      : undefined;
    openOverlay({
      mod: "herdrmon",
      props: {
        role: "reply",
        demo: this.demo,
        edition: this.X.key,
        address: p.address,
        kind: p.kind,
        status: p.status,
        shellBin: p.shellBin,
        title: p.tabName || p.name,
        species: p.displaySpecies ?? p.species,
        level: p.level,
        progName,
        lastSaid,
      },
      kind: "popup",
      width,
      height,
      ...(at ? { at } : {}),
    });
  }

  ensureAnimTicker(cx) {
    if (this.animLoop || this.demo || checking()) return;
    this.animLoop = true;
    const step = (c) => {
      const now = Date.now();
      const playerMoving = this.player && this.player.mode !== "idle";
      const townsfolkFlying = this.townsfolkFlies.length > 0;
      const doorMoving = !!this.doorFade && now < this.doorFade.until;
      if ((!playerMoving && !townsfolkFlying && !doorMoving) || !animOn("world")) {
        if (!doorMoving) this.doorFade = null;
        this.animLoop = false;
        return;
      }
      c.notify();
      c.timer.after(33, step);
    };
    cx.timer.after(33, step);
  }

  // Levels and messages from status changes. Only the overworld writes levels, so a finished task
  // counts once however many copies are shown.
  observe(list, cx) {
    const lv = { ...levels() }, now = Date.now();
    const sfxOn = !this.demo && !checking() && shared("herdrmon.sfx") === true;
    let changed = false, sfxDone = false, sfxBlocked = false;
    for (const p of list) {
      const wasKind = this.prevKind[p.address];
      this.prevKind[p.address] = p.kind;
      if (p.kind !== "agent") {
        if (wasKind === "agent" && p.kind === "shell" && p.ko) {
          sfxBlocked = true;
          this.say(`Oh no! ${upper(p.ko.displaySpecies ?? p.ko.species)} fainted!`, now);
        }
        delete this.prev[p.address];
        continue;
      }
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

  say(text, from, extra = {}) { this.msgs.push({ text, from, until: from + MSG_MS, ...extra }); this.msgs = this.msgs.slice(-4); }

  fly(cx) {
    this.ray = { phase: 0 };
    cx.timer.after(150, (cx) => { this.ray = { phase: 1 }; cx.notify(); });
    cx.timer.after(7000, (cx) => { this.ray = null; cx.notify(); });
    this.say("RAYQUAZA flew across the sky. The weather cleared!", Date.now());
  }

  startSootopolisDemo() {
    const cur = shared(SOOTOPOLIS_DEMO_KEY);
    const restorePaneMode = cur?.restorePaneMode ?? (!blockShown("world") && paneMode() === "maximized" ? "maximized" : null);
    if (!blockShown("world") && paneMode() === "maximized") setPaneMode("split");
    setShared(SOOTOPOLIS_DEMO_KEY, {
      action: "play",
      token: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      restorePaneMode,
    });
  }

  stopSootopolisDemo({ writeShared = true } = {}) {
    const restore = this.sootopolisDemo?.restorePaneMode ?? shared(SOOTOPOLIS_DEMO_KEY)?.restorePaneMode ?? null;
    this.sootopolisDemoGen++;
    this.sootopolisDemo = null;
    this.msgs = this.msgs.filter((m) => !m.demo);
    if (writeShared && shared(SOOTOPOLIS_DEMO_KEY)) setShared(SOOTOPOLIS_DEMO_KEY, null);
    if (restore) setPaneMode(restore);
  }

  syncSootopolisDemo(cx, now, animated) {
    const cmd = shared(SOOTOPOLIS_DEMO_KEY);
    if (!cmd || cmd.action !== "play") {
      if (this.sootopolisDemo) this.stopSootopolisDemo({ writeShared: false });
      return null;
    }
    if (cmd.token === this.ignoredDemoToken) return null;
    if (!this.sootopolisDemo || this.sootopolisDemo.token !== cmd.token) {
      const gen = ++this.sootopolisDemoGen;
      this.msgs = this.msgs.filter((m) => !m.demo);
      this.sootopolisDemo = {
        token: cmd.token,
        startedAt: now,
        gen,
        restorePaneMode: cmd.restorePaneMode ?? null,
        rayAnnounced: false,
      };
      this.say("A clash of titans awakens in Sootopolis!", now, { demo: true });
      if (animated) {
        const tickStep = (c) => {
          if (this.sootopolisDemo?.gen !== gen) return;
          c.notify();
          c.timer.after(210, tickStep);
        };
        cx.timer.after(210, tickStep);
      } else {
        cx.timer.after(SOOTOPOLIS_DEMO_TIMING.reducedDuelMs, (c) => {
          if (this.sootopolisDemo?.gen === gen) c.notify();
        });
        cx.timer.after(SOOTOPOLIS_DEMO_TIMING.reducedTotalMs + 20, (c) => {
          if (this.sootopolisDemo?.gen !== gen) return;
          this.stopSootopolisDemo({ writeShared: true });
          c.notify();
        });
      }
    }
    const stage = sootopolisDemoStage({ elapsedMs: now - this.sootopolisDemo.startedAt, animated });
    if (stage.finished) {
      this.stopSootopolisDemo({ writeShared: true });
      return null;
    }
    if (stage.phase === "ray" && !this.sootopolisDemo.rayAnnounced) {
      this.sootopolisDemo.rayAnnounced = true;
      this.msgs = this.msgs.filter((m) => !m.demo);
      this.say("RAYQUAZA descended from the sky! The weather cleared!", now, { demo: true });
    }
    return stage;
  }

  renderSootopolisDemo({ X, town, frame, focusedPerson, anim, now, cx }) {
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;
    const baseAt = frame.cameraTile ?? { x: 31, y: 41 };
    const at = { x: baseAt.x, y: baseAt.y + 1.5 };
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    const look = focusedPerson ? playerLook() : null;
    const playerState = frame.player?.anchor ? {
      x: frame.player.anchor.x,
      y: frame.player.anchor.y,
      face: frame.player.face ?? "down",
      mode: "idle",
      surf: frame.player.terrain === "water",
    } : null;
    const drawList = frame.actors.filter((a) => !a.hidden).map((sceneActor) => ({ kind: "scene-actor", y: sceneActor.anchor.y, sceneActor }));
    if (playerState && focusedPerson && !frame.playerHidden) {
      drawList.push({ kind: "player", y: playerState.y, p: focusedPerson, ps: playerState, look });
    }
    drawList.sort((a, b) => a.y - b.y);
    const mapEl = div().id("hm-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(drawList.map((item) => item.kind === "player"
        ? this.renderPlayer(item.p, item.ps, item.look, anim)
        : this.renderSceneActor(item.sceneActor, anim)))
      .children(this.renderSceneEffects(frame, anim));
    const msg = this.msgs.find((m) => m.demo && m.from <= now && m.until > now);
    const ui = uiFont();
    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, c) => { this.size = size; c.notify(); })
      .child(mapEl)
      .when(frame.weather === "rain", (e) => e.children(this.rain(vw, vh, anim, false)))
      .child(div().id("hm-sootopolis-demo-badge").absolute().left(10).top(10).px(8).py(4).bg("#000000c0").border(2).border_color(P.gold)
        .child(txt("SOOTOPOLIS · LEGENDS (DEMO)", { size: 13, color: P.paper, shadow: P.line })))
      .child(div().id("hm-sootopolis-demo-controls").absolute().right(10).top(10).flex().items_center().gap(6)
        .child(div().id("hm-sootopolis-demo-replay").px(8).py(3).rounded(3).bg(P.seaLo).border(2).border_color(P.gold).cursor_pointer()
          .hover((s) => s.bg(P.seaHi))
          .on_mouse_down("left", (_e, c) => c.stop_propagation())
          .on_click((_e, c) => { this.startSootopolisDemo(); c.notify(); })
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("Replay")))
        .child(div().id("hm-sootopolis-demo-exit").px(8).py(3).rounded(3).bg(P.blocked).border(2).border_color(P.line).cursor_pointer()
          .hover((s) => s.bg("#e84838"))
          .on_mouse_down("left", (_e, c) => c.stop_propagation())
          .on_click((_e, c) => { this.stopSootopolisDemo({ writeShared: true }); c.notify(); })
          .child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.paper).child("Exit"))))
      .when(!!msg, (e) => e.child(div().absolute().left(8).right(8).bottom(8).child(
        textWindow(X, this.frameN(), txt(msg.text, { size: 16 }).whitespace_normal()))));
  }

  close() {
    this.unsub?.();
    this.sootopolisDemoGen++;
    this.sootopolisDemo = null;
    if (!checking() && shared(SOOTOPOLIS_DEMO_KEY)) setShared(SOOTOPOLIS_DEMO_KEY, null);
  }

  // Computes player travel: Run on one map, Fly between outdoor maps, and enter interiors without Fly.
  syncPlayer(spaceId, townKey, interior, walkSet, entityTiles, target, targetSpot, anim, now, cx, {
    entrance = null,
    endFace: forcedEndFace = null,
  } = {}) {
    const mapState = { spaceId, townKey, interior: !!interior };
    if (!target || !targetSpot) {
      if (spaceId) {
        this.player = { ...mapState, targetAddr: null, mode: "idle", x: 0, y: 0, tx: 0, ty: 0, face: "down", endFace: "down", path: null, stepMs: 125, startedAt: now };
      }
      return null;
    }

    const { x: tx, y: ty } = targetSpot.trainerSpot;
    const endFace = forcedEndFace ?? faceToward(tx, ty, targetSpot.x, targetSpot.y);

    if (this.demo || checking() || !anim || !this.player) {
      this.player = { ...mapState, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty, face: endFace, endFace, path: null, stepMs: 125, startedAt: now };
      return { x: tx, y: ty, face: endFace, mode: "idle", progress: 0 };
    }

    // Advance current running / flying position before evaluating any target change.
    const cur = this.playerPos(now);
    const sameMap = this.player.spaceId === spaceId && this.player.townKey === townKey;
    const targetChanged = this.player.tx !== tx || this.player.ty !== ty || this.player.targetAddr !== target.address || !sameMap;

    if (targetChanged) {
      if (!sameMap) {
        const transition = sceneTransitionMode(
          { spaceId: this.player.spaceId, mapKey: this.player.townKey, interior: this.player.interior },
          { spaceId, mapKey: townKey, interior },
        );
        if (transition === "fly") {
          this.doorFade = null;
          this.player = { ...mapState, targetAddr: target.address, mode: "fly", x: tx, y: ty, tx, ty, face: "left", endFace, path: null, stepMs: 125, startedAt: now };
          this.ensureAnimTicker(cx);
        } else {
          this.doorFade = { startedAt: now, until: now + DOOR_FADE_MS };
          const ex = Number(entrance?.x), ey = Number(entrance?.y);
          const path = interior && Number.isFinite(ex) && Number.isFinite(ey)
            ? (bfsPath(walkSet, ex, ey, tx, ty, entityTiles) ?? bfsPath(walkSet, ex, ey, tx, ty))
            : null;
          if (path && path.length > 1) {
            const steps = path.length - 1;
            const stepMs = Math.max(55, Math.min(95, Math.round(760 / steps)));
            const face = faceToward(path[0][0], path[0][1], path[1][0], path[1][1]);
            this.player = {
              ...mapState,
              targetAddr: target.address,
              mode: "run",
              x: ex,
              y: ey,
              tx,
              ty,
              face,
              endFace,
              path,
              stepMs,
              delayMs: DOOR_RUN_DELAY_MS,
              startedAt: now,
            };
          } else {
            this.player = { ...mapState, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty, face: endFace, endFace, path: null, stepMs: 125, startedAt: now };
          }
          this.ensureAnimTicker(cx);
        }
      } else {
        const sx = Math.round(cur.x), sy = Math.round(cur.y);
        const path = bfsPath(walkSet, sx, sy, tx, ty, entityTiles) ?? bfsPath(walkSet, sx, sy, tx, ty);
        if (path && path.length > 1) {
          const steps = path.length - 1;
          const stepMs = steps > 16 ? Math.max(70, Math.round(2000 / steps)) : 125;
          const f0 = faceToward(path[0][0], path[0][1], path[1][0], path[1][1]);
          this.player = { ...mapState, targetAddr: target.address, mode: "run", x: sx, y: sy, tx, ty, face: f0, endFace, path, stepMs, startedAt: now };
          this.ensureAnimTicker(cx);
        } else if (sx !== tx || sy !== ty) {
          const mode = interior ? "idle" : "fly";
          this.player = { ...mapState, targetAddr: target.address, mode, x: tx, y: ty, tx, ty, face: mode === "fly" ? "left" : endFace, endFace, path: null, stepMs: 125, startedAt: now };
          if (mode === "fly") this.ensureAnimTicker(cx);
        } else {
          this.player = { ...mapState, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty, face: endFace, endFace, path: null, stepMs: 125, startedAt: now };
        }
      }
    }

    return this.playerPos(now);
  }

  playerPos(now) {
    const p = this.player;
    if (!p) return null;
    if (p.mode === "run" && p.path && p.path.length > 1) {
      const elapsed = Math.max(0, now - p.startedAt - (p.delayMs ?? 0));
      const total = (p.path.length - 1) * p.stepMs;
      if (now - p.startedAt >= total + (p.delayMs ?? 0)) {
        p.mode = "idle";
        p.x = p.tx; p.y = p.ty; p.face = p.endFace; p.path = null;
        return { x: p.tx, y: p.ty, face: p.endFace, mode: "idle", progress: 0 };
      }
      const f = elapsed / p.stepMs;
      const idx = Math.min(p.path.length - 2, Math.floor(f));
      const frac = f - idx;
      const [x0, y0] = p.path[idx], [x1, y1] = p.path[idx + 1];
      p.x = x0 + (x1 - x0) * frac;
      p.y = y0 + (y1 - y0) * frac;
      p.face = faceToward(x0, y0, x1, y1);
      return { x: p.x, y: p.y, face: p.face, mode: "run", progress: elapsed / total };
    }
    if (p.mode === "fly") {
      const elapsed = now - p.startedAt;
      if (elapsed >= FLY_TOTAL_MS) {
        p.mode = "idle";
        p.x = p.tx; p.y = p.ty; p.face = p.endFace;
        return { x: p.tx, y: p.ty, face: p.endFace, mode: "idle", progress: 0 };
      }
      return { x: p.tx, y: p.ty, face: p.endFace, mode: "fly", elapsed };
    }
    return { x: p.x, y: p.y, face: p.face, mode: "idle", progress: 0 };
  }

  // Tracks townsfolk appearing or leaving in the active space and starts Gen 3 Fly-In / Fly-Out animations.
  syncTownsfolkFlies(spaceId, list, spots, anim, now, cx) {
    const curShells = {};
    for (const p of list) {
      if (p.kind === "shell" && spots[p.address]) {
        curShells[p.address] = { p, spot: spots[p.address] };
      }
    }

    if (this.demo || checking() || !anim || !spaceId) {
      this.townsfolkSpace = spaceId ?? null;
      this.prevTownsfolk = curShells;
      this.townsfolkFlies = [];
      return [];
    }

    if (this.townsfolkSpace !== spaceId) {
      this.townsfolkSpace = spaceId;
      this.prevTownsfolk = curShells;
      this.townsfolkFlies = [];
      return [];
    }

    const active = this.townsfolkFlies.filter((f) => now - f.startedAt < FLY_TOTAL_MS);
    const byAddr = new Map(active.map((f) => [f.address, f]));

    for (const [addr, cur] of Object.entries(curShells)) {
      if (!this.prevTownsfolk[addr]) {
        byAddr.set(addr, { address: addr, kind: "in", p: cur.p, spot: cur.spot, startedAt: now });
      } else {
        const existing = byAddr.get(addr);
        if (existing && existing.kind === "in") {
          existing.p = cur.p;
          existing.spot = cur.spot;
        }
      }
    }

    for (const [addr, prev] of Object.entries(this.prevTownsfolk)) {
      if (!curShells[addr]) {
        byAddr.set(addr, { address: addr, kind: "out", p: prev.p, spot: prev.spot, startedAt: now });
      }
    }

    this.prevTownsfolk = curShells;
    this.townsfolkFlies = [...byAddr.values()];
    if (this.townsfolkFlies.length) this.ensureAnimTicker(cx);
    return this.townsfolkFlies;
  }

  stableScene(next, cx) {
    if (this.demo || next.source === "fly" || this.sceneResolved.source === "fly") {
      if (next.id !== this.sceneResolved.id) this.sceneStartedAt = Date.now();
      this.sceneResolved = next;
      this.scenePending = null;
      return next;
    }
    if (next.id === this.sceneResolved.id) {
      this.sceneResolved = next;
      this.scenePending = null;
      return this.sceneResolved;
    }
    if (this.scenePending?.id === next.id) {
      this.scenePending.resolved = next;
    } else {
      const token = ++this.scenePendingN;
      this.scenePending = { id: next.id, resolved: next, token };
      cx.timer.after(300, (c) => {
        if (this.scenePending?.token !== token) return;
        this.sceneResolved = this.scenePending.resolved;
        this.sceneStartedAt = Date.now();
        this.scenePending = null;
        c.notify();
      });
    }
    return this.sceneResolved;
  }

  render(cx) {
    const X = this.X;
    if (checking()) {
      const town = X.art.towns[X.towns[0].key];
      return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
        .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(town.w * T).h(town.h * T))
        .child(div().id("hm-check-world-cast").absolute().left(24).top(24).px(8).py(5).bg(P.sea).border(2).border_color(P.gold)
          .child(txt("TRAINER + TREECKO", { size: 13, color: P.paper, shadow: P.line })));
    }
    const now = Date.now(), rayAnim = animOn("world");
    const demoStage = !checking() ? this.syncSootopolisDemo(cx, now, rayAnim) : null;
    if (demoStage) {
      const demoCastList = cast(X, { demo: true, demoScene: "legends" });
      const demoResolved = resolveScene(demoCastList, { focusedAddress: demoCastList[0]?.address ?? null });
      const demoTownMap = X.art.locations?.legends;
      const demoFocused = demoCastList[0] ?? null;
      const demoPlan = demoTownMap ? planScene({ resolved: demoResolved, map: demoTownMap, focusedPerson: demoFocused, townInfo: demoTown(X) }) : null;
      const demoFrame = demoPlan ? sceneFrame(demoPlan, demoStage.tick, rayAnim, { forceRay: demoStage.forceRay }) : null;
      if (demoTownMap && demoFrame) {
        return this.renderSootopolisDemo({
          X, town: demoTownMap, frame: demoFrame, focusedPerson: demoFocused, anim: rayAnim, now, cx,
        });
      }
    }
    const fs = focused(), allSpaces = this.demo ? [] : spaces(), ps = this.demo ? [] : panes();
    const spaceId = this.demo ? "demo" : fs?.space ?? allSpaces.find((s) => s.active)?.id;
    const rawFlyDest = this.demo ? null : shared(FLY_DEST_KEY);
    if (rawFlyDest?.spaceId && spaceId && rawFlyDest.spaceId !== spaceId) {
      setShared(FLY_DEST_KEY, null);
    }
    const flyDest = rawFlyDest?.spaceId && spaceId && rawFlyDest.spaceId !== spaceId ? null : rawFlyDest;
    const localList = cast(X, { space: spaceId, demo: this.demo, demoScene: this.demoScene });
    const regionList = this.demo ? localList : cast(X);
    this.observe(localList, cx);
    if (!this.demo) setAgentOrder(localList.filter((p) => p.kind === "agent").map((p) => p.address));
    const assignedTowns = this.demo ? {} : towns(X, allSpaces, gitStore.snapshot(), ps);
    const townInfo = this.demo ? demoTown(X) : (assignedTowns[spaceId] ?? X.towns[0]);
    const focusedAddress = localList.find((person) => person.focused)?.address ?? fs?.terminal ?? null;
    const nextResolved = resolveWorldView({ regionCast: regionList, focusedAddress, spaceId, flyDestination: flyDest });
    let resolved = this.stableScene(nextResolved, cx);
    let sceneId = resolved.id;
    let ambientSootopolis = !!resolved.ambientSootopolis;
    let locationKey = resolved.locationKey ?? (sceneId === "route" ? "route117" : sceneId);
    let locationInfo = sceneId === "town" ? null : X.locations?.find((location) => location.key === locationKey);
    let sceneMap = locationInfo ? X.art.locations?.[locationInfo.key] : null;
    let town = sceneMap ?? X.art.towns[townInfo.key];
    let mapKey = sceneMap ? locationInfo.key : townInfo.key;
    let interior = !!(sceneMap && locationInfo?.interior);
    const focusedPerson = resolved.focusedRoot
      ? regionList.find((person) => person.address === resolved.focusedRoot) ?? null
      : resolved.participants?.[0]?.person
        ?? regionList.find((person) => person.address === focusedAddress)
        ?? null;
    const sceneTownInfo = focusedPerson?.space ? (assignedTowns[focusedPerson.space] ?? townInfo) : townInfo;
    const choreographed = !ambientSootopolis && town.scene?.choreography === true;
    let scenePlan = choreographed
      ? planScene({ resolved, map: town, focusedPerson, townInfo: sceneTownInfo })
      : null;
    // Required scripted casts fail closed to the assigned town; no participant is duplicated or dropped.
    if (choreographed && !scenePlan) {
      resolved = { id: "town", cue: null, locationKey: null, reason: "fallback", participants: [], challengers: [], arbitrators: [], ambientSootopolis: false };
      sceneId = "town";
      ambientSootopolis = false;
      locationKey = null;
      locationInfo = null;
      sceneMap = null;
      town = X.art.towns[townInfo.key];
      mapKey = townInfo.key;
      interior = false;
    }
    const activityList = focusedPerson ? [focusedPerson] : [];
    const requestedList = scenePlan
      ? []
      : (sceneId === "town" || ambientSootopolis) ? localList : activityList;
    const placed = scenePlan
      ? { out: {}, walkSet: new Set((town.walk ?? []).map(([x, y]) => `${x},${y}`)), entityTiles: new Set(scenePlan.entityTiles) }
      : this.demo
        ? (this._demoPlaced ??= placeCast(requestedList, town, "", { demo: true }))
        : placeCast(requestedList, town, townInfo.linked ? spaceId : "");
    const { out: spots, walkSet, entityTiles } = placed;
    const list = requestedList.filter((person) => spots[person.address]);
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;

    const w = weather(regionList), anim = rayAnim && !this.ray;
    const sceneTick = Math.floor(Math.max(0, now - this.sceneStartedAt) / 420);
    const frame = scenePlan ? sceneFrame(scenePlan, sceneTick, anim) : null;
    this.sceneMotionActive = !!scenePlan?.motionActive;
    const target = scenePlan
      ? focusedPerson
      : list.find((p) => p.focused) ?? list.find((p) => p.kind === "agent") ?? list[0] ?? null;
    const look = target ? playerLook() : null;
    const rawTargetSpot = frame?.player?.anchor
      ? {
          x: frame.player.anchor.x,
          y: frame.player.anchor.y,
          trainerSpot: frame.player.anchor,
        }
      : target ? spots[target.address] : null;
    const allowEncounters = frame?.allowEncounters ?? town.scene?.allowEncounters ?? true;
    const targetSpot = target && rawTargetSpot && target.kind === "agent" && rawTargetSpot.encounterActive && allowEncounters
      ? { ...rawTargetSpot, trainerSpot: rawTargetSpot.battleTrainerSpot ?? rawTargetSpot.trainerSpot }
      : rawTargetSpot;
    const playerState = this.syncPlayer(
      spaceId,
      mapKey,
      interior,
      walkSet,
      entityTiles,
      target,
      targetSpot,
      anim,
      now,
      cx,
      {
        entrance: scenePlan?.entrance ?? town.scene?.anchors?.entrance ?? null,
        endFace: frame?.player?.face ?? null,
      },
    );
    if (playerState && frame?.player?.terrain === "water") playerState.surf = true;
    const townsfolkFlies = frame
      ? []
      : this.syncTownsfolkFlies(`${spaceId}:${mapKey}`, list, spots, rayAnim, now, cx);
    const flyingInAddrs = new Set(townsfolkFlies.filter((f) => f.kind === "in").map((f) => f.address));

    // Camera: on the focused person (or target), else the middle of the town; never past the map's edge.
    const me = target;
    const [ox, oy, tw, th] = town.town;
    const at = frame && playerState?.mode === "run" ? playerState
      : frame?.cameraTile
      ?? (this.demo ? { x: 33, y: 20 } : (me && spots[me.address]) ? spots[me.address] : { x: ox + tw / 2, y: oy + th / 2 });
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    const msg = this.msgs.find((m) => m.from <= now && m.until > now);

    const overworldOnly = !checking() && !blockShown("middle");
    const focusedAddr = list.find((p) => p.focused)?.address ?? null;
    if (this.lastFocusedAddr && this.lastFocusedAddr !== focusedAddr) {
      delete this.dismissedBubbles[this.lastFocusedAddr];
    }
    this.lastFocusedAddr = focusedAddr;
    if (overworldOnly && this.demo && !frame) {
      this.speechTargets = [];
      if (!this._demoSpeechSeeded) {
        this._demoSpeechSeeded = true;
        this.speech.demo0 = { text: "Updated src/auth/login.ts to keep session cookie on token refresh.\nRunning: npm test -- auth/login.test.ts", status: "working", at: now };
        this.speech.demo1 = { text: "Apply migration 014_add_sessions.sql to local dev DB? (y/n)", status: "blocked", at: now };
        this.speech.demo2 = { text: "Documented OAuth2 refresh flow in docs/auth.md.", status: "done", at: now };
        this.shellState.demo4 = { sentAt: now, cmd: "cargo test --workspace", baseline: "", tagged: true, finished: false, finishedAt: null, exitCode: null, output: "test auth::session_refresh ... ok\nRunning 18 integration tests…", dismissed: false };
        this.shellState.demo5 = { sentAt: now - 4000, cmd: "git status -sb", baseline: "", tagged: true, finished: true, finishedAt: now, exitCode: 0, output: "## main...origin/main\n M mods/herdrmon/world.js", dismissed: false };
        this.shellOutcome.demo5 = { kind: "success", at: now, fromSentAt: now - 4000, autoClearAt: null };
      }
    } else if (overworldOnly && !frame) {
      const targets = list.filter((p) => p.kind === "agent" && p.status !== "idle").map((p) => ({ address: p.address, status: p.status }));
      this.speechTargets = targets;
      const stale = targets.some(({ address, status }) => {
        const s = this.speech[address];
        return !s || s.status !== status || now - s.at > 2500;
      });
      if (stale && !this.speechPolling && window()?.visible !== false) {
        cx.spawn(async (c) => this.pollSpeech(c));
      }
      const rawRuns = shared("herdrmon.shellRuns");
      if (rawRuns && typeof rawRuns === "object" && !Array.isArray(rawRuns)) {
        let hasNewShell = false;
        for (const p of list) {
          if (p.kind !== "shell") continue;
          const sr = rawRuns[p.address];
          if (!sr || !sr.sentAt) continue;
          const cur = this.shellState[p.address];
          if (!cur || cur.sentAt < sr.sentAt) {
            this.shellState[p.address] = {
              sentAt: sr.sentAt,
              cmd: sr.cmd,
              baseline: sr.baseline ?? "",
              tagged: !!sr.tagged,
              finished: false,
              finishedAt: null,
              exitCode: null,
              output: "",
              dismissed: false,
            };
            delete this.dismissedBubbles[p.address];
            hasNewShell = true;
          }
        }
        if (hasNewShell && !this.shellPolling && window()?.visible !== false) {
          cx.spawn(async (c) => this.pollShells(c));
        }
      }
    } else {
      this.speechTargets = [];
    }
    if (this.demo && overworldOnly && !frame) {
      this.hasWorkingShell = list.some((p) => p.kind === "shell" && p.status === "working");
    } else if (!this.demo && !checking() && !frame) {
      this.syncShellStatus(list, overworldOnly, now);
    } else if (this.demo && !checking()) {
      this.hasWorkingShell = list.some((p) => p.kind === "shell" && p.status === "working");
    } else if (frame) {
      this.hasWorkingShell = false;
    }

    // Entities sort by their feet so lower ones draw in front; flying trainer & townsfolk render above ground entities.
    const drawList = frame
      ? frame.actors.filter((sceneActor) => !sceneActor.hidden)
        .map((sceneActor) => ({ kind: "scene-actor", y: sceneActor.anchor.y, sceneActor }))
      : list
        .filter((p) => !(p.kind === "shell" && flyingInAddrs.has(p.address)))
        .map((p) => ({ kind: p.kind, y: spots[p.address].y, p }));
    if (playerState && target && playerState.mode !== "fly" && !frame?.playerHidden) {
      drawList.push({ kind: "player", y: playerState.y, p: target, ps: playerState, look });
    }
    drawList.sort((a, b) => a.y - b.y);

    const groundedPlayer = playerState && playerState.mode !== "fly" ? playerState : null;
    const mapEl = div().id("hm-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(drawList.map((item) => item.kind === "player"
        ? this.renderPlayer(item.p, item.ps, item.look, anim)
        : item.kind === "scene-actor"
          ? this.renderSceneActor(item.sceneActor, anim)
          : this.person(item.p, spots[item.p.address], anim, target?.address === item.p.address && playerState?.mode === "idle", groundedPlayer, now, allowEncounters)))
      .when(!!frame, (e) => e.children(this.renderSceneEffects(frame, anim)))
      .when(townsfolkFlies.length > 0, (e) => e.children(townsfolkFlies.flatMap((f) => this.renderTownspersonFly(f, now))))
      .when(!!(playerState && target && playerState.mode === "fly"), (e) => e.children(this.renderFly(target, playerState, look)))
      .when(overworldOnly && !frame, (e) => e.children(this.renderSpeechBubbles(list, spots, camX, camY, vw, vh, anim, now, cx)));

    const worldWeather = resolveWorldWeather(w, { ambientSootopolis, frame, interior, sceneMap: !!sceneMap });
    const weatherAllowed = worldWeather.allowed;
    const doorOpacity = this.doorFade && now < this.doorFade.until
      ? Math.max(0, Math.min(0.94, ((this.doorFade.until - now) / DOOR_FADE_MS) * 0.94))
      : 0;
    const sceneLabel = ambientSootopolis ? "SOOTOPOLIS CITY" : locationInfo?.name;
    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(anim ? mapEl.transition("left", { duration: 700, easing: "ease-out" }).transition("top", { duration: 700, easing: "ease-out" }) : mapEl)
      .when(!!sceneMap && !!sceneLabel, (e) => e.child(div().absolute().left(10).top(10).px(8).py(4).bg("#000000b0").border(2).border_color(P.gold)
        .child(txt(sceneLabel, { size: 13, color: P.paper, shadow: P.line }))))
      .when(frame?.weather === "rain", (e) => e.children(this.rain(vw, vh, anim, false)))
      .when(weatherAllowed && worldWeather.kind === "drought", (e) => e.children(this.drought(vw, vh, anim)))
      .when(weatherAllowed && worldWeather.kind === "rain", (e) => e.children(this.rain(vw, vh, anim)))
      .when(weatherAllowed && !!this.ray, (e) => e.children(this.rayquaza(vw, vh, rayAnim)))
      .when(doorOpacity > 0, (e) => e.child(div().id("hm-door-fade").absolute().left(0).right(0).top(0).bottom(0)
        .bg(P.line).opacity(doorOpacity)))
      .when(!!msg, (e) => e.child(div().absolute().left(8).right(8).bottom(8).child(
        textWindow(X, this.frameN(), txt(msg.text, { size: 16 }).whitespace_normal()))));
  }

  syncShellStatus(list, overworldOnly, now) {
    const alive = new Set();
    let workingCount = 0;
    for (const p of list) {
      if (p.kind !== "shell") continue;
      alive.add(p.address);
      const sr = overworldOnly ? this.shellState[p.address] : null;
      const prev = this.prevShell[p.address];
      const isWorking = p.status === "working" || !!(sr && !sr.finished && !sr.dismissed);
      if (isWorking) {
        workingCount++;
        delete this.shellOutcome[p.address];
      } else if (sr && sr.finished && !sr.dismissed) {
        const kind = sr.exitCode != null && sr.exitCode !== 0 ? "failure" : "success";
        if (!this.shellOutcome[p.address] || this.shellOutcome[p.address].fromSentAt !== sr.sentAt) {
          this.shellOutcome[p.address] = {
            kind,
            at: sr.finishedAt ?? now,
            fromSentAt: sr.sentAt,
            autoClearAt: now + 45000,
          };
        }
      } else if (prev && prev.status === "working") {
        this.shellOutcome[p.address] = {
          kind: "success",
          at: now,
          fromSentAt: null,
          autoClearAt: p.focused && !overworldOnly ? now + 4000 : now + 45000,
        };
      }

      const out = this.shellOutcome[p.address];
      if (out && ((!prev?.focused && p.focused) || (out.autoClearAt && now >= out.autoClearAt))) {
        delete this.shellOutcome[p.address];
        if (this.shellState[p.address]?.finished) this.shellState[p.address].dismissed = true;
      }

      this.prevShell[p.address] = { status: isWorking ? "working" : "idle", focused: !!p.focused };
    }
    for (const addr of Object.keys(this.prevShell)) {
      if (!alive.has(addr)) {
        delete this.prevShell[addr];
        delete this.shellOutcome[addr];
      }
    }
    this.hasWorkingShell = workingCount > 0;
  }

  frameN() { return this.X.frameN?.() ?? 1; }

  renderSpeechBubbles(list, spots, camX, camY, vw, vh, anim = true, now = Date.now(), cx = null) {
    const shellRunFor = (p) => {
      if (p.kind !== "shell") return null;
      const st = this.shellState[p.address];
      if (!st || st.dismissed) return null;
      if (st.finished && st.finishedAt && now - st.finishedAt > 45000 && !p.focused) return null;
      return st;
    };
    const speakers = list.filter((p) => {
      if (p.kind === "agent" && p.status !== "idle") return !!this.speech[p.address]?.text;
      if (p.kind === "shell") {
        const sr = shellRunFor(p);
        if ((sr && !sr.finished) || p.status === "working") {
          delete this.dismissedBubbles[p.address];
          return true;
        }
        if (this.dismissedBubbles[p.address]) return false;
        return !!p.focused || !!sr;
      }
      if (this.dismissedBubbles[p.address]) return false;
      return !!p.focused;
    });
    if (!speakers.length) return [];
    const ui = uiFont();
    const baseBw = Math.min(340, Math.max(240, Math.round(vw * 0.3)));
    const placed = [];
    const monBoxes = speakers.map((p) => {
      const s = spots[p.address];
      return {
        x: s.x * T + (T - 32 * D) / 2,
        y: (s.y + 1) * T - 32 * D + 4,
        w: 32 * D,
        h: 32 * D,
      };
    });

    const overlapArea = (a, b) => {
      const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
      const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      return ox * oy;
    };

    return speakers.map((p) => {
      const s = spots[p.address];
      const isAgentSpeech = p.kind === "agent" && p.status !== "idle";
      const sr = shellRunFor(p);
      const shellRunning = p.kind === "shell" && ((sr && !sr.finished) || (!sr && p.status === "working"));
      const shellFinished = !!(sr && sr.finished);
      const hasShellContent = shellRunning || shellFinished;
      const text = isAgentSpeech
        ? this.speech[p.address].text
        : (sr ? (sr.output || (sr.finished ? (sr.exitCode === 0 ? "(no output)" : "(command failed)") : "Running command…")) : "");
      const wide = isAgentSpeech || hasShellContent;
      const bw = wide ? baseBw : Math.min(236, baseBw);
      const charsPerLine = Math.max(24, Math.floor((bw - 20) / (uiSz(12.5) * 0.56)));
      const px = s.x * T + (T - 32 * D) / 2;
      const py = (s.y + 1) * T - 32 * D + 4;
      const lines = text ? text.split("\n") : [];
      const wrappedCount = lines.reduce((acc, l) => acc + Math.max(1, Math.ceil(l.length / charsPerLine)), 0);
      const visLines = wide ? Math.min(5, Math.max(1, wrappedCount)) + (sr?.cmd ? 1 : 0) : 1;
      const bh = 28 + visLines * Math.round(uiSz(12.5) * 1.38) + (shellRunning ? 40 : 34);

      const minX = Math.round(camX + 8);
      const maxX = Math.max(minX, Math.round(camX + vw - bw - 8));
      const minY = Math.round(camY + 8);
      const maxY = Math.max(minY, Math.round(camY + vh - bh - 8));
      const clampX = (x) => Math.max(minX, Math.min(maxX, Math.round(x)));
      const clampY = (y) => Math.max(minY, Math.min(maxY, Math.round(y)));

      const cands = [
        { x: clampX(px + 32 - bw / 2), y: clampY(py - bh - 16), tail: "bottom" },
        { x: clampX(px + 32 - bw / 2), y: clampY(py + 74), tail: "top" },
        { x: clampX(px + 54), y: clampY(py - bh - 10), tail: "bottom" },
        { x: clampX(px + 10 - bw), y: clampY(py - bh - 10), tail: "bottom" },
        { x: clampX(px + 72), y: clampY(py - Math.round(bh / 2) + 20), tail: "none" },
        { x: clampX(px - bw - 12), y: clampY(py - Math.round(bh / 2) + 20), tail: "none" },
      ];

      let best = cands[0], bestScore = Infinity;
      for (const c of cands) {
        const box = { x: c.x - 4, y: c.y - 4, w: bw + 8, h: bh + 8 };
        let score = 0;
        for (const prev of placed) score += overlapArea(box, prev) * 4;
        for (const mb of monBoxes) score += overlapArea({ x: c.x, y: c.y, w: bw, h: bh }, mb);
        if (score === 0) { best = c; break; }
        if (score < bestScore) { bestScore = score; best = c; }
      }
      placed.push({ x: best.x - 4, y: best.y - 4, w: bw + 8, h: bh + 8 });

      const progName = typeof p.program === "string" ? p.program : (p.program?.name || p.shellBin || (p.kind === "agent" ? "Agent" : "Shell"));
      let st = p.kind === "agent" ? (STATE[p.status] ?? STATE.idle) : { word: progName, color: P.seaHi };
      let borderColor = P.line;
      let headerBg = P.cream;
      let badgeFg = p.kind === "agent" ? P.line : P.paper;
      if (shellRunning) {
        st = { word: "Running", color: P.gold };
        borderColor = P.line;
        headerBg = "#fbf4d4";
        badgeFg = P.line;
      } else if (shellFinished && sr.exitCode === 0) {
        st = { word: "✓ exit 0", color: P.working };
        borderColor = "#248a4e";
        headerBg = "#d8f5e3";
        badgeFg = P.line;
      } else if (shellFinished && sr.exitCode != null) {
        st = { word: `✕ exit ${sr.exitCode}`, color: P.blocked };
        borderColor = "#c83828";
        headerBg = "#fde0dc";
        badgeFg = P.paper;
      } else if (shellFinished) {
        st = { word: "Done", color: P.seaHi };
        borderColor = P.sea;
        headerBg = "#dcebfa";
        badgeFg = P.paper;
      }

      const monTitle = p.kind === "agent" ? `${p.displaySpecies ?? p.species} Lv ${p.level}` : (p.cwd ? p.cwd.split("/").filter(Boolean).pop() : "Terminal");
      const subtitle = p.kind === "agent" ? `${monTitle} · ${progName}` : `${progName} · ${monTitle}`;
      const tailX = Math.max(16, Math.min(bw - 28, Math.round(px + 32 - best.x - 6)));
      const showBottomTail = best.tail === "bottom" && best.y + bh <= py + 6;
      const showTopTail = best.tail === "top" && best.y >= py + 48;
      const barSpan = Math.max(48, Math.round(bw * 0.32));
      const runnerBar = div().id(`hm-${p.address}-runbar`).relative().w_full().h(4).bg(P.seaLo).overflow_hidden()
        .child(anim
          ? div().absolute().top(0).bottom(0).w(barSpan).bg(P.working).loop("left", { from: -barSpan, to: bw, period: 900, easing: "linear" })
          : div().w(barSpan).h_full().bg(P.working));

      return div().id(`hm-${p.address}-speech`).absolute().left(best.x).top(best.y).w(bw)
        .cursor_pointer().on_click((_e, c) => this.focusEntity(p, c))
        .child(div().absolute().left(3).top(3).right(-3).bottom(-3).bg("#00000048").rounded(5))
        .child(div().relative().w_full().bg(P.paper).border(2).border_color(borderColor).rounded(5).overflow_hidden()
          .child(div().flex().items_center().justify_between().gap(6).px(8).py(3).bg(headerBg).border_b(1).border_color(P.shade)
            .child(div().flex().items_center().gap(5).min_w(0)
              .child(div().w(7).h(7).rounded(4).flex_none().bg(st.color))
              .child(div().min_w(0).truncate().child(txt(clip(upper(p.tabName || p.name), 18), { size: 12, color: P.ink, shadow: null }))))
            .child(div().flex().items_center().gap(4).flex_none()
              .child(div().px(5).py(0).rounded(2).bg(st.color)
                .child(div().font_family(ui).text_size(uiSz(10)).text_color(badgeFg).child(st.word)))
              .when(shellFinished || (!isAgentSpeech && !shellRunning && p.focused), (e) => e.child(div().id(`hm-${p.address}-dismiss`).px(4).py(0).rounded(2)
                .cursor_pointer()
                .font_family(ui).text_size(uiSz(11)).text_color(P.ink)
                .hover((h) => h.bg("#00000018"))
                .on_mouse_down("left", (_e, c) => c.stop_propagation())
                .on_click((_e, c) => {
                  c.stop_propagation();
                  if (this.shellState[p.address]) this.shellState[p.address].dismissed = true;
                  delete this.shellOutcome[p.address];
                  this.dismissedBubbles[p.address] = true;
                  c.notify();
                })
                .child("×")))))
          .when(shellRunning, (e) => e.child(runnerBar))
          .child(div().px(9).py(6).flex().flex_col().gap(3)
            .when(!!sr?.cmd, (e) => e.child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.seaLo).truncate().child(`$ ${sr.cmd}`)))
            .when(isAgentSpeech || hasShellContent, (e) => e.children((lines.length ? lines : [`Running ${progName}…`]).slice(0, 5)
              .map((line) => div().font_family(ui).text_size(uiSz(12.5)).text_color(shellFinished && sr?.exitCode != null && sr.exitCode !== 0 ? "#8a2018" : P.line).whitespace_normal().child(line))))
            .when(!isAgentSpeech && !hasShellContent, (e) => e.child(div().font_family(ui).text_size(uiSz(12)).text_color(P.ink).child(subtitle))))
          .child(div().px(8).py(4).bg(P.cream).border_t(1).border_color(P.shade).flex().items_center().justify_between().gap(6)
            .child(div().id(`hm-${p.address}-reply`).px(7).py(2).rounded(3).bg(P.versionLo).border(1).border_color(P.line)
              .cursor_pointer().hover((stH) => stH.bg(P.version).border_color(P.gold))
              .on_mouse_down("left", (e, c) => { c.stop_propagation(); this.replyAnchor = e.bounds ?? null; })
              .on_click((_e, c) => this.openReply(p, c))
              .tooltip(`Send a message to ${p.tabName || p.name}`)
              .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child("Reply…")))
            .child(div().id(`hm-${p.address}-open-panes`).px(7).py(2).rounded(3).bg(P.seaLo).border(1).border_color(P.line)
              .cursor_pointer().hover((stH) => stH.bg(P.seaHi).border_color(P.gold))
              .on_mouse_down("left", (_e, c) => c.stop_propagation())
              .on_click((_e, c) => this.focusEntity(p, c, { reopen: true }))
              .tooltip("Display terminal panes on this tab")
              .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.paper).child("Open panes ▸")))))
        .when(showBottomTail, (e) => e
          .child(div().absolute().left(tailX).bottom(-8).w(12).h(8).bg(borderColor).rounded_b(2))
          .child(div().absolute().left(tailX + 2).bottom(-6).w(8).h(8).bg(P.cream)))
        .when(showTopTail, (e) => e
          .child(div().absolute().left(tailX).top(-8).w(12).h(8).bg(borderColor).rounded_t(2))
          .child(div().absolute().left(tailX + 2).top(-6).w(8).h(8).bg(headerBg)));
    });
  }

  renderPlayer(target, ps, look, anim) {
    const X = this.X;
    const running = ps.mode === "run";
    const key = running ? look.runKey : look.walkKey;
    const shoeKey = running ? look.runShoeKey : look.walkShoeKey;
    const { w: sw, h: sh } = walkerSize(X, key);
    const left = Math.round(ps.x * T + (T - sw) / 2);
    const top = Math.round((ps.y + 1) * T - sh);
    const focus = (_e, cx) => this.focusEntity(target, cx);
    return div().id("hm-player").absolute().left(left).top(top).cursor_pointer().on_click(focus)
      .when(ps.surf, (e) => e.child(div().absolute().left(Math.round(sw * 0.12)).bottom(-2)
        .w(Math.round(sw * 0.76)).h(Math.max(8, Math.round(sh * 0.28))).rounded(99)
        .bg("#101828d8").border(2).border_color("#78a8c8a8")))
      .child(walker(X, key, ps.face, anim && running, `hm-player-w-${key}`, D, { period: 240, shoeKey }));
  }

  renderFly(target, ps, look) {
    const X = this.X, bird = X.art.effects.fly_bird;
    const { w: sw, h: sh } = walkerSize(X, look.walkKey);
    const bw = (bird?.fw ?? 32) * D, bh = (bird?.fh ?? 32) * D;
    const landX = ps.x * T;
    const elapsed = ps.elapsed ?? 0;
    const focus = (_e, cx) => this.focusEntity(target, cx);

    let birdOffX = 0, birdOffY = 0, birdOpacity = 1;
    let trLeft = Math.round(landX + (T - sw) / 2);
    let trTop = Math.round((ps.y + 1) * T - sh);
    let trFace = ps.face;

    if (elapsed < FLY_SWOOP_MS) {
      const u = Math.max(0, Math.min(1, elapsed / FLY_SWOOP_MS));
      const theta = u * (Math.PI / 2);
      birdOffX = Math.round(Math.cos(theta) * 140);
      birdOffY = Math.round((Math.sin(theta) - 1) * 72);
      trFace = "left";
      trLeft = Math.round(landX + birdOffX + (T - sw) / 2);
      trTop = Math.round((ps.y + 1) * T - sh + birdOffY - 8 * D);
    } else if (elapsed < FLY_SWOOP_MS + FLY_JUMP_MS) {
      const u = (elapsed - FLY_SWOOP_MS) / FLY_JUMP_MS;
      const hop = Math.round(Math.sin(u * Math.PI) * 10 * D);
      trTop = Math.round((ps.y + 1) * T - sh - hop);
    } else {
      const u = Math.min(1, (elapsed - FLY_SWOOP_MS - FLY_JUMP_MS) / FLY_DEPART_MS);
      birdOffX = -Math.round(u * 150);
      birdOffY = -Math.round(u * u * 110);
      birdOpacity = Math.max(0, 1 - u * 1.15);
    }

    const birdLeft = Math.round(landX + birdOffX + (T - bw) / 2);
    const birdTop = Math.round((ps.y + 1) * T - bh + birdOffY);
    const birdEl = bird ? div().id("hm-fly-bird").absolute().left(birdLeft).top(birdTop).opacity(birdOpacity)
      .child(image(`${X.dir}/${bird.file}`).w(bw).h(bh)) : null;
    const playerEl = div().id("hm-player").absolute().left(trLeft).top(trTop).cursor_pointer().on_click(focus)
      .child(walker(X, look.walkKey, trFace, false, `hm-player-w-${look.walkKey}`, D, { shoeKey: look.walkShoeKey }));

    return elapsed < FLY_SWOOP_MS
      ? [birdEl, playerEl].filter(Boolean)
      : [playerEl, birdEl].filter(Boolean);
  }

  renderTownspersonFly(f, now) {
    const X = this.X, bird = X.art.effects.fly_bird;
    const { p, spot: s, kind, startedAt } = f;
    const elapsed = Math.max(0, now - startedAt);
    const { w: sw, h: sh } = walkerSize(X, p.trainer);
    const bw = (bird?.fw ?? 32) * D, bh = (bird?.fh ?? 32) * D;
    const landX = s.x * T;
    const baseTrLeft = Math.round(landX + (T - sw) / 2);
    const baseTrTop = Math.round((s.y + 1) * T - sh);

    let birdOffX = 0, birdOffY = 0, birdOpacity = 1;
    let trLeft = baseTrLeft, trTop = baseTrTop, trFace = "down", trOpacity = 1;

    if (kind === "in") {
      if (elapsed < FLY_SWOOP_MS) {
        const u = Math.max(0, Math.min(1, elapsed / FLY_SWOOP_MS));
        const theta = u * (Math.PI / 2);
        birdOffX = Math.round(Math.cos(theta) * 140);
        birdOffY = Math.round((Math.sin(theta) - 1) * 72);
        trFace = "left";
        trLeft = baseTrLeft + birdOffX;
        trTop = baseTrTop + birdOffY - 8 * D;
      } else if (elapsed < FLY_SWOOP_MS + FLY_JUMP_MS) {
        const u = (elapsed - FLY_SWOOP_MS) / FLY_JUMP_MS;
        const hop = Math.round(Math.sin(u * Math.PI) * 10 * D);
        trTop = baseTrTop - hop;
      } else {
        const u = Math.min(1, (elapsed - FLY_SWOOP_MS - FLY_JUMP_MS) / FLY_DEPART_MS);
        birdOffX = -Math.round(u * 150);
        birdOffY = -Math.round(u * u * 110);
        birdOpacity = Math.max(0, 1 - u * 1.15);
      }
    } else {
      if (elapsed < FLY_DEPART_MS) {
        const u = Math.max(0, Math.min(1, elapsed / FLY_DEPART_MS));
        const theta = u * (Math.PI / 2);
        birdOffX = Math.round(Math.cos(theta) * 140);
        birdOffY = Math.round((Math.sin(theta) - 1) * 72);
        birdOpacity = Math.min(1, u * 1.3);
        trFace = "left";
      } else if (elapsed < FLY_DEPART_MS + FLY_JUMP_MS) {
        const u = (elapsed - FLY_DEPART_MS) / FLY_JUMP_MS;
        const hop = Math.round(Math.sin(u * Math.PI) * 10 * D + u * 8 * D);
        trTop = baseTrTop - hop;
        trFace = "left";
      } else {
        const u = Math.min(1, (elapsed - FLY_DEPART_MS - FLY_JUMP_MS) / FLY_SWOOP_MS);
        birdOffX = -Math.round(u * 150);
        birdOffY = -Math.round(u * u * 110);
        const fade = Math.max(0, 1 - Math.max(0, (u - 0.55) / 0.45));
        birdOpacity = fade;
        trOpacity = fade;
        trFace = "left";
        trLeft = baseTrLeft + birdOffX;
        trTop = baseTrTop + birdOffY - 8 * D;
      }
    }

    const birdLeft = Math.round(landX + birdOffX + (T - bw) / 2);
    const birdTop = Math.round((s.y + 1) * T - bh + birdOffY);
    const id = `hm-${p.address}-fly`;
    const birdEl = bird
      ? div().id(`${id}-bird`).absolute().left(birdLeft).top(birdTop).opacity(birdOpacity)
          .child(image(`${X.dir}/${bird.file}`).w(bw).h(bh))
      : null;
    let trEl = div().id(`${id}-t`).absolute().left(trLeft).top(trTop).opacity(trOpacity)
      .child(walker(X, p.trainer, trFace, false, `${id}-w`));
    if (kind === "in") {
      trEl = trEl.cursor_pointer().on_click((_e, cx) => this.focusEntity(p, cx));
    }

    if (kind === "in") {
      return elapsed < FLY_SWOOP_MS
        ? [birdEl, trEl].filter(Boolean)
        : [trEl, birdEl].filter(Boolean);
    }
    return [birdEl, trEl].filter(Boolean);
  }

  renderSceneActor(actor, anim) {
    const X = this.X;
    const { x, y } = actor.anchor;
    const [offX, offY] = actor.visualOffset ?? [0, 0];
    const shiftX = actor.pixelOffsetX ?? 0;
    const shiftY = actor.pixelOffsetY ?? 0;
    const focus = actor.person?.kind ? (_e, cx) => this.focusEntity(actor.person, cx) : null;
    let left, top, body;
    if (actor.type === "walker") {
      const { w, h } = walkerSize(X, actor.sprite);
      left = Math.round(x * T + (T - w) / 2 + offX + shiftX);
      top = Math.round((y + 1) * T - h + offY + shiftY);
      body = walker(X, actor.sprite, actor.face, anim && actor.mode === "roam", `${actor.id}-walker`);
    } else {
      const scale = actor.scale ?? D;
      const size = 32 * scale;
      left = Math.round(x * T + (T - size) / 2 + offX + shiftX);
      top = Math.round((y + 1) * T - size + 4 + offY + shiftY);
      const hop = anim && actor.role === "challenge" ? "fast" : false;
      body = actor.type === "partner"
        ? partnerIcon(X, actor.person, hop, `${actor.id}-icon`, scale, actor.face)
        : icon(X, actor.sprite, hop, `${actor.id}-icon`, scale, !!actor.person?.shiny, actor.face);
    }
    let el = div().id(actor.id).absolute().left(left).top(top).child(body);
    if (focus) el = el.cursor_pointer().on_click(focus);
    if (anim && (actor.mode === "roam" || actor.sprite === "rayquaza")) {
      el = el.transition("left", { duration: 360, easing: "ease-out" })
        .transition("top", { duration: 360, easing: "ease-out" });
    }
    const out = [el];
    if (actor.mode === "rest") {
      const zzz = div().id(`${actor.id}-zzz`).relative()
        .child(txt("zZz", { size: 13, color: P.paper, shadow: P.line }));
      out.push(div().absolute().left(left + 18 * D).top(top - 2 * D)
        .child(anim
          ? zzz.loop("top", { from: 0, to: -5 * D, period: 1400 }).loop("opacity", { from: 0.45, to: 1, period: 1400 })
          : zzz.opacity(0.85)));
    }
    if (actor.role && actor.person) {
      const label = actor.person.tabName || actor.person.name || actor.person.address;
      out.push(div().id(`${actor.id}-name`).absolute().left(left - 32).top((y + 1) * T + 2 + offY + shiftY).w(96).flex().justify_center()
        .child(div().px(3).bg("#000000b8").child(txt(clip(upper(label), 13), { size: 10, color: P.paper, shadow: "#000000" }))));
    }
    return div().absolute().left(0).top(0).children(out);
  }

  renderSceneEffects(frame, anim) {
    const X = this.X;
    const out = [];
    for (const item of frame.effects.filter((entry) => entry.active)) {
      if (item.kind === "halo") {
        const [dx, dy] = item.offset ?? [0, 0];
        const [w, h] = item.size ?? [1, 1];
        const halo = div().id(item.id).absolute()
          .left(Math.round((item.base.x + dx) * T)).top(Math.round((item.base.y + dy) * T))
          .w(w * T).h(h * T).rounded(12).bg(item.color ?? "#f8583858").border(2).border_color(P.blocked);
        out.push(anim ? halo.loop("opacity", { from: 0.25, to: 0.9, period: 420 }) : halo.opacity(0.75));
        continue;
      }
      const fx = X.art.effects[item.kind];
      if (!fx) continue;
      const [dx, dy] = item.offset ?? [0, 0];
      const left = Math.round((item.base.x + 0.5 + dx) * T - fx.fw * D / 2);
      const top = Math.round((item.base.y + 0.5 + dy) * T - fx.fh * D / 2);
      const glow = effect(X, item.kind, item.id, 420, anim);
      out.push(div().id(`${item.id}-at`).absolute().left(left).top(top)
        .child(anim ? glow.loop("opacity", { from: 0.45, to: 1, period: 420 }) : glow));
    }
    return out;
  }

  renderWildAttack(attacker, from, target, anim, id) {
    const X = this.X;
    const wildKey = `${attacker.address}:${Math.floor(Date.now() / 60000)}`;
    const wild = pick(X.wild, wildKey);
    const wildShiny = !this.demo && isShiny(`wild:${wildKey}`, shinyOdds());
    const wx = target.x * T + (T - 32 * D) / 2;
    const wy = (target.y + 1) * T - 32 * D + 4;
    const wildFace = target.x > from.x ? "left" : "right";
    const out = [
      div().id(`${id}-g`).absolute().left(target.x * T + (T - 16 * D) / 2).top(target.y * T + 4)
        .child(effect(X, "tall_grass", `${id}-ge`, 600, anim)),
      div().id(`${id}-wild`).absolute().left(wx).top(wy)
        .child(icon(X, wild, anim ? "fast" : false, `${id}-wi`, D, wildShiny, wildFace)),
    ];
    if (wildShiny) {
      const sparkle = shinySparkle(X, `${id}-wsp`, anim);
      if (sparkle) out.push(div().absolute().left(wx - 2).top(wy).child(sparkle));
    }
    const move = pickAttack(attacker.species, attacker.customFile, attacker.address);
    if (!move) return out;
    const dx = target.x - from.x, dy = target.y - from.y;
    const distTiles = Math.hypot(dx, dy);
    const vert = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
    const atkScale = distTiles >= 1.8 ? 1.9 : 1.6;
    const boxW = Math.round(56 * atkScale), boxH = Math.round(46 * atkScale);
    const ax = from.x * T + T / 2, ay = from.y * T + T / 2;
    const bx = target.x * T + T / 2, by = target.y * T + T / 2;
    const midX = (ax + bx) / 2, midY = (ay + by) / 2 - 4;
    out.push(div().id(`${id}-atk`).absolute()
      .left(Math.round(midX - boxW / 2)).top(Math.round(midY - boxH / 2))
      .w(boxW).h(boxH).overflow_hidden()
      .children(renderAttack(move, anim, `${id}-atki`, {
        scale: atkScale,
        mirrorX: !vert && dx < 0,
        vertical: vert,
        outline: P.line,
        minSize: 7,
        minOpacity: 0.4,
      })));
    const hitColor = move.layers?.[0]?.bg ?? P.gold;
    const hit = div().id(`${id}-hit`).absolute().left(Math.round(bx - 10)).top(Math.round(by - 12)).w(20).h(20)
      .child(div().absolute().left(1).top(8).w(18).h(4).rounded(2).bg(hitColor).border(1).border_color(P.line))
      .child(div().absolute().left(8).top(1).w(4).h(18).rounded(2).bg(hitColor).border(1).border_color(P.line))
      .child(div().absolute().left(7).top(7).w(6).h(6).rounded(3).bg(P.paper).border(1).border_color(P.line));
    out.push(anim ? hit.loop("opacity", { from: -0.2, to: 1.1, period: 420, easing: "linear" }) : hit.opacity(0.85));
    return out;
  }

  person(p, s, anim, greeted = false, playerPos = null, now = Date.now(), allowEncounters = true) {
    const X = this.X, id = `hm-${p.address}`;
    const focus = (_e, cx) => this.focusEntity(p, cx);
    const working = p.status === "working";
    const out = [];
    const faceX = (ax, bx, fallbackX = ax) => (bx > ax ? "right" : bx < ax ? "left" : (fallbackX > ax ? "right" : "left"));

    if (p.kind === "shell") {
      const { w: sw, h: sh } = walkerSize(X, p.trainer);
      const left = s.x * T + (T - sw) / 2, top = (s.y + 1) * T - sh;
      const face = greeted && s.trainerSpot && (s.trainerSpot.x !== s.x || s.trainerSpot.y !== s.y)
        ? faceToward(s.x, s.y, s.trainerSpot.x, s.trainerSpot.y)
        : "down";
      const sr = !checking() && !blockShown("middle") ? this.shellState[p.address] : null;
      const shellWorking = working || !!(sr && !sr.finished && !sr.dismissed);
      const shellMood = shellWorking ? "working" : (this.shellOutcome[p.address]?.kind ?? null);
      out.push(div().id(`${id}-t`).absolute().left(left).top(top).cursor_pointer().on_click(focus)
        .child(walker(X, p.trainer, face, anim && shellWorking, `${id}-w`)));
      if (shellMood) {
        const bw = 16 * D, bh = 12 * D;
        const emoteLeft = Math.round(left + (sw - bw) / 2);
        const emoteTop = top - 8 * D;
        const tailX = Math.round((bw - 6) / 2);
        const miniBubble = (bid, bg, border, content) => div().id(bid).relative().w(bw).h(bh).bg(bg).border(2).border_color(border).rounded(5)
          .flex().items_center().justify_center()
          .child(content)
          .child(div().absolute().left(tailX).bottom(-4).w(6).h(4).bg(border)
            .child(div().absolute().left(1).top(0).w(4).h(3).bg(bg)));

        if (shellMood === "working") {
          const dots = anim ? Math.floor(now / 420) % 4 : 3;
          const dotSize = Math.max(3, Math.round(1.6 * D));
          const row = div().flex().items_center().gap(Math.max(2, D))
            .children([0, 1, 2].map((i) => div().w(dotSize).h(dotSize).rounded(1).bg(i < dots ? P.ink : "#00000000")));
          const el = miniBubble(`${id}-shw`, P.paper, P.line, row);
          out.push(div().absolute().left(emoteLeft).top(emoteTop)
            .child(anim ? el.loop("top", { from: 0, to: -3, period: 840 }) : el));
        } else if (shellMood === "success") {
          const px = D;
          const pts = [[3, 5], [4, 6], [5, 7], [6, 6], [7, 5], [8, 4], [9, 3], [10, 2]];
          const check = div().relative().w(14 * px).h(9 * px)
            .children(pts.map(([cx0, cy0]) => div().absolute().left(cx0 * px).top(cy0 * px).w(px + 1).h(px + 1).bg("#1b8a4b")));
          const el = miniBubble(`${id}-shok`, "#e4f8ec", "#1b8a4b", check);
          const sp = X.art.effects.sparkle;
          out.push(div().absolute().left(emoteLeft).top(emoteTop)
            .child(anim ? el.loop("top", { from: 0, to: -4, period: 700 }) : el));
          if (sp) {
            out.push(div().absolute().left(emoteLeft + bw - 8 * D).top(emoteTop - 4 * D)
              .child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `${id}-shsp`)));
          }
        } else if (shellMood === "failure") {
          const iconEl = div().id(`${id}-shex`).relative().child(effect(X, "exclamation", `${id}-shex-i`));
          out.push(div().absolute().left(emoteLeft).top(emoteTop)
            .child(anim ? iconEl.loop("top", { from: 0, to: -6, period: 500 }) : iconEl));
        }
      }
      if (p.ko && s.koSpot) {
        const kx = s.koSpot.x * T + (T - 32 * D) / 2;
        const ky = (s.koSpot.y + 1) * T - 32 * D + 4 + 4 * D;
        const koFace = faceX(s.koSpot.x, s.x);
        const koEl = div().id(`${id}-ko`).absolute().left(kx).top(ky).cursor_pointer().on_click(focus)
          .child(partnerIcon(X, p.ko, false, `${id}-koi`, D, koFace));
        out.push(anim ? koEl.loop("opacity", { from: 0.45, to: 0.78, period: 1100 }) : koEl.opacity(0.65));
        out.push(div().id(`${id}-kost`).absolute().left(kx + 16 * D).top(ky - 2 * D).children(koStars(`${id}-kost-i`, anim, 1.3)));
        out.push(div().id(`${id}-kotag`).absolute().left(kx + 20 * D).top(ky + 20 * D).px(3).bg(P.blocked).border(1).border_color(P.line).rounded(2)
          .child(txt("KO", { size: 9, color: P.paper, shadow: null, scale: false })));
      }
      if (p.focused) out.push(div().absolute().left(left - 40).w(sw + 80).top(top + sh + 2).flex().justify_center()
        .child(div().px(4).bg("#000000a0").child(txt(clip(upper(p.tabName || p.name), 14), { size: 12, color: P.paper, shadow: "#000000" }))));
      return div().absolute().left(0).top(0).children(out);
    }

    // Agent Pokémon stands alone on its walkable tile (no random trainer), facing its opponent when
    // working, or else facing the player trainer.
    const encounterActive = allowEncounters && !!s.encounterActive;
    const spotTrainer = encounterActive ? (s.battleTrainerSpot ?? s.trainerSpot) : s.trainerSpot;
    const trainerX = playerPos ? playerPos.x : (spotTrainer?.x ?? s.x);
    const monFace = allowEncounters && working && s.wildSpot
      ? faceX(s.x, s.wildSpot.x, s.x + 1)
      : faceX(s.x, trainerX, spotTrainer?.x ?? s.x);
    const px = s.x * T + (T - 32 * D) / 2;
    const py = (s.y + 1) * T - 32 * D + 4;
    out.push(div().id(`${id}-p`).absolute().left(px).top(py).cursor_pointer().on_click(focus)
      .child(partnerIcon(X, p, shouldHop(p, anim), `${id}-pi`, D, monFace)));
    if (p.shiny) {
      const sp = shinySparkle(X, `${id}-psp`, anim);
      if (sp) out.push(div().absolute().left(px - 2).top(py).child(sp));
    }
    if (allowEncounters && working && s.wildSpot) {
      out.push(...this.renderWildAttack(p, s, s.wildSpot, anim, id));
    }
    // Sub-agents: placed strictly on verified walkable neighbor tiles.
    (s.subSpots ?? []).forEach((sb, i) => {
      const sub = p.subs[i];
      if (!sub) return;
      const sx = sb.x * T + (T - 32 * D) / 2;
      const sy = (sb.y + 1) * T - 32 * D + 4;
      const subTarget = allowEncounters && sub.status === "working" ? s.subWildSpots?.[i] : null;
      const subFace = subTarget
        ? faceX(sb.x, subTarget.x, s.x)
        : faceX(sb.x, trainerX, s.trainerSpot?.x ?? sb.x);
      out.push(div().id(`${id}-s${i}`).absolute().left(sx).top(sy).cursor_pointer().on_click(focus)
        .child(icon(X, sub.species, anim && sub.status === "working" ? "fast" : false, `${id}-si${i}`, D, !!sub.shiny, subFace)));
      if (sub.shiny) {
        const ssp = shinySparkle(X, `${id}-ssp${i}`, anim);
        if (ssp) out.push(div().absolute().left(sx - 2).top(sy).child(ssp));
      }
      if (subTarget) out.push(...this.renderWildAttack(sub, sb, subTarget, anim, `${id}-s${i}`));
    });
    // Emotes: "!" and "♥" bob directly above the Pokémon's head; "zZz" floats over sleeping Pokémon.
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
      const zzzEl = div().id(`${id}-zb`).relative()
        .child(txt("zZz", { size: 14, color: P.paper, shadow: P.line }));
      out.push(div().absolute().left(px + 20 * D).top(py + 2 * D)
        .child(anim
          ? zzzEl.loop("top", { from: 0, to: -6 * D, period: 1400 }).loop("opacity", { from: 0.45, to: 1, period: 1400 })
          : zzzEl.opacity(0.85)));
    }
    // A nameplate under the focused Pokémon (shifted below wildSpot if the opponent is directly underneath).
    const nameY = allowEncounters && working && s.wildSpot && s.wildSpot.y > s.y && Math.abs(s.wildSpot.x - s.x) <= 1 ? s.wildSpot.y : s.y;
    if (p.focused) out.push(div().absolute().left(px - 32).w(32 * D + 64).top((nameY + 1) * T + 2).flex().justify_center()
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

  rain(vw, vh, anim, showKyogre = true) {
    const drops = Array.from({ length: Math.ceil(vw / 40) }, (_, i) => i);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#1838781e"),
      ...drops.map((i) => {
        const d = div().absolute().left(i * 40 + (i % 3) * 11).w(2).h(18).bg("#c8e0ff90");
        return anim
          ? d.loop("top", { from: -20 - (i % 5) * 30, to: vh, period: 500 + (i % 4) * 90, easing: "linear" })
          : d.top(((i * 67) % Math.max(60, Math.round(vh) - 20)));
      }),
      ...(showKyogre
        ? [div().absolute().right(24).bottom(12).child(this.big("kyogre", 0, 1, 900, anim)).opacity(0.85)]
        : []),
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
