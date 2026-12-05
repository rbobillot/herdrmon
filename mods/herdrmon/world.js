// The overworld: the shown space's town, drawn from the real map.
//
//   agents     appear as Pokémon alone on walkable tiles (with sub-agents and wild encounters)
//   shells     appear as townsfolk dressed for what runs in them
//   player     one trainer (Brendan or May, with Emerald / Ruby / Sapphire colors chosen in settings).
//              Switching agents in the same town runs along walkable tiles; switching to another
//              town plays the Gen 3 Fly animation.

import { div, image } from "gpui-kit";
import * as host from "herdr";
import { checking, focused, hc, machines, nextCommand, openOverlay, panes, playSound, run, setAgentOrder, setShared, settings, shared, spaces, terminalRows, terminals, window } from "herdr";
import { D, P, STATE, txt, pxSz, uiFont, uiSz, upper, clip, walker, walkerSize, icon, partnerIcon, effect, flick, koStars, renderAttack, renderBallFx, renderEvolution, shinySparkle, textWindow, frameT, front, animOn, animPref, shouldHop, blockShown, paneMode, setPaneMode, rayquazaSprite, surfStack, swimmerKey, fieldPartner, waterRipple } from "./kit.js";
import { pickAttack } from "./attacks.js";
import { colorway } from "./appearance.js";
import { extractLastAgentMessage, extractShellCommandResult } from "./speech.js";
import {
  LINES_PER_PAGE, DEFAULT_CHOICES, dialogueCols, emoteFor, hasSomethingToSay, dialogueTextFor, makeDialogue, wrapText,
  advanceDialogue, reflowDialogue, dialogueKey, resolveTalkIntent, shouldAutoClose, resumeMessages, queuePush, queueNext,
  GREET_WATCH_MAX, machineOfAddress, readyMachinesOf, normalizeGreeted, rememberGreeted, diffGreetingNewcomers, pickGreeting,
  greetingDisposition, makeGreetingSpec, greetingFocusLost, greetingTargetStale, promptSignature,
} from "./dialogue.js";
import { ballActorsOf, ballIsHidden, ballTickDelay, createBallState, FIELD_KEY, monBallId, subBallId, trackBallActors } from "./balls.js";
import { cast, demoTown, towns, weather, levels, shinyOdds, START_LEVEL } from "./model.js";
import {
  EVOLVING_KEY, EVERSTONE_KEY, EVO_DEMO_KEY, EVO_LEAD_MS, EVO_REVEAL_AT, EVO_TOTAL_MS, speciesAt,
  cancelEvolution, detectEvolution, evoNextDelay, evolutionDisplay, evolutionEntries, evolutionExpiry, evolutionNotice,
  evolutionIsActive, evolutionIsStationary, evolutionState, evolutionToken, evolutionVisualSpecies, everstoneEntries,
} from "./evolution.js";
import { RNG_REPORT_KEY, ROLLS_KEY, encounterPoolAt, formatRngReport, readRolls, wildEncounter } from "./rolls.js";
import { monLabel } from "./editions/pokedex.js";
import { gitStore } from "./git.js";
import { formatElapsedMs, isHookSubagent, subagentSourceLabel } from "./subagents-model.js";
import { dialogWithSubagent, openSubagentInspector, openSubagentPane, shortSubId, stopSubagent, subagentsStore } from "./subagents.js";
import { bfsPath, evolutionAnchor, faceToward, fieldPresentation, placeCast } from "./field.js";
import { sceneLocationFor, resolveScene, resolveWorldView, resolveWorldWeather, sceneTransitionMode } from "./scenes.js";
import { planScene, sceneFrame } from "./scene-choreography.js";
import { buildInteractionIndex, fieldSpriteBox, interactionFacing, interactionStagger, INTERACTION_CUE_MS, linkDots } from "./interactions.js";
import { walkerCols, walkerFrames } from "./walker-frames.js";
import { SOOTOPOLIS_DEMO_KEY, SOOTOPOLIS_DEMO_TIMING, normalizeDemoScene, sootopolisDemoPlaying, sootopolisDemoStage } from "./demo-scenes.js";
import { FLIGHT_MS, SKY_FLIGHT_KEY, flightShiny, flightToShow, rayquazaMessage } from "./rayquaza.js";
import { EMU_KEY } from "./emu.js";

const T = 16 * D; // one map block on screen
const MSG_MS = 5000;
const FLY_DEST_KEY = "herdrmon.flyDestination";
const FLY_SWOOP_MS = 850;
const FLY_JUMP_MS = 300;
const FLY_DEPART_MS = 500;
const FLY_TOTAL_MS = FLY_SWOOP_MS + FLY_JUMP_MS + FLY_DEPART_MS;
const SWIMMER_ARRIVAL_MS = 480;
const DOOR_FADE_MS = 260;
const DOOR_RUN_DELAY_MS = 120;
const GREETED_KEY = "herdrmon.greeted";
const greetingMemory = new Map();
let greetingStorageFailed = false;

const faceX = (ax, bx, fallbackX = ax) => (bx > ax ? "right" : bx < ax ? "left" : (fallbackX > ax ? "right" : "left"));
const monFaceAt = (p, s, player, encounters) => {
  const trainer = encounters && s.encounterActive ? (s.battleTrainerSpot ?? s.trainerSpot) : s.trainerSpot;
  if (s.terrain === "water") {
    const target = encounters && p.status === "working" && s.wildSpot ? s.wildSpot : player ?? trainer;
    if (target) return faceToward(s.x, s.y, target.x, target.y);
  }
  return encounters && p.status === "working" && s.wildSpot
    ? faceX(s.x, s.wildSpot.x, s.x + 1)
    : faceX(s.x, player?.x ?? trainer?.x ?? s.x, trainer?.x ?? s.x);
};
const subFaceAt = (s, sub, target, player, encounters) => {
  const trainer = encounters && s.encounterActive ? (s.battleTrainerSpot ?? s.trainerSpot) : s.trainerSpot;
  if (sub.terrain === "water" && (target ?? player ?? trainer)) {
    const toward = target ?? player ?? trainer;
    return faceToward(sub.x, sub.y, toward.x, toward.y);
  }
  return target ? faceX(sub.x, target.x, s.x) : faceX(sub.x, player?.x ?? trainer?.x ?? s.x, s.trainerSpot?.x ?? sub.x);
};
const sceneBallId = (actor) => !actor.person ? null
  : actor.subParent ? subBallId(actor.subParent, actor.person.address)
    : actor.person.kind === "agent" ? monBallId(actor.person.address) : null;
const worldPartner = (p) => p?.evoDisplay
  ? { ...p, evoDisplay: null, evolving: false, visualSpecies: null, displaySpecies: monLabel(p.species) } : p;
const scenePartner = (actor) => actor.type !== "walker" && !actor.subParent && actor.person?.kind === "agent";
const ownBattle = (person, spot, interacting) => person?.status === "working" && spot.wildSpot
  && !interacting.has(person.address);
const subBattle = (sub, spot, i, interacting) => sub?.status === "working" && !interacting.has(sub.address)
  ? spot.subWildSpots?.[i] : null;

function readGreetedStore() {
  if (!greetingStorageFailed && typeof sessionStorage !== "undefined") {
    let raw;
    try { raw = sessionStorage.getItem(GREETED_KEY); } catch { greetingStorageFailed = true; }
    if (!greetingStorageFailed) {
      try { return normalizeGreeted(raw ? JSON.parse(raw) : null); } catch { return normalizeGreeted(null); }
    }
  }
  return normalizeGreeted(greetingMemory.get(GREETED_KEY));
}

function writeGreetedStore(update) {
  const current = readGreetedStore();
  const next = rememberGreeted(current, update(current));
  if (next === current) return;
  greetingMemory.set(GREETED_KEY, next);
  if (!greetingStorageFailed && typeof sessionStorage !== "undefined") {
    try { sessionStorage.setItem(GREETED_KEY, JSON.stringify(next)); } catch { greetingStorageFailed = true; }
  }
}

function inputGeneration(address) {
  try {
    const n = address && host.terminalInputGeneration?.(address);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  } catch { return null; }
}

// A new attached view starts at zero; a key already delivered before World's
// first render must not be used as its baseline.
function greetingSample(address) {
  const generation = inputGeneration(address);
  if (generation !== null) return { source: "input", value: generation };
  try {
    const info = terminalRows(address, 0, 0);
    if (!info) return null;
    const tail = terminalRows(address, Math.max(0, info.total - 128), 128);
    if (!tail) return null;
    const text = tail.rows.map(({ cells, wrapped }) =>
      cells.map((cell) => cell.text || " ").join("") + (wrapped ? "" : "\n")).join("");
    return { source: "view", value: promptSignature(text) };
  } catch { return null; } // Detached/closing pane.
}

function greetingInputObserved(previous, sample) {
  if (!sample) return false;
  if (sample.source === "input") return sample.value > 0;
  // Empty screen -> first prompt is shell startup, not the user. Never
  // compare the desktop's cell rendering to hc's plain-text serialization.
  return previous?.source === sample.source && !!previous.value && sample.value !== previous.value;
}

function playerLook(demo) {
  const gender = !demo && shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
  const color = colorway(demo ? null : shared("herdrmon.trainerColor")).key;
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
    this.demoGreet = this.demo && !!pr.demoGreet;
    this.demoCapture = this.demo && pr.demoCapture === true;
    this.captureStage = null;
    this.size = { width: 1200, height: 320 };
    this.prev = {};      // address → last status, to see tasks finish
    this.prevKind = {};  // address → last kind ("agent" | "shell"), to spot crashes
    this.msgs = [];      // { text, until }
    this.lastRngReport = null;
    this.bootAt = Date.now();
    this.lastRayToken = null;
    this.ray = null;
    this.visible = window()?.visible !== false;
    this.player = null;  // { spaceId, townKey, targetAddr, x, y, face, mode, path, stepMs, startedAt, tx, ty, endFace }
    this.doorFade = null; // { startedAt, until } for interior map changes
    this.animTimer = null;
    this.evoPeople = [];
    this.evoSkipped = new Map();
    this.evoAnchors = new Map();
    this.evoFocus = (this.demo || checking()) ? null : cx.focus_handle();
    this.evoTarget = null;
    this.speech = {};    // address -> { text, status, at }
    this.speechTargets = [];
    this.speechPolling = false;
    this.shellState = {}; // address -> { sentAt, cmd, baseline, tagged, finished, finishedAt, exitCode, output, dismissed }
    this.shellPolling = false;
    this.prevShell = {}; // address -> { status, focused }
    this.shellOutcome = {}; // address -> { kind: "success" | "failure", at, fromSentAt, autoClearAt }
    this.hasWorkingShell = false;
    this.hasDotsEmote = false;
    this.selectedSub = null; // { parent, address }
    this.demoSelectedAddr = null;
    this.talkIntent = null;
    this.facingVisit = null;
    this.greet = { stale: true, ready: new Set(), live: new Set(), actors: new Map(), pending: null, watch: null };
    this.dialogue = null;
    this.dialogueQueue = [];
    this.dialogueContext = null;
    this.dialogueSeq = 0;
    this.dialogueFocus = (this.demo || checking()) ? null : cx.focus_handle();
    this.dialogueReplyBounds = null;
    this.replyAnchor = null;
    this.townsfolkSpace = null;
    this.prevTownsfolk = {}; // address -> { p, spot }
    this.townsfolkFlies = []; // { address, kind: "in" | "out", p, spot, startedAt }
    this.ballState = createBallState();
    this.arenaPage = 0;
    this.arenaKey = null;
    this.sceneResolved = { id: "town", cue: null, locationKey: null, reason: "town", participants: [], challengers: [], arbitrators: [] };
    this.scenePending = null;
    this.scenePendingN = 0;
    this.sceneStartedAt = Date.now();
    this.sceneMotionActive = false;
    this.ixSeen = new Map();
    this.ixTimer = null;
    this.sootopolisDemo = null;
    this.sootopolisDemoGen = 0;
    this.ignoredDemoToken = this.demo || checking() ? null : (shared(SOOTOPOLIS_DEMO_KEY)?.token ?? null);
    this.ignoredEvoDemoToken = this.demo || checking() ? null : (shared(EVO_DEMO_KEY)?.token ?? null);
    this.evolutionDemo = null;
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    this.unsubSubs = this.demo || checking() ? null : subagentsStore.subscribe(cx);
    if (this.demoCapture && !checking()) cx.spawn(async (c) => { for (;;) this.captureCommand(await nextCommand(), c); });
    if (!this.demo && !checking()) {
      // Messages expire on their own: redraw once a second only while one is up or due, and watch visibility.
      cx.timer.every(1000, (cx) => {
        const v = window()?.visible !== false, now = Date.now();
        if (!v || !blockShown("world")) {
          this.ballState = createBallState();
          this.clearInteractionCues();
        }
        const greetingClosed = (!v || !blockShown("world")) && this.invalidateGreetings(now);
        const dialogueDue = this.dialogue?.expiresAt != null && now >= this.dialogue.expiresAt;
        if (v !== this.visible || greetingClosed || (v && (dialogueDue || this.talkIntent
          || this.greet.pending || (!this.dialogue && this.msgs.some((m) => m.until > now - 1000))))) {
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
      // Animate "..." emotes and scene cues, and expire timed shell outcomes.
      cx.timer.every(420, (cx) => {
        if (this.demo || window()?.visible === false) return;
        const now = Date.now();
        const expired = Object.entries(this.shellOutcome).some(([address, o]) =>
          o?.autoClearAt && now >= o.autoClearAt && !this.holdsShellOutcome(address, o));
        if (((this.hasDotsEmote || this.hasWorkingShell || this.sceneMotionActive) && animOn("world")) || expired) cx.notify();
      });
      // herdrmon.sootopolis_demo / herdrmon.reply (keys or herdr-app do).
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "sootopolis_demo") { this.startSootopolisDemo(); cx.notify(); }
          else if (c === "sootopolis_demo_stop") { this.stopSootopolisDemo(); cx.notify(); }
          else if (c === "reply") this.replyToFocused(cx);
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
      const worker = async () => {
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
      };
      // Plain loop, not Array.from(async): the latter crashed Herdr's QuickJS.
      const workers = [];
      for (let k = limit; k > 0; k--) workers.push(worker());
      await Promise.all(workers);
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

  focusEntity(p, cx) {
    cx?.stop_propagation?.();
    if (this.demo || checking()) return;
    run(p.kind === "agent" ? "agent.focus" : "pane.focus", p.kind === "agent" ? { terminal: p.address } : { pane: p.pane });
  }

  snapshotActorDialogue(p) {
    const sr = p.kind === "shell" ? this.shellState[p.address] : null;
    const outcome = p.kind === "shell" ? this.shellOutcome[p.address] : null;
    return {
      address: p.address, pane: p.pane, kind: p.kind, status: p.status, rawStatus: p.rawStatus ?? p.status,
      progName: p.progName || (typeof p.program === "string" ? p.program : (p.program?.name || p.shellBin || (p.kind === "agent" ? "Agent" : "Shell"))),
      shellBin: p.shellBin, tabName: p.tabName, name: p.name, displaySpecies: p.displaySpecies ?? p.species, level: p.level,
      speech: p.speech ?? this.speech[p.address]?.text ?? "",
      shellRun: sr && !sr.dismissed ? { sentAt: sr.sentAt, cmd: sr.cmd, finished: sr.finished, exitCode: sr.exitCode, output: sr.output } : null,
      shellOutcome: outcome ? { ...outcome } : null,
    };
  }

  openReply(p, cx) {
    cx?.stop_propagation?.();
    if (checking()) return;
    const target = p.progName ? p : this.snapshotActorDialogue(p);
    const lastSaid = target.kind === "agent" && (target.speech || target.rawStatus === "blocked") ? dialogueTextFor(target) : "";
    const width = 420;
    const height = lastSaid ? 256 : 176;
    const b = this.replyAnchor;
    this.replyAnchor = null;
    const at = b
      ? { x: Math.max(12, Math.round(b.x)), y: Math.max(12, Math.round(b.y + b.height + 6)) }
      : undefined;
    openOverlay({
      mod: "herdrmon",
      props: {
        role: "reply",
        demo: this.demo,
        edition: this.X.key,
        address: target.address,
        kind: target.kind,
        status: target.status,
        rawStatus: target.rawStatus,
        shellBin: target.shellBin,
        title: target.tabName || target.name,
        species: target.displaySpecies,
        level: target.level,
        progName: target.progName,
        lastSaid,
      },
      kind: "popup",
      width,
      height,
      ...(at ? { at } : {}),
    });
  }

  replyToFocused(cx) {
    if (this.demo || checking()) return;
    this.greet.pending = null;
    if (this.dialogue?.greeting) this.closeDialogue(cx);
    const fs = focused(), allSpaces = spaces();
    const spaceId = fs?.space ?? allSpaces.find((s) => s.active)?.id;
    const list = cast(this.X, { space: spaceId, spaceList: allSpaces });
    const target = list.find((p) => p.focused) ?? list.find((p) => p.kind === "agent") ?? list[0];
    if (target) { this.replyAnchor = null; this.openReply(target, cx); cx.notify(); }
  }

  captureCommand(c, cx) {
    if (!this.demoCapture || checking()) return;
    if (c === "reply") {
      const target = cast(this.X, { demo: true }).find((p) => p.focused);
      if (target) this.openReply(target, cx);
      return;
    }
    if (c === "capture_sootopolis_duel") this.captureStage = { phase: "duel", tick: 3, forceRay: false };
    else if (c === "capture_sootopolis_ray") this.captureStage = { phase: "ray", tick: 13, forceRay: true };
    else if (c === "capture_sootopolis_stop") this.captureStage = null;
    else if (c.startsWith("capture_rayquaza:")) {
      const position = Number(c.slice("capture_rayquaza:".length));
      if (!Number.isFinite(position) || position < 0 || position > 1) return;
      this.ray = { phase: 0, shiny: false, weatherKind: "clear", position };
    } else return;
    cx.notify();
  }

  dialogueLayout(choices = []) {
    const zoom = Number(settings()?.zoom ?? 1) || 1;
    const width = this.size.width / zoom, height = this.size.height / zoom;
    const compact = !!this.dialogueContext?.split && height < 210;
    const padding = frameT() + (compact ? 1 : 4);
    const menuWidth = (size) => 2 * padding + 14 + size * (1 + 0.8 * Math.max(...choices.map((choice) => choice.label.length)));
    const inset = (size, row) => 16 + 2 * padding + size + (row ? 2 + menuWidth(size) : 0);
    const naturalSize = compact && height < 132 ? Math.min(pxSz(16), 13) : pxSz(16);
    const row = compact && !!choices.length && dialogueCols(width, naturalSize * 0.72, inset(naturalSize, true)) >= 16;
    const size = compact && !row ? Math.min(naturalSize, 13) : naturalSize;
    return { compact, row, padding, size, cols: dialogueCols(width, size * 0.72, inset(size, row)) };
  }

  dialogueSpec(spec) {
    const scope = this.dialogueContext;
    const p = spec.target;
    const target = p && !("shellRun" in p) ? this.snapshotActorDialogue(p) : p ?? null;
    return {
      spaceId: scope?.spaceId, mapKey: scope?.mapKey, focusAddress: scope?.focusedAddress,
      returnFocusTarget: scope?.focusedActor?.address === target?.address ? target : scope?.focusedActor,
      ...spec, target,
    };
  }

  dialogueContextFor(dialogue, now) {
    const scope = this.dialogueContext;
    if (this.demo && dialogue?.greeting) return { ...scope, now, frame: false, actorPresent: true };
    const address = dialogue?.target?.address;
    const actor = dialogue?.greeting && !this.demo ? this.greet.actors.get(address) : null;
    return { ...scope, now, actorPresent: !scope || (dialogue?.greeting && !this.demo
      ? !!actor && actor.space === scope.spaceId : scope.addresses.has(address)) };
  }

  // Passive by default; `focus: true` is for an input event with an existing UX focus handoff.
  showDialogue(spec, cx, { focus = false, now = Date.now() } = {}) {
    if (checking()) return null;
    const entry = this.dialogueSpec(spec);
    if (shouldAutoClose(entry, this.dialogueContextFor(entry, now))) return null;
    this.closeDialogue(null, { now });
    this.dialogue = makeDialogue({
      allowInSplit: false, restoreFocusOnClose: false, focusOwned: false, ...entry,
      id: ++this.dialogueSeq, openedAt: now, cols: this.dialogueLayout(entry.choices).cols,
    });
    if (focus) this.focusDialogue();
    cx?.notify?.();
    return this.dialogue;
  }

  focusDialogue() {
    if (this.dialogue && this.dialogueFocus) {
      this.dialogue.focusOwned = true;
      this.dialogueFocus.focus();
    }
  }

  // Queued entries are passive and share the same space/map/focus scope as immediate ones.
  enqueueDialogue(spec, cx) {
    if (checking()) return;
    this.dialogueQueue = queuePush(this.dialogueQueue, this.dialogueSpec(spec));
    cx?.notify?.();
  }

  holdsShellOutcome(address, outcome) {
    return [this.dialogue?.actorTalk ? this.dialogue.target : null, this.talkIntent?.snapshot].some((target) =>
      target?.kind === "shell" && target.address === address && target.shellOutcome
      && target.shellOutcome.at === outcome.at && target.shellOutcome.fromSentAt === outcome.fromSentAt);
  }

  closeDialogue(cx, { restoreFocus = false, now = Date.now() } = {}) {
    const dialogue = this.dialogue;
    if (!dialogue) return;
    this.dialogue = null;
    if (dialogue.greeting) this.stopGreetingWatch();
    this.dialogueReplyBounds = null;
    this.msgs = resumeMessages(this.msgs, dialogue.openedAt, now);
    const p = dialogue.target;
    if (dialogue.actorTalk && p?.kind === "shell") {
      const current = this.shellOutcome[p.address], run = this.shellState[p.address];
      if (current && p.shellOutcome?.at === current.at && p.shellOutcome.fromSentAt === current.fromSentAt) delete this.shellOutcome[p.address];
      if (run?.finished && p.shellRun?.finished && run.sentAt === p.shellRun.sentAt) run.dismissed = true;
    }
    if (restoreFocus && dialogue.restoreFocusOnClose && this.dialogueFocus?.is_focused() && dialogue.returnFocusTarget) {
      this.focusEntity(dialogue.returnFocusTarget, cx);
    }
    cx?.notify?.();
  }

  openTalk(p, { cx, focus = false, now = Date.now(), snapshot = this.snapshotActorDialogue(p) } = {}) {
    this.greet.pending = null;
    const active = this.dialogue;
    if (active?.actorTalk && active.target?.address === p.address && active.target.kind === p.kind
      && !shouldAutoClose(active, this.dialogueContextFor(active, now))) {
      this.talkIntent = null;
      this.selectedSub = null;
      if (focus) this.focusDialogue();
      cx?.notify?.();
      return active;
    }
    const dialogue = this.showDialogue({
      text: dialogueTextFor(snapshot), target: snapshot, choices: DEFAULT_CHOICES,
      allowInSplit: this.demo, restoreFocusOnClose: true, actorTalk: true,
    }, cx, { focus, now });
    if (dialogue) {
      this.talkIntent = null;
      this.selectedSub = null;
    }
    return dialogue;
  }

  onActorClick(p, cx, facing) {
    const scope = this.dialogueContext;
    if (checking() || (p.kind === "agent" && ballIsHidden(this.ballState, monBallId(p.address)))) return;
    if (!scope || scope.frame || (scope.split && !this.demo)) return this.focusEntity(p, cx);
    cx?.stop_propagation?.();
    if (facing) return this.openTalk(p, { cx, focus: true });

    // Snapshot before terminal focus can acknowledge the prompt or clear a shell outcome.
    const snapshot = this.snapshotActorDialogue(p), now = Date.now();
    this.greet.pending = null;
    this.closeDialogue(null, { now });
    this.selectedSub = null;
    this.talkIntent = {
      address: p.address, at: now, snapshot, spaceId: scope.spaceId, mapKey: scope.mapKey,
      fromAddress: scope.focusedAddress, selected: scope.focusedAddress === p.address,
    };
    if (this.demo) this.demoSelectedAddr = p.address;
    else this.focusEntity(p, cx);
    cx?.notify?.();
  }

  invalidateGreetings(now) {
    this.greet.stale = true;
    this.greet.pending = null;
    if (!this.dialogue?.greeting) return false;
    this.closeDialogue(null, { now });
    return true;
  }

  syncGreetings(regionList, terminalList, spaceList, now) {
    if (this.demo || checking()) return;
    if (window()?.visible === false || !blockShown("world")) {
      this.invalidateGreetings(now);
      return;
    }

    const ready = readyMachinesOf(spaceList, machines());
    const { greet, dialogueContext: scope } = this;
    const baselined = new Set(greet.stale ? [] : [...ready].filter((machine) => greet.ready.has(machine)));
    const actors = new Map(regionList.filter((p) => p.address).map((p) => [p.address, p]));
    const live = new Set(actors.keys());
    for (const t of terminalList) if (t.state === "live" && t.address) live.add(t.address);
    Object.assign(greet, { ready, live, actors, stale: false });

    writeGreetedStore((current) => {
      const newcomer = pickGreeting(diffGreetingNewcomers(regionList, current, baselined), scope.spaceId);
      if (newcomer) {
        const eligible = !this.dialogue && !scope.frame && !this.talkIntent;
        greet.pending = {
          address: newcomer.address, at: now, spaceId: scope.spaceId, mapKey: scope.mapKey, greetFrom: scope.focusedAddress,
          baseline: eligible ? greetingSample(newcomer.address) : null,
          priorInput: eligible && scope.focusedAddress !== newcomer.address ? inputGeneration(scope.focusedAddress) : null,
        };
      }
      const known = [...actors.keys()];
      // Include existing detached terminals in a machine baseline, but don't count a new
      // detached terminal on an already-baselined machine until it appears in the cast.
      for (const address of live) if (!baselined.has(machineOfAddress(address))) known.push(address);
      return { known, live, ready };
    });
  }

  stopGreetingWatch() {
    this.greet.watch?.timer?.cancel?.();
    this.greet.watch = null;
  }

  watchGreeting(dialogue, cx, baseline, priorInput) {
    if (this.demo || checking()) return;
    const { id, target: { address } } = dialogue;
    const watch = { timer: null, baseline, reads: 0 };
    this.greet.watch = watch;
    const active = () => this.greet.watch === watch && this.dialogue?.id === id && !this.dialogue.engaged;
    const sample = async (c) => {
      watch.timer = null;
      if (!active()) return;
      if (window()?.visible === false || !blockShown("world")) {
        if (this.invalidateGreetings(Date.now())) c.notify();
        return;
      }
      let next = greetingSample(address);
      try {
        if (!next) {
          const result = await hc(["read", address, "--lines", "12", "--json"]);
          if (result?.code === 0 && result.stdout) {
            const text = JSON.parse(result.stdout)?.text;
            if (typeof text === "string") next = { source: "hc", value: promptSignature(text) };
          }
        }
      } catch { /* The pane or its view may have closed mid-read. */ }
      if (!active()) return;
      if (window()?.visible === false || !blockShown("world")) {
        if (this.invalidateGreetings(Date.now())) c.notify();
        return;
      }
      const remaining = dialogue.expiresAt - Date.now();
      if (remaining <= 0 || greetingInputObserved(watch.baseline, next)
        || (priorInput !== null && inputGeneration(dialogue.greetFrom) > priorInput)) {
        this.closeDialogue(c, { restoreFocus: false });
        return;
      }
      watch.baseline = next ?? watch.baseline;
      const native = next?.source === "input";
      if (native || ++watch.reads < GREET_WATCH_MAX) {
        watch.timer = c.timer.after(Math.min(remaining, native ? 120 : 450), sample);
      } else this.stopGreetingWatch();
    };
    watch.timer = cx.timer.after(baseline?.source === "input" ? 120 : 250, sample);
  }

  syncDialogue(target, facing, now, cx, { anim, playerMode, flyingIn = new Set(), demoShell } = {}) {
    const scope = this.dialogueContext;
    const active = this.dialogue;
    if (shouldAutoClose(active, this.dialogueContextFor(active, now))
      || (active?.greeting && !this.demo && (this.greet.stale || greetingFocusLost(active, scope.focusedAddress)
        || !this.greet.ready.has(machineOfAddress(active.target.address))
        || greetingTargetStale(this.greet.actors.get(active.target.address))))) this.closeDialogue(null, { now });

    const key = target ? `${scope.spaceId}:${scope.mapKey}:${target.address}` : null;
    if (this.facingVisit !== key || scope.frame || (scope.split && !this.demo)) this.facingVisit = null;
    const intent = this.talkIntent;
    if (intent) {
      const result = resolveTalkIntent(intent, {
        ...scope, split: scope.split && !this.demo, now, actorPresent: scope.addresses.has(intent.address),
        targetAddress: target?.address, facing,
      });
      if (scope.focusedAddress === intent.address) intent.selected = true;
      if (result !== "wait") this.talkIntent = null;
      if (result === "open" && hasSomethingToSay(intent.snapshot)) {
        const opened = this.openTalk(target, { now, snapshot: intent.snapshot });
        if (opened && this.dialogueFocus && !checking()) {
          // Travel completes during render. Defer the keyboard handoff until the box is mounted.
          cx.timer.after(20, () => {
            if (this.dialogue?.id === opened.id && !blockShown("middle")
              && focused()?.terminal === intent.address && window()?.visible !== false) this.focusDialogue();
          });
        }
      }
    }

    if (this.dialogueQueue.length) {
      this.dialogueQueue = this.dialogueQueue.filter((entry) => !shouldAutoClose(entry, this.dialogueContextFor(entry, now)));
    }
    if (!this.dialogue && !this.talkIntent && this.dialogueQueue.length) {
      const { entry, queue } = queueNext(this.dialogueQueue);
      this.dialogueQueue = queue;
      this.showDialogue(entry, null, { now });
    }

    if (this.demoGreet && demoShell && !this.dialogue && !intent) {
      this.demoGreet = false;
      this.showDialogue({ ...makeGreetingSpec(demoShell, now, scope.focusedAddress), expiresAt: null }, null, { now });
    }

    const { greet } = this;
    if (greet.pending) {
      const { address, greetFrom, baseline, priorInput, at } = greet.pending;
      const actor = greet.actors.get(address);
      const disposition = greetingDisposition(greet.pending, {
        ...scope, now, actor, anim, playerMode, flyingIn: flyingIn.has(address), visible: !greet.stale,
        ready: greet.ready.has(machineOfAddress(address)), hasDialogue: !!this.dialogue, hasTalkIntent: !!intent,
      });
      if (disposition !== "wait") greet.pending = null;
      if (disposition === "open") {
        const latest = now === at ? baseline : greetingSample(address);
        if (greetingInputObserved(null, baseline) || greetingInputObserved(baseline, latest)
          || (priorInput !== null && inputGeneration(greetFrom) > priorInput)) {
          if (target?.address === address) this.facingVisit = key;
          return;
        }
        const opened = this.showDialogue(makeGreetingSpec(actor, now, greetFrom, scope.focusedActor ?? actor), null, { now });
        if (opened) {
          writeGreetedStore(() => ({ greeted: [address], live: greet.live, ready: greet.ready }));
          this.watchGreeting(opened, cx, latest ?? baseline, priorInput);
        }
      }
    }

    // A visual greeting is not a visit to a different actor, and a pending arrival
    // takes priority over automatically opening the new shell's normal dialogue.
    if (this.dialogue?.greeting) {
      if (facing && target?.address === this.dialogue.target.address) this.facingVisit = key;
      return;
    }
    if (greet.pending) return;

    if (!scope.frame && (!scope.split || this.demo) && target && facing && this.facingVisit !== key) {
      if (this.dialogue || this.demo || intent) this.facingVisit = key;
      else {
        const snapshot = this.snapshotActorDialogue(target);
        if (hasSomethingToSay(snapshot)) {
          this.facingVisit = key;
          this.openTalk(target, { now, snapshot });
        }
      }
    }
  }

  onDialogueKey(e, cx) {
    const dialogue = this.dialogue;
    if (!dialogue || !this.dialogueFocus?.is_focused()) return;
    const key = dialogueKey(e);
    if (key === "cancel") {
      cx.stop_propagation();
      this.closeDialogue(cx, { restoreFocus: true });
    } else if (key === "confirm") {
      cx.stop_propagation();
      this.dialogueReplyBounds = null;
      this.replyAnchor = null;
      this.confirmDialogue(dialogue.id, cx);
    } else if ((key === "up" || key === "down") && dialogue.page === dialogue.pages.length - 1 && dialogue.choices.length) {
      cx.stop_propagation();
      dialogue.cursor = (dialogue.cursor + (key === "up" ? -1 : 1) + dialogue.choices.length) % dialogue.choices.length;
      cx.notify();
    }
  }

  confirmDialogue(id, cx, choiceIndex = null, replyBounds = null) {
    const dialogue = this.dialogue;
    if (dialogue?.id !== id) return;
    if (dialogue.page < dialogue.pages.length - 1) {
      this.dialogue = advanceDialogue(dialogue);
      cx.notify();
      return;
    }
    const choice = dialogue.choices[choiceIndex ?? dialogue.cursor], target = dialogue.target;
    this.closeDialogue(null);
    if (choice?.onSelect) choice.onSelect(cx, dialogue);
    else if (choice?.id === "reply" && target) {
      this.replyAnchor = replyBounds;
      this.openReply(target, cx);
    } else if (choice?.id === "open-panes" && target && !this.demo && !checking()) {
      if (paneMode() !== "split") setPaneMode("split");
      this.focusEntity(target, cx);
    }
    cx.notify();
  }

  renderDialogue(anim, dialogue) {
    const more = dialogue.page < dialogue.pages.length - 1;
    const { compact, row, padding, size } = this.dialogueLayout(dialogue.choices);
    const text = (value) => txt(value, { size, scale: false });
    const stop = (_e, cx) => cx.stop_propagation();
    const msg = div().relative().min_w(0).min_h(Math.ceil(size * 1.4) * LINES_PER_PAGE)
      .children(dialogue.pages[dialogue.page].map(text))
      .when(more, (e) => {
        const arrow = div().id("hm-dialogue-next").absolute().right(0).bottom(0).child(txt("▼", { size: 12 }));
        return e.child(anim ? arrow.loop("opacity", { from: -5, to: 6, period: 720, easing: "linear" }) : arrow);
      });
    const menu = !more && dialogue.choices.length > 0
      ? textWindow(this.X, this.frameN(), div().flex().flex_col().children(dialogue.choices.map((choice, i) =>
          div().id(`hm-dialogue-choice-${choice.id}`).flex().items_center().gap(6).px(4)
            .cursor_pointer().hover((s) => s.bg("#00000012"))
            .on_hover((hovered, cx) => {
              if (!hovered || this.dialogue?.id !== dialogue.id || this.dialogue.cursor === i) return;
              this.dialogue.cursor = i;
              cx.notify();
            })
            .on_mouse_down("left", (e, cx) => {
              cx.stop_propagation();
              this.dialogueReplyBounds = choice.id === "reply" ? e.bounds ?? null : null;
            })
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.confirmDialogue(dialogue.id, cx, i, this.dialogueReplyBounds);
            })
            .child(div().w(size).flex_none().child(text(dialogue.cursor === i ? "▶" : "")))
            .child(text(choice.label))))).id("hm-dialogue-choices").p(padding).flex_none()
      : null;
    const box = textWindow(this.X, this.frameN(), msg).id("hm-dialogue-box").p(padding).cursor_pointer()
      .when(row && !!menu, (e) => e.flex_1().min_w(0))
      .when(!row || !menu, (e) => e.w_full())
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const active = this.dialogue;
        if (active?.id !== dialogue.id) return;
        if (active.greeting && !active.engaged) {
          active.engaged = true;
          active.expiresAt = null;
          active.restoreFocusOnClose = true;
          this.stopGreetingWatch();
          this.focusDialogue();
          cx.notify();
        } else if (more || dialogue.choices.length) this.focusDialogue();
        if (more || !dialogue.choices.length) this.confirmDialogue(dialogue.id, cx);
      });
    return div().id("hm-dialogue").absolute().left(8).right(8).bottom(compact ? 6 : 8).flex().items_end().gap(2)
      .when(!!this.dialogueFocus, (e) => e.track_focus(this.dialogueFocus).on_key_down((e, c) => this.onDialogueKey(e, c)))
      .when(row, (e) => e.flex_row())
      .when(!row, (e) => e.flex_col())
      .when(dialogue.greeting && !dialogue.engaged, (e) => e.on_mouse_down_out((_e, c) => {
        if (this.dialogue?.id === dialogue.id && this.dialogue.greeting && !this.dialogue.engaged) this.closeDialogue(c);
      }))
      .children((row ? [box, menu] : [menu, box]).filter(Boolean));
  }

  evolutionBox(now) {
    if (this.dialogue?.focusOwned) return null;
    const notice = evolutionNotice(this.evoPeople, now);
    if (!notice) return null;
    const target = notice.active.find((p) => p.address === this.evoTarget) ?? notice.active[0];
    return { ...notice, target, focusOwned: false };
  }

  focusEvolution(person, cx) {
    if (!this.evoFocus || this.dialogue?.focusOwned || !this.evoPeople.some((p) => p.address === person.address
      && p.evoDisplay.token === person.evoDisplay.token && evolutionIsActive(p.evoDisplay.phase))) return;
    cx.stop_propagation();
    this.evoTarget = person.address;
    this.evoFocus.focus();
    cx.notify();
  }

  stopEvolution(person, cx, now = Date.now()) {
    if (this.demo || checking() || !animPref() || this.dialogue?.focusOwned || !person?.evoDisplay) return false;
    const visible = this.evoPeople.find((p) => p.address === person.address && p.evoDisplay.token === person.evoDisplay.token);
    if (!visible || !animOn("world")) return false;
    if (person.address === this.evolutionDemo?.person.address) {
      const stopped = cancelEvolution(this.evolutionDemo.entry, now);
      if (!stopped) return false;
      this.evolutionDemo.entry = stopped.evolution;
    } else {
      const entries = evolutionEntries(shared(EVOLVING_KEY)), current = entries[person.address];
      if (!current || evolutionToken(current) !== person.evoDisplay.token) return false;
      const stopped = cancelEvolution(current, now);
      if (!stopped) return false;
      const stones = everstoneEntries(shared(EVERSTONE_KEY));
      setShared(EVERSTONE_KEY, evolutionState({ ...stones, [person.address]: stopped.everstone }));
      setShared(EVOLVING_KEY, evolutionState({ ...entries, [person.address]: stopped.evolution }));
    }
    this.evoTarget = null;
    cx.notify();
    return true;
  }

  renderEvolutionDialogue(box) {
    const { compact, padding, size, cols } = this.dialogueLayout();
    const stop = (_e, cx) => cx.stop_propagation();
    const root = div().id("hm-dialogue").absolute().left(8).right(8).bottom(compact ? 6 : 8);
    return root.when(!!this.evoFocus, (e) => e.track_focus(this.evoFocus).on_key_down((event, cx) => {
      if (!this.evoFocus.is_focused() || dialogueKey(event) !== "cancel") return;
      if (this.stopEvolution(this.evolutionBox(Date.now())?.target, cx)) cx.stop_propagation();
    })).child(textWindow(this.X, this.frameN(), div().flex().flex_col().gap(2)
      .child(div().min_w(0).children(wrapText(box.text, cols).map((line) => txt(line, { size, scale: false }))))
      .when(!!box.target, (e) => e.child(div().id("hm-evolution-stop").self_end().px(5).rounded(3)
        .bg(P.cream).border(1).border_color(P.line).cursor_pointer().hover((s) => s.bg(P.gold))
        .tooltip(`Stop ${upper(monLabel(box.target.evoDisplay.from))}'s evolution`)
        .on_mouse_down("left", stop).on_click((_e, cx) => {
          cx.stop_propagation();
          this.stopEvolution(box.target, cx);
        })
        .child(txt("Stop (B)", { size: Math.max(10, size - 3), scale: false })))))
      .id("hm-dialogue-box").p(padding).on_mouse_down("left", stop)
      .on_click((_e, cx) => { if (box.target) this.focusEvolution(box.target, cx); }));
  }

  ensureAnimTicker(cx) {
    if (this.demo || checking()) return;
    const now = Date.now(), anim = animOn("world"), preview = this.evolutionDemo;
    const doorMoving = this.doorFade && now < this.doorFade.until;
    const moving = this.player?.mode === "run" || this.player?.mode === "fly" || this.townsfolkFlies.length
      || doorMoving || this.ballState.pending.size || this.ballState.fx.size;
    if (!doorMoving) this.doorFade = null;
    const movementDelay = anim && moving && !preview ? ballTickDelay(this.ballState, now, 33) : Infinity;
    const evolutionDelay = !this.sootopolisDemo && (anim || preview?.reduced)
      ? evoNextDelay(this.evoPeople, now) ?? Infinity : Infinity;
    const delay = Math.min(movementDelay, evolutionDelay);
    if (Number.isFinite(delay) && this.animTimer?.at >= now && this.animTimer.at <= now + delay) return;
    this.animTimer?.timer?.cancel?.();
    this.animTimer = null;
    if (!Number.isFinite(delay)) return;
    const tick = { at: now + delay };
    this.animTimer = tick;
    tick.timer = cx.timer.after(delay, (c) => {
      if (this.animTimer !== tick) return;
      this.animTimer = null;
      // The scheduled render is needed at the final expiry, even when no work remains.
      if (animOn("world") || this.evolutionDemo?.reduced) c.notify();
    });
  }

  // Levels and messages from status changes. Only the overworld writes levels, so a finished task
  // counts once however many copies are shown.
  observe(list, now = Date.now()) {
    if (this.demo || checking()) return false;
    const lv = { ...levels() }, sfxOn = shared("herdrmon.sfx") === true;
    const animated = animPref(), old = shared(EVOLVING_KEY), existing = evolutionEntries(old);
    const entries = Object.fromEntries(Object.entries(existing).filter(([, entry]) => animated && now < evolutionExpiry(entry)));
    let evoChanged = Object.keys(entries).length !== Object.keys(existing).length;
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
      const raw = p.rawStatus ?? p.status;
      this.prev[p.address] = raw;
      if (was == null || was === raw) continue;
      if (was === "working" && (raw === "done" || raw === "idle")) {
        const before = lv[p.address] ?? START_LEVEL, after = before + 1;
        lv[p.address] = after; changed = true;
        if (p.status === "done") sfxDone = true;
        const label = p.line && !p.evolveStopped ? monLabel(speciesAt(p.line, before)) : p.displaySpecies ?? p.species;
        const evolution = animated ? detectEvolution(p, before, after, now) : null;
        this.say(`${upper(label)} grew to Lv. ${after}!`, now, { leadUntil: evolution?.at });
        if (evolution) {
          entries[p.address] = evolution;
          evoChanged = true;
        }
      }
      if (p.status === "blocked") {
        sfxBlocked = true;
        this.say(`${upper(p.displaySpecies ?? p.species)} is waiting for your command…`, now);
      }
    }
    if (evoChanged) setShared(EVOLVING_KEY, evolutionState(entries));
    if (changed) setShared("herdrmon.levels", lv);
    if (sfxOn && sfxBlocked) playSound("blocked");
    else if (sfxOn && sfxDone) playSound("done");
    return changed || evoChanged;
  }

  say(text, from, extra = {}) { this.msgs.push({ text, from, until: from + MSG_MS, ...extra }); this.msgs = this.msgs.slice(-4); }

  showRngReport(now) {
    if (this.demo || checking() || !blockShown("world") || window()?.visible === false) return;
    const report = shared(RNG_REPORT_KEY);
    if (report?.announce && report.at !== this.lastRngReport && now >= report.at && now - report.at < MSG_MS) {
      this.lastRngReport = report.at;
      this.msgs = this.msgs.filter((m) => !m.rng);
      this.say(formatRngReport(report), now, { rng: true });
    }
  }

  messageAt(now, demo = false) {
    const visible = (m) => m.from <= now && m.until > now && (m.leadUntil == null || m.leadUntil > now);
    return this.msgs.find((m) => m.rng && visible(m))
      ?? this.msgs.find((m) => !demo && m.ray && m.ray === this.ray?.token && visible(m))
      ?? this.msgs.find((m) => !m.ray && (!demo || m.demo) && visible(m));
  }

  observeSky(now, eligible, encounters, cx) {
    if (this.demo || checking()) return;
    if (!eligible || !blockShown("world") || window()?.visible === false || shared(EMU_KEY)?.terminal) {
      this.ray = null;
      return;
    }
    const flight = flightToShow(shared(SKY_FLIGHT_KEY), { now, bootAt: this.bootAt, lastToken: this.lastRayToken });
    if (!flight) return;
    const { token, weatherKind } = flight;
    const shiny = flightShiny(flight, encounters.rolls, encounters.odds);
    this.lastRayToken = token;
    this.ray = { token, phase: 0, shiny, weatherKind };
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
    this.say(rayquazaMessage(shiny, weatherKind), now, { ray: token });
  }

  startSootopolisDemo() {
    if (this.demo || checking()) return;
    const cur = shared(SOOTOPOLIS_DEMO_KEY);
    const restorePaneMode = cur?.restorePaneMode ?? this.evolutionDemo?.restorePaneMode ?? (!blockShown("world") && paneMode() === "maximized" ? "maximized" : null);
    if (this.evolutionDemo) this.stopEvolutionDemo({ restorePane: false });
    if (!blockShown("world") && paneMode() === "maximized") setPaneMode("split");
    setShared(SOOTOPOLIS_DEMO_KEY, {
      action: "play",
      token: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      restorePaneMode,
    });
  }

  stopSootopolisDemo({ writeShared = true, restorePane = true } = {}) {
    if (this.demo || checking()) return;
    const restore = this.sootopolisDemo?.restorePaneMode ?? shared(SOOTOPOLIS_DEMO_KEY)?.restorePaneMode ?? null;
    this.sootopolisDemoGen++;
    this.sootopolisDemo = null;
    this.msgs = this.msgs.filter((m) => !m.demo);
    if (writeShared && shared(SOOTOPOLIS_DEMO_KEY)) setShared(SOOTOPOLIS_DEMO_KEY, null);
    if (restore && restorePane) setPaneMode(restore);
  }

  stopEvolutionDemo({ writeShared = true, restorePane = true } = {}) {
    const preview = this.evolutionDemo;
    if (!preview) return;
    this.evolutionDemo = null;
    this.evoPeople = [];
    this.evoTarget = null;
    this.ignoredEvoDemoToken = preview.token;
    if (writeShared && shared(EVO_DEMO_KEY)?.token === preview.token) setShared(EVO_DEMO_KEY, null);
    if (restorePane && preview.restorePaneMode) setPaneMode(preview.restorePaneMode);
  }

  syncEvolutionDemo(now, animated) {
    const cmd = shared(EVO_DEMO_KEY);
    if (cmd?.action !== "play" || !cmd.token || cmd.token === this.ignoredEvoDemoToken) {
      if (this.evolutionDemo) this.stopEvolutionDemo({ writeShared: false, restorePane: shared(SOOTOPOLIS_DEMO_KEY)?.action !== "play" });
      return null;
    }
    if (this.evolutionDemo?.token !== cmd.token) {
      if (this.sootopolisDemo || shared(SOOTOPOLIS_DEMO_KEY)?.action === "play") this.stopSootopolisDemo({ restorePane: false });
      const partner = { partnerKey: "evolution-preview", line: ["treecko", 16, "grovyle"] };
      this.evolutionDemo = {
        token: cmd.token, restorePaneMode: cmd.restorePaneMode ?? this.evolutionDemo?.restorePaneMode ?? null,
        person: { ...partner, kind: "agent", address: "evolution-preview", species: "grovyle", shiny: true, level: 16 },
        entry: detectEvolution(partner, 15, 16, now - EVO_LEAD_MS), reduced: false,
      };
    }
    const preview = this.evolutionDemo;
    if (!animated && !preview.reduced && preview.entry.cancelledAt == null && now < preview.entry.at + EVO_REVEAL_AT) {
      preview.reduced = true;
      preview.entry = { ...preview.entry, at: now - EVO_REVEAL_AT };
    }
    // Keep an expiry wake even if motion is disabled after the reveal or after a cancellation.
    if (!animated) preview.reduced = true;
    const display = evolutionDisplay(preview.entry, preview.person, preview.person.level, now);
    if (!display) {
      this.stopEvolutionDemo();
      return null;
    }
    const visualSpecies = evolutionVisualSpecies(display);
    return { ...preview.person, displaySpecies: monLabel(visualSpecies), visualSpecies, evoDisplay: display, evolving: evolutionIsActive(display.phase) };
  }

  renderEvolutionDemo(person, now, cx) {
    const X = this.X, town = X.art.towns[demoTown(X).key];
    const [ox, oy, w, h] = town.town, centerX = ox + Math.floor(w / 2), centerY = oy + Math.floor(h / 2);
    const distance = ([x, y]) => Math.abs(x - centerX) + Math.abs(y - centerY);
    const [x, y] = (town.walk ?? []).reduce((best, tile) => !best || distance(tile) < distance(best) ? tile : best, null) ?? [centerX, centerY];
    const z = Number(settings()?.zoom) || 1, vw = this.size.width / z, vh = this.size.height / z;
    const mw = town.w * T, mh = town.h * T;
    const camX = Math.round(mw <= vw ? (mw - vw) / 2 : Math.max(0, Math.min(mw - vw, x * T - vw / 2)));
    const camY = Math.round(mh <= vh ? (mh - vh) / 2 : Math.max(0, Math.min(mh - vh, y * T - vh / 2)));
    this.evoPeople = [person];
    this.ensureAnimTicker(cx);
    const box = this.evolutionBox(now);
    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, c) => { this.size = size; c.notify(); })
      .child(div().id("hm-evolution-demo").absolute().left(-camX).top(-camY).w(mw).h(mh)
        .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
        .child(this.renderSceneActor({ type: "partner", person, id: "hm-evolution-demo-partner", anchor: { x, y }, face: "left", preview: true }, !this.evolutionDemo.reduced)))
      .when(!!(this.dialogue?.focusOwned || box), (e) => e.child(box
        ? this.renderEvolutionDialogue(box) : this.renderDialogue(false, this.dialogue)));
  }

  syncSootopolisDemo(cx, now, animated) {
    const cmd = shared(SOOTOPOLIS_DEMO_KEY);
    if (!sootopolisDemoPlaying(cmd, this.ignoredDemoToken)) {
      if (this.sootopolisDemo) this.stopSootopolisDemo({ writeShared: false });
      return null;
    }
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

  renderSootopolisDemo({ X, town, frame, focusedPerson, anim, now, stage }) {
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;
    const baseAt = frame.cameraTile ?? { x: 31, y: 41 };
    const at = { x: baseAt.x, y: baseAt.y + 1.5 };
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    const look = focusedPerson ? playerLook(this.demo) : null;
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
    const msg = this.demo ? { text: stage.phase === "ray"
      ? "RAYQUAZA descended from the sky! The weather cleared!" : "A clash of titans awakens in Sootopolis!" } : this.messageAt(now, true);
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
    this.unsubSubs?.();
    this.stopGreetingWatch();
    this.dialogue = null;
    this.dialogueQueue = [];
    this.talkIntent = null;
    this.ballState = createBallState();
    this.animTimer?.timer?.cancel?.();
    this.animTimer = null;
    this.clearInteractionCues();
    if (!this.demo && !checking()) this.stopEvolutionDemo({ restorePane: false });
    this.ray = null;
    this.sootopolisDemoGen++;
    this.sootopolisDemo = null;
    if (!this.demo && !checking() && shared(SOOTOPOLIS_DEMO_KEY)) setShared(SOOTOPOLIS_DEMO_KEY, null);
  }

  // Computes player travel: Run on one map, Fly between outdoor maps, and enter interiors without Fly.
  syncPlayer(spaceId, townKey, interior, walkSet, entityTiles, target, targetSpot, anim, now, cx, {
    entrance = null,
    endFace: forcedEndFace = null,
    terrain = "land",
    hidden = false,
  } = {}) {
    if (hidden) return null;
    const mapState = { spaceId, townKey, interior: !!interior };
    if (!target || !targetSpot) {
      if (spaceId) {
        this.player = { ...mapState, targetAddr: null, mode: "idle", x: 0, y: 0, tx: 0, ty: 0, face: "down", endFace: "down", path: null, stepMs: 125, startedAt: now };
      }
      return null;
    }

    const { x: tx, y: ty } = targetSpot.trainerSpot;
    const endFace = forcedEndFace ?? faceToward(tx, ty, targetSpot.x, targetSpot.y);
    if (terrain === "water" || this.player?.surf) {
      const surf = terrain === "water";
      if (anim && !this.demo && !checking() && this.player
        && (this.player.surf !== surf || this.player.spaceId !== spaceId || this.player.townKey !== townKey)) {
        this.doorFade = { startedAt: now, until: now + DOOR_FADE_MS };
        this.ensureAnimTicker(cx);
      }
      this.player = { ...mapState, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty,
        face: endFace, endFace, surf, path: null, stepMs: 125, startedAt: now };
      return this.playerPos(now);
    }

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
        const path = bfsPath(walkSet, sx, sy, tx, ty, entityTiles)
          ?? (targetSpot.terrain === "water" ? null : bfsPath(walkSet, sx, sy, tx, ty));
        if (path && path.length > 1) {
          const steps = path.length - 1;
          const stepMs = steps > 16 ? Math.max(70, Math.round(2000 / steps)) : 125;
          const f0 = faceToward(path[0][0], path[0][1], path[1][0], path[1][1]);
          this.player = { ...mapState, targetAddr: target.address, mode: "run", x: sx, y: sy, tx, ty, face: f0, endFace, path, stepMs, startedAt: now };
          this.ensureAnimTicker(cx);
        } else if (sx !== tx || sy !== ty) {
          const mode = interior || targetSpot.terrain === "water" ? "idle" : "fly";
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
    return { x: p.x, y: p.y, face: p.face, mode: "idle", progress: 0, ...(p.surf ? { surf: true } : {}) };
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

    const active = this.townsfolkFlies.filter((f) => now - f.startedAt
      < (f.spot.terrain === "water" ? SWIMMER_ARRIVAL_MS : FLY_TOTAL_MS));
    const byAddr = new Map(active.map((f) => [f.address, f]));

    for (const [addr, cur] of Object.entries(curShells)) {
      if (!this.prevTownsfolk[addr]) {
        byAddr.set(addr, { address: addr, kind: "in", p: cur.p, spot: cur.spot, startedAt: now });
      } else {
        const existing = byAddr.get(addr);
        if (existing && existing.kind === "in") {
          if (existing.spot.terrain !== cur.spot.terrain) existing.startedAt = now;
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
    // Talk has a firm expiration even in a quiet view; don't debounce its departure.
    const talkEnded = this.sceneResolved.kind === "talk"
      && (this.sceneResolved.group !== next.group || this.sceneResolved.id !== next.id);
    if (this.demo || next.source === "fly" || this.sceneResolved.source === "fly" || talkEnded) {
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

  placedBallActors(regionList, frame, spots, player, allowEncounters, interactionFaces = new Map(), interactingVisible = new Set()) {
    const sceneSpots = frame && new Map(frame.actors.filter((actor) => !actor.hidden && sceneBallId(actor)).map((actor) => [
      sceneBallId(actor),
      { ...actor.anchor, face: actor.face, scale: actor.scale,
        ...(frame.id === "legends" ? { roleSpecies: actor.sprite, footOffset: 0 } : {}),
        offsetX: (actor.visualOffset?.[0] ?? 0) + (actor.pixelOffsetX ?? 0),
        offsetY: (actor.visualOffset?.[1] ?? 0) + (actor.pixelOffsetY ?? 0) },
    ]));
    return ballActorsOf(regionList, spots, {
      overrides: sceneSpots,
      decorate: (_id, spot, who, root, rootSpot, index) => {
        if (who === root.ko) return { ...spot, face: faceX(spot.x, rootSpot.x), footOffset: 4 + 4 * D };
        const face = interactionFaces.get(who.address) ?? (index == null ? monFaceAt(root, spot, player, allowEncounters)
          : subFaceAt(rootSpot, spot, allowEncounters && subBattle(who, rootSpot, index, interactingVisible), player, allowEncounters));
        return { ...spot, face };
      },
    });
  }

  syncEvolutionActors({ regionList, list, spots, frame, arriving, animated }) {
    const anchors = new Map((frame
      ? frame.actors.filter((actor) => scenePartner(actor) && !actor.hidden).map((actor) => [actor.person.address, {
        ...actor.anchor, terrain: actor.terrain ?? "land", face: actor.face,
        visualOffset: actor.visualOffset, pixelOffsetX: actor.pixelOffsetX, pixelOffsetY: actor.pixelOffsetY,
      }])
      : list.filter((p) => p.kind === "agent").map((p) => [p.address, spots[p.address]]))
      .filter(([address]) => !arriving.has(address)));
    this.evoPeople = [];
    const skipped = new Map();
    for (const p of regionList) {
      if (!p.evoDisplay) continue;
      const { token } = p.evoDisplay;
      if (!animated || !anchors.has(p.address) || this.evoSkipped.get(p.address) === token) skipped.set(p.address, token);
      else {
        this.evoPeople.push(p);
        const anchor = anchors.get(p.address);
        if (evolutionIsStationary(p.evoDisplay)) {
          anchors.set(p.address, { ...anchor, ...evolutionAnchor(p, anchor, this.evoAnchors.get(p.address)) });
        }
      }
    }
    this.evoAnchors = anchors;
    this.evoSkipped = skipped;
  }

  render(cx) {
    const X = this.X;
    if (checking()) {
      this.ballState = createBallState();
      const town = X.art.towns[X.towns[0].key];
      return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
        .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(town.w * T).h(town.h * T))
        .child(div().id("hm-check-world-cast").absolute().left(24).top(24).px(8).py(5).bg(P.sea).border(2).border_color(P.gold)
          .child(txt("TRAINER + TREECKO", { size: 13, color: P.paper, shadow: P.line })));
    }
    const now = Date.now(), rayAnim = animOn("world");
    const fxOn = !this.demo && !checking() && rayAnim;
    const preview = !this.demo && this.syncEvolutionDemo(now, animPref());
    if (preview) {
      this.clearInteractionCues();
      this.evoAnchors.clear();
      this.evoScope = null;
      return this.renderEvolutionDemo(preview, now, cx);
    }
    this.showRngReport(now);
    const demoStage = this.demo ? this.captureStage : this.syncSootopolisDemo(cx, now, rayAnim);
    if (demoStage) {
      this.ray = null;
      const demoCastList = cast(X, { demo: true, demoScene: "legends" });
      const demoResolved = resolveScene(demoCastList, { focusedAddress: demoCastList[0]?.address ?? null });
      const demoTownMap = X.art.locations?.legends;
      const demoFocused = demoCastList[0] ?? null;
      const demoPlan = demoTownMap ? planScene({ resolved: demoResolved, map: demoTownMap, focusedPerson: demoFocused, townInfo: demoTown(X) }) : null;
      const demoFrame = demoPlan ? sceneFrame(demoPlan, demoStage.tick, rayAnim, { forceRay: demoStage.forceRay }) : null;
      if (demoTownMap && demoFrame) {
        this.clearInteractionCues();
        this.ballState = createBallState();
        this.evoPeople = [];
        this.evoAnchors.clear();
        this.evoScope = null;
        this.ensureAnimTicker(cx);
        this.selectedSub = null;
        this.speechTargets = [];
        this.hasDotsEmote = this.hasWorkingShell = this.sceneMotionActive = false;
        this.dialogueContext = { frame: true, addresses: new Set() };
        this.invalidateGreetings(now);
        this.syncDialogue(null, false, now, cx);
        return this.renderSootopolisDemo({
          X, town: demoTownMap, frame: demoFrame, focusedPerson: demoFocused, anim: rayAnim, now, stage: demoStage,
        });
      }
    }
    const fs = this.demo ? null : focused(), allSpaces = this.demo ? [] : spaces(), ps = this.demo ? [] : panes();
    const terminalList = this.demo ? [] : terminals();
    const spaceId = this.demo ? "demo" : fs?.space ?? allSpaces.find((s) => s.active)?.id;
    const rawFlyDest = this.demo ? null : shared(FLY_DEST_KEY);
    if (rawFlyDest?.spaceId && spaceId && rawFlyDest.spaceId !== spaceId) {
      setShared(FLY_DEST_KEY, null);
    }
    const flyDest = rawFlyDest?.spaceId && spaceId && rawFlyDest.spaceId !== spaceId ? null : rawFlyDest;
    const rolls = this.demo ? null : readRolls(shared(ROLLS_KEY));
    const encounters = { rolls, odds: this.demo ? 0 : shinyOdds() };
    const castOpts = { demo: this.demo, demoScene: this.demoScene, spaceList: allSpaces, terminalList, rolls, now };
    const inSpace = (list) => this.demo || !spaceId ? list : list.filter((p) => p.space === spaceId);
    let regionList = cast(X, castOpts), localList = inSpace(regionList);
    if (!this.demo && this.observe(localList, now)) {
      // Re-read after the paired evolution/level writes so this render never flashes the final form.
      regionList = cast(X, castOpts);
      localList = inSpace(regionList);
    }
    if (this.demoSelectedAddr) regionList = localList = localList.map((p) => ({ ...p, focused: p.address === this.demoSelectedAddr }));
    if (!this.demo) setAgentOrder(localList.filter((p) => p.kind === "agent").map((p) => p.address));
    const assignedTowns = this.demo ? {} : towns(X, allSpaces, gitStore.snapshot(), ps);
    const townInfo = this.demo ? demoTown(X) : (assignedTowns[spaceId] ?? X.towns[0]);
    const focusedAddress = fs?.terminal ?? localList.find((person) => person.focused)?.address ?? null;
    const talk = this.demo ? [] : subagentsStore.talk(now, terminalList, ps);
    const ix = buildInteractionIndex(regionList, { talk, now });
    const nextResolved = resolveWorldView({ regionCast: regionList, focusedAddress, spaceId, flyDestination: flyDest, talk, now, index: ix });
    let resolved = this.stableScene(nextResolved, cx);
    let sceneId = resolved.id;
    let ambientSootopolis = !!resolved.ambientSootopolis;
    const rawLocation = resolved.locationKey ?? sceneId;
    let locationKey = rawLocation === "route" ? "route117" : rawLocation;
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
    let sceneCast = sceneTownInfo;
    if (sceneId === "gym" || sceneId === "arena") {
      const staged = sceneLocationFor(X.locations, sceneId, {
        town: sceneTownInfo?.key,
        seed: sceneId === "arena" ? JSON.stringify(resolved.group ?? null) : focusedPerson?.address ?? focusedAddress,
        available: (key) => !!X.art.locations?.[key],
      });
      if (staged) {
        locationInfo = staged;
        locationKey = staged.key;
        sceneMap = town = X.art.locations[staged.key];
        mapKey = staged.key;
        interior = !!staged.interior;
        if (staged.leader) sceneCast = { ...sceneTownInfo, leader: staged.leader, coLeader: staged.coLeader };
      }
    }
    const bindingRequired = sceneId === "arena" || sceneId === "legends";
    const choreographed = !ambientSootopolis && (bindingRequired || town.scene?.choreography === true);
    const arenaKey = sceneId === "arena" ? JSON.stringify([resolved.group, resolved.focus ?? focusedAddress]) : null;
    if (arenaKey !== this.arenaKey) { this.arenaKey = arenaKey; this.arenaPage = 0; }
    let scenePlan = choreographed
      ? planScene({ resolved, map: town, focusedPerson, townInfo: sceneCast, page: this.arenaPage })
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
    const placedRoster = scenePlan
      ? []
      : (sceneId === "town" || ambientSootopolis) ? localList : activityList;
    const nested = new Set(placedRoster.flatMap((p) => (p.subs ?? []).filter((sub) => sub.kind === "terminal").map((sub) => sub.address)));
    const requestedList = placedRoster.filter((p) => p.kind !== "agent" || !nested.has(p.address));
    const evoScope = JSON.stringify([spaceId, mapKey, !!scenePlan]);
    if (evoScope !== this.evoScope) this.evoAnchors.clear();
    this.evoScope = evoScope;
    const needsAnchor = (p) => rayAnim && evolutionIsStationary(p.evoDisplay) && this.evoSkipped.get(p.address) !== p.evoDisplay.token;
    const pinned = new Map(requestedList.filter((p) => needsAnchor(p) && this.evoAnchors.has(p.address))
      .map((p) => {
        const previous = this.evoAnchors.get(p.address);
        return [p.address, evolutionAnchor(p, previous, previous)];
      }));
    const placed = scenePlan
      ? { out: {}, walkSet: new Set((town.walk ?? []).map(([x, y]) => `${x},${y}`)), entityTiles: new Set(scenePlan.entityTiles) }
      : this.demo
        ? placeCast(requestedList, town, "", { demo: true })
        : placeCast(requestedList, town, townInfo.linked ? spaceId : "", { pinned });
    const { out: spots, walkSet, entityTiles } = placed;
    const list = requestedList.filter((person) => spots[person.address]);
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;

    const w = weather(regionList), anim = rayAnim;
    const sceneTick = Math.floor(Math.max(0, now - this.sceneStartedAt) / 420);
    const frame = scenePlan ? sceneFrame(scenePlan, sceneTick, anim) : null;
    if (frame) frame.actors = frame.actors.map((actor) => {
      if (!scenePartner(actor) || !needsAnchor(actor.person)) return actor;
      const lock = this.evoAnchors.get(actor.person.address);
      if (!lock || frame.actors.some((other) => other !== actor && !other.hidden
        && other.anchor.x === lock.x && other.anchor.y === lock.y)) return actor;
      const { x, y, terrain, face, visualOffset, pixelOffsetX, pixelOffsetY } = lock;
      const { presentation } = evolutionAnchor(actor.person, lock, lock);
      entityTiles.add(`${x},${y}`);
      return { ...actor, anchor: { x, y }, terrain, presentation, face, visualOffset, pixelOffsetX, pixelOffsetY };
    });
    const allowEncounters = frame?.allowEncounters ?? town.scene?.allowEncounters ?? true;
    const surfaceVisible = this.demo || (window()?.visible !== false && blockShown("world"));
    const actors = this.placedBallActors(regionList, surfaceVisible ? frame : null, surfaceVisible ? spots : {}, null, allowEncounters);
    const ledger = this.demo ? null : shared(FIELD_KEY);
    this.ballState = trackBallActors(this.ballState, { enabled: fxOn, scope: spaceId,
      surface: JSON.stringify([mapKey, frame?.page ?? 0]), actors, now, ledger: ledger ?? this.ballState.ledger,
      ready: this.demo ? new Set([""]) : readyMachinesOf(allSpaces, machines()) });
    if (!this.demo && this.ballState.ledger !== (ledger ?? null)) setShared(FIELD_KEY, this.ballState.ledger);
    const ballHiddenAddrs = new Set(actors.filter((actor) => actor.kind === "mon" && ballIsHidden(this.ballState, actor.id))
      .map((actor) => actor.address));
    if (frame?.offPage?.length) {
      const onField = (address) => {
        const actor = ix.actors.get(address);
        const id = actor?.source === "sub" ? subBallId(actor.rootAddress, address)
          : actor?.person.kind === "agent" ? monBallId(address) : null;
        return !ballIsHidden(this.ballState, id);
      };
      frame.offPage = frame.offPage.filter(({ a, b }) => onField(a) && onField(b));
    }
    const ixActors = this.interactionActors(list, spots, frame);
    const anchors = new Map([...ixActors].filter(([, entry]) => !ballIsHidden(this.ballState, entry.ballId))
      .map(([address, entry]) => [address, entry.anchor]));
    const options = { now, planLinks: frame?.links, planGroup: resolved.group };
    const relations = interactionFacing(ix, anchors, options);
    const stagger = interactionStagger(relations.links, anchors);
    const shifted = (address, spot) => spot && stagger.has(address) ? { ...spot, x: spot.x + stagger.get(address) } : spot;
    for (const address of stagger.keys()) anchors.set(address, shifted(address, anchors.get(address)));
    const { facing: interactionFaces, interactingVisible, links, membership } = stagger.size
      ? interactionFacing(ix, anchors, options) : relations;
    const drawSpots = stagger.size && !frame ? Object.fromEntries(list.map((p) => {
      const spot = shifted(p.address, spots[p.address]);
      return [p.address, { ...spot, subSpots: spot.subSpots?.map((s, i) => shifted(p.subs[i]?.address, s)) }];
    })) : spots;
    if (frame) frame.actors = frame.actors.map((actor) => {
      const face = interactionFaces.get(actor.person?.address);
      return face && (actor.type !== "walker" || frame.id === "arena")
        ? { ...actor, face, pixelOffsetX: (actor.pixelOffsetX ?? 0) + (stagger.get(actor.person.address) ?? 0) * T } : actor;
    });
    const worldWeather = resolveWorldWeather(w, { ambientSootopolis, frame, interior, sceneMap: !!sceneMap });
    const weatherAllowed = worldWeather.allowed;
    this.observeSky(now, weatherAllowed && !sceneMap && nextResolved.id === "town" && !demoStage, encounters, cx);
    const overworldOnly = !blockShown("middle");
    if (this.selectedSub && ixActors.get(this.selectedSub.address)?.subParent !== this.selectedSub.parent) {
      this.selectedSub = null;
    }
    this.dialogueContext = {
      spaceId, mapKey, split: !overworldOnly, frame: !!frame, focusedAddress,
      focusedActor: localList.find((p) => p.address === focusedAddress),
      addresses: new Set(list.filter((p) => !ballHiddenAddrs.has(p.address)).map((p) => p.address)),
    };
    this.sceneMotionActive = !!scenePlan?.motionActive;
    const target = scenePlan
      ? focusedPerson
      : list.find((p) => p.focused) ?? list.find((p) => p.kind === "agent") ?? list[0] ?? null;
    const look = target ? playerLook(this.demo) : null;
    const rawTargetSpot = frame?.player?.anchor
      ? {
          x: frame.player.anchor.x,
          y: frame.player.anchor.y,
          trainerSpot: frame.player.anchor,
        }
      : target ? spots[target.address] : null;
    const targetSpot = target && rawTargetSpot && target.kind === "agent" && rawTargetSpot.encounterActive && allowEncounters
      && !interactingVisible.has(target.address)
      && (ownBattle(target, rawTargetSpot, interactingVisible)
        || target.subs?.some((sub, i) => subBattle(sub, rawTargetSpot, i, interactingVisible)))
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
        terrain: frame?.player?.terrain,
        hidden: !!frame?.playerHidden,
      },
    );
    const townsfolkFlies = frame
      ? []
      : this.syncTownsfolkFlies(`${spaceId}:${mapKey}`, list, spots, rayAnim, now, cx);
    const groundedPlayer = playerState && playerState.mode !== "fly" ? playerState : null;
    // Lock the actual draw geometry, including Surf offsets and staged facings, for recall.
    if (fxOn) for (const actor of this.placedBallActors(regionList, frame, drawSpots, groundedPlayer, allowEncounters, interactionFaces, interactingVisible)) {
      const tracked = this.ballState.prev.get(actor.id);
      if (!tracked || !actor.spot) continue;
      tracked.spot = actor.spot;
      const fx = this.ballState.fx.get(actor.id);
      if (fx?.kind === "in") fx.spot = actor.spot;
    }
    const townsfolkArriving = new Set(townsfolkFlies.filter((f) => f.kind === "in").map((f) => f.address));
    const flyingInAddrs = new Set([...townsfolkArriving, ...ballHiddenAddrs]);
    this.syncEvolutionActors({ regionList, list, spots, frame, arriving: ballHiddenAddrs, animated: rayAnim });
    const showPartner = (p) => !rayAnim || (p.evoDisplay && this.evoSkipped.get(p.address) === p.evoDisplay.token) ? worldPartner(p) : p;
    this.ensureAnimTicker(cx);
    const facing = !!(target && playerState?.mode === "idle" && !frame && !flyingInAddrs.has(target.address)
      && playerState.face === faceToward(playerState.x, playerState.y, targetSpot.x, targetSpot.y));

    // Camera: on the focused person (or target), else the middle of the town; never past the map's edge.
    const me = target;
    const [ox, oy, tw, th] = town.town;
    const at = frame && playerState?.mode === "run" ? playerState
      : frame?.cameraTile
      ?? (this.demo && !this.demoSelectedAddr ? { x: 33, y: 20 } : (me && spots[me.address]) ? spots[me.address] : { x: ox + tw / 2, y: oy + th / 2 });
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    if (this.demo && !frame) {
      this.speechTargets = [];
      if (!this._demoSpeechSeeded) {
        this._demoSpeechSeeded = true;
        this.speech.demo0 = { text: "Updated src/auth/login.ts to keep session cookie on token refresh.\nRunning: npm test -- auth/login.test.ts", status: "working", at: now };
        this.speech.demo1 = { text: "Apply migration 014_add_sessions.sql to local dev DB? (y/n)", status: "blocked", at: now };
        this.speech.demo2 = { text: "Documented OAuth2 refresh flow in docs/auth.md.", status: "done", at: now };
        this.speech.demo3 = { text: "Ready for the next task.", status: "idle", at: now };
        this.shellState.demo4 = { sentAt: now, cmd: "cargo test --workspace", baseline: "", tagged: true, finished: false, finishedAt: null, exitCode: null, output: "test auth::session_refresh ... ok\nRunning 18 integration tests…", dismissed: false };
        this.shellState.demo5 = { sentAt: now - 4000, cmd: "git status -sb", baseline: "", tagged: true, finished: true, finishedAt: now, exitCode: 0, output: "## main...origin/main\n M mods/herdrmon/world.js", dismissed: false };
        this.shellOutcome.demo5 = { kind: "success", at: now, fromSentAt: now - 4000, autoClearAt: null };
      }
    } else if (overworldOnly && !frame) {
      const targets = list.filter((p) => p.kind === "agent" && (p.rawStatus ?? p.status) !== "idle")
        .map((p) => ({ address: p.address, status: p.rawStatus ?? p.status }));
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
    if (!this.demo && !frame) {
      this.syncShellStatus(list, overworldOnly, now);
    } else {
      this.hasWorkingShell = false;
    }
    this.syncGreetings(regionList, terminalList, allSpaces, now);
    this.syncDialogue(target, facing, now, cx, {
      anim: rayAnim, playerMode: playerState?.mode ?? this.player?.mode, flyingIn: flyingInAddrs,
      demoShell: this.demoGreet ? localList.find((p) => p.kind === "shell") : null,
    });
    const evolutionBox = this.evolutionBox(now);
    const levelNotice = !this.dialogue?.focusOwned && this.msgs.find((m) =>
      m.leadUntil != null && m.from <= now && now < Math.min(m.until, m.leadUntil));
    const dialogue = !evolutionBox && !levelNotice && this.dialogue
      && (this.dialogue = reflowDialogue(this.dialogue, this.dialogueLayout(this.dialogue.choices).cols));
    const greetAddress = dialogue?.greeting ? dialogue.target.address : null;
    const greetSpot = greetAddress ? spots[greetAddress] : null;
    const greetFace = greetSpot && playerState?.mode === "idle" && !frame
      ? faceToward(playerState.x, playerState.y, greetSpot.x, greetSpot.y) : null;
    const msg = dialogue || evolutionBox ? null : levelNotice || (this.demo && this.ray
      ? { text: rayquazaMessage(this.ray.shiny, this.ray.weatherKind) } : this.messageAt(now));

    // Entities sort by their feet so lower ones draw in front; flying trainer & townsfolk render above ground entities.
    const drawList = frame
      ? frame.actors.filter((sceneActor) => !sceneActor.hidden && !ballIsHidden(this.ballState, sceneBallId(sceneActor)))
        .map((sceneActor) => ({ kind: "scene-actor", y: sceneActor.anchor.y, sceneActor }))
      : list
        .filter((p) => p.kind !== "shell" || p.ko || !townsfolkArriving.has(p.address))
        .map((p) => ({ kind: p.kind, y: spots[p.address].y, p }));
    if (playerState && target && playerState.mode !== "fly" && !frame?.playerHidden) {
      drawList.push({ kind: "player", y: playerState.y, p: target, ps: greetFace ? { ...playerState, face: greetFace } : playerState, look });
    }
    for (const fx of this.ballState.fx.values()) drawList.push({ kind: "ball-fx", y: fx.spot.y, fx });
    drawList.sort((a, b) => a.y - b.y);
    const emotes = drawList.flatMap(({ kind, p }) => {
      if (kind !== "shell" && kind !== "agent") return [];
      if (flyingInAddrs.has(p.address)) return [];
      const snapshot = this.snapshotActorDialogue(p);
      if (!overworldOnly) snapshot.shellRun = null;
      const mood = emoteFor(snapshot, overworldOnly);
      return mood ? [{ p, mood }] : [];
    });
    this.hasDotsEmote = emotes.some(({ mood }) => mood === "dots");
    const alignedActors = interactionFaces.size ? this.interactionActors(list, drawSpots, frame, interactionFaces) : ixActors;
    const ixDrawn = new Map([...alignedActors].filter(([address, entry]) =>
      !flyingInAddrs.has(address) && !ballIsHidden(this.ballState, entry.ballId)));
    if (this.selectedSub && !ixDrawn.has(this.selectedSub.address)) this.selectedSub = null;
    const alreadyAlerting = new Set(emotes.filter(({ mood }) => mood === "exclamation").map(({ p }) => p.address));
    const ixCues = this.syncInteractionCues(ixDrawn, membership, links, alreadyAlerting, now, cx);

    const mapEl = div().id("hm-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(this.renderInteractionLinks(links, ixDrawn))
      .children(drawList.map((item) => item.kind === "player"
        ? this.renderPlayer(item.p, item.ps, item.look, anim)
        : item.kind === "scene-actor"
          ? this.renderSceneActor(scenePartner(item.sceneActor)
            ? { ...item.sceneActor, person: showPartner(item.sceneActor.person) } : item.sceneActor, anim)
          : item.kind === "ball-fx"
            ? renderBallFx(X, item.fx, now, "hm")
            : this.person(showPartner(item.p), drawSpots[item.p.address], anim, target?.address === item.p.address && facing, groundedPlayer,
              allowEncounters, { ...encounters, map: town }, {
                greetingTarget: item.p.address === greetAddress, ballHidden: ballHiddenAddrs.has(item.p.address),
                townspersonFlying: townsfolkArriving.has(item.p.address), interactionFaces, interactingVisible, look,
              })))
      .when(!!frame, (e) => e.children(this.renderSceneEffects(frame, anim)))
      .when(townsfolkFlies.length > 0, (e) => e.children(townsfolkFlies.flatMap((f) => this.renderTownspersonFly(f, now))))
      .when(!!(playerState && target && playerState.mode === "fly" && !frame?.playerHidden),
        (e) => e.children(this.renderFly(target, playerState, look)))
      // Draw hit targets after decorative sprites, sparkles and KO stars.
      .children(emotes.filter(({ p }) => !ixCues.has(p.address))
        .map(({ p, mood }) => this.renderActorEmote(p, drawSpots[p.address], mood, anim, now, overworldOnly)))
      .children(this.renderInteractionCues(ixCues, ixDrawn))
      .when(!!this.selectedSub, (e) => e.children(this.renderSelectedSubBubble(ixDrawn, camX, camY, vw, vh, now)));

    const doorOpacity = this.doorFade && now < this.doorFade.until
      ? Math.max(0, Math.min(0.94, ((this.doorFade.until - now) / DOOR_FADE_MS) * 0.94))
      : 0;
    const sceneLabel = ambientSootopolis ? "SOOTOPOLIS CITY" : locationInfo?.name;
    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(anim ? mapEl.transition("left", { duration: 700, easing: "ease-out" }).transition("top", { duration: 700, easing: "ease-out" }) : mapEl)
      .when(!!sceneMap && !!sceneLabel, (e) => e.child(div().absolute().left(10).top(10).px(8).py(4).bg("#000000b0").border(2).border_color(P.gold)
        .child(txt(sceneLabel, { size: 13, color: P.paper, shadow: P.line }))))
      .when(frame?.pages > 1, (e) => e.child(this.renderArenaPager(frame)))
      .when(frame?.weather === "rain", (e) => e.children(this.rain(vw, vh, anim, false)))
      .when(weatherAllowed && !this.ray && worldWeather.kind === "drought", (e) => e.children(this.drought(vw, vh, anim)))
      .when(weatherAllowed && !this.ray && worldWeather.kind === "rain", (e) => e.children(this.rain(vw, vh, anim)))
      .when(!!this.ray, (e) => e.children(this.rayquaza(vw, vh, rayAnim)))
      .when(doorOpacity > 0, (e) => e.child(div().id("hm-door-fade").absolute().left(0).right(0).top(0).bottom(0)
        .bg(P.line).opacity(doorOpacity)))
      .when(!!msg, (e) => e.child(div().absolute().left(8).right(8).bottom(8).child(
        textWindow(X, this.frameN(), txt(msg.text, { size: 16 }).whitespace_normal()))))
      .when(!!dialogue, (e) => e.child(this.renderDialogue(rayAnim, dialogue)))
      .when(!!evolutionBox, (e) => e.child(this.renderEvolutionDialogue(evolutionBox)));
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
      if (out && !this.holdsShellOutcome(p.address, out)
        && ((!overworldOnly && !prev?.focused && p.focused) || (out.autoClearAt && now >= out.autoClearAt))) {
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

  miniEmote(bg, border, child) {
    return div().relative().w(16 * D).h(12 * D).bg(bg).border(2).border_color(border).rounded(5)
      .flex().items_center().justify_center().child(child)
      .child(div().absolute().left(8 * D - 3).bottom(-4).w(6).h(4).bg(border)
        .child(div().absolute().left(1).top(0).w(4).h(3).bg(bg)));
  }

  renderDotsEmote(anim, now) {
    const dots = anim ? Math.floor(now / 420) % 4 : 3;
    const dotSize = Math.max(3, Math.round(1.6 * D));
    return this.miniEmote(P.paper, P.line, div().flex().items_center().gap(D)
      .children([0, 1, 2].map((i) => div().size(dotSize).rounded(1).bg(i < dots ? P.ink : "#00000000"))));
  }

  renderActorEmote(p, s, mood, anim, now, clickable) {
    const X = this.X, id = `hm-${p.address}-emote`;
    const isShell = p.kind === "shell", sleeping = mood === "zzz";
    const key = s.terrain === "water" ? swimmerKey(X, p.trainer) : p.trainer;
    const { top: py } = fieldSpriteBox(s, { tile: T, scale: D,
      ...(isShell ? { ...walkerSize(X, key), footOffset: 0 } : { presentation: fieldPresentation(p, s) }) });
    const px = s.x * T + T / 2;
    const left = px - 8 * D + (sleeping ? 12 * D : 0);
    const top = py + (sleeping ? 2 : isShell ? -8 : p.customFile ? -12 : -6) * D;
    let visual, lift = -4, period = 700;
    if (mood === "dots") {
      visual = this.renderDotsEmote(anim && !this.demo, now);
      lift = -3; period = 840;
    } else if (mood === "check") {
      const points = [[3, 5], [4, 6], [5, 7], [6, 6], [7, 5], [8, 4], [9, 3], [10, 2]];
      visual = this.miniEmote("#e4f8ec", "#1b8a4b", div().relative().w(14 * D).h(9 * D)
        .children(points.map(([x, y]) => div().absolute().left(x * D).top(y * D).size(D + 1).bg("#1b8a4b"))));
    } else if (sleeping) {
      visual = div().relative().child(txt("zZz", { size: 14, color: P.paper, shadow: P.line }));
      visual = anim ? visual.loop("opacity", { from: 0.45, to: 1, period: 1400 }) : visual.opacity(0.85);
      lift = -6 * D; period = 1400;
    } else {
      visual = div().relative().child(effect(X, X.art.effects[mood] ? mood : "exclamation", `${id}-fx`, 500, anim));
      if (mood !== "heart") { lift = -6; period = 500; }
    }
    // Cover the complete bob path so the emote remains clickable throughout the animation.
    const hit = div().id(id).absolute().left(left).top(top + lift).w(16 * D).h(16 * D - lift)
      .child(div().absolute().top(-lift).left(0).child(anim ? visual.loop("top", { from: 0, to: lift, period }) : visual));
    if (!clickable) return hit;
    return hit.cursor_pointer()
      .on_mouse_down("left", (_e, c) => c.stop_propagation())
      .on_click((_e, c) => {
        c.stop_propagation();
        this.openTalk(p, { cx: c, focus: true });
      });
  }

  interactionActors(list, spots, frame, facing = new Map()) {
    const actors = new Map(), X = this.X;
    const add = (person, anchor, { actor, subParent = null, ballId = null } = {}) => {
      if (!person || !anchor) return;
      const swimmer = anchor.terrain === "water" ? swimmerKey(X, person.trainer) : person.trainer;
      const walkerKey = actor?.type === "walker" ? actor.sprite : person.kind === "shell" ? swimmer : null;
      const { top, h, center } = fieldSpriteBox(anchor, { tile: T, scale: actor?.scale ?? D,
        ...(walkerKey ? { ...walkerSize(X, walkerKey), footOffset: 0 }
          : { presentation: fieldPresentation(person, actor ?? anchor) }),
        face: facing.get(person.address) ?? actor?.face,
        offsetX: (actor?.visualOffset?.[0] ?? 0) + (actor?.pixelOffsetX ?? 0),
        offsetY: (actor?.visualOffset?.[1] ?? 0) + (actor?.pixelOffsetY ?? 0),
      });
      actors.set(person.address, { anchor, person, subParent, ballId, top, h, center });
    };
    if (frame) {
      for (const actor of frame.actors) if (!actor.hidden) {
        add(actor.person, actor.anchor, { actor, subParent: actor.subParent, ballId: sceneBallId(actor) });
      }
    } else for (const person of list) {
      const spot = spots[person.address];
      add(person, spot, { ballId: person.kind === "agent" ? monBallId(person.address) : null });
      for (const [i, sub] of (person.subs ?? []).entries()) {
        add(sub, spot?.subSpots?.[i], { subParent: person.address, ballId: subBallId(person.address, sub.address) });
      }
    }
    return actors;
  }

  renderInteractionLinks(links, actors) {
    const out = [];
    const drawn = links.filter(({ a, b }) => actors.has(a) && actors.has(b));
    const limit = Math.max(1, Math.min(12, Math.floor(96 / drawn.length)));
    for (const { a, b } of drawn) {
      const start = actors.get(a), end = actors.get(b);
      const dots = linkDots(start.center, end.center, { limit });
      for (const { x, y } of dots) out.push(div().id(`hm-ix-link-${out.length}`).absolute()
        .left(x - 2).top(y - 2).size(4).rounded(2).bg("#f8d038d0").border(1).border_color("#30303080"));
    }
    return out;
  }

  renderArenaPager(frame) {
    const turn = (step) => (_e, cx) => {
      this.arenaPage = (frame.page + step + frame.pages) % frame.pages;
      cx.stop_propagation();
      cx.notify();
    };
    const button = (id, label, step) => div().id(id).px(6).cursor_pointer().on_click(turn(step))
      .child(txt(label, { size: 14, color: P.paper, shadow: P.line }));
    return div().id("hm-arena-pages").absolute().right(8).top(8).flex().items_center().gap(4)
      .bg(P.seaLo).border(2).border_color(P.gold)
      .child(button("hm-arena-prev", "‹", -1))
      .child(txt(`${frame.page + 1}/${frame.pages} · ${frame.offPage.length} off-page links`,
        { size: 12, color: P.paper, shadow: P.line })
        .tooltip(frame.offPage.map(({ a, b }) => `${a} ↔ ${b}`).join("\n") || "No links leave this page"))
      .child(button("hm-arena-next", "›", 1));
  }

  clearInteractionCues() {
    this.ixSeen.clear();
    this.ixTimer?.timer?.cancel?.();
    this.ixTimer = null;
  }

  syncInteractionCues(actors, membership, links, alreadyAlerting, now, cx) {
    const cues = new Set();
    if (this.demo || checking() || window()?.visible === false || !blockShown("world")) {
      this.clearInteractionCues();
      return cues;
    }
    const active = new Set();
    for (const { a, b } of links) if (actors.has(a) && actors.has(b)) { active.add(a); active.add(b); }
    const next = new Map();
    let at = Infinity;
    for (const address of active) {
      const groups = membership.get(address), seen = this.ixSeen.get(address);
      const entered = [...groups].some((group) => !seen?.groups.has(group));
      const until = alreadyAlerting.has(address) ? 0 : entered ? now + INTERACTION_CUE_MS : seen?.until ?? 0;
      next.set(address, { groups, until });
      if (until > now) { cues.add(address); at = Math.min(at, until); }
    }
    this.ixSeen = next;
    if (this.ixTimer?.at !== at) {
      this.ixTimer?.timer?.cancel?.();
      this.ixTimer = null;
      if (Number.isFinite(at)) {
        const pending = { at };
        this.ixTimer = pending;
        pending.timer = cx.timer.after(at - now, (liveCx) => {
          if (this.ixTimer !== pending) return;
          this.ixTimer = null;
          liveCx.notify();
        });
      }
    }
    return cues;
  }

  renderInteractionCues(cues, actors) {
    const X = this.X, art = X.art.effects.exclamation;
    if (!art) return [];
    return [...cues].map((address) => {
      const { top, center } = actors.get(address), id = `hm-ix-cue-${address}`;
      return div().id(id).absolute().left(center.x - art.fw * D / 2).top(top - 10 * D)
        .child(effect(X, "exclamation", `${id}-fx`, 500, false));
    });
  }

  renderSelectedSubBubble(actors, camX, camY, vw, vh, now) {
    const sel = this.selectedSub;
    if (!sel) return [];
    const placed = actors.get(sel.address);
    if (placed?.subParent !== sel.parent) return [];
    const sub = placed.person;
    const X = this.X, ui = uiFont();
    const isHook = isHookSubagent(sub);
    const sourceLabel = subagentSourceLabel(sub);
    const st = STATE[sub.status] ?? STATE.idle;
    const shortId = shortSubId(sub);
    const elapsed = sub.startedAt ? formatElapsedMs((sub.finishedAt ?? now) - sub.startedAt) : null;
    const bw = Math.min(310, Math.max(240, Math.round(vw * 0.28)));
    const hasTask = !!sub.task;
    const bh = hasTask ? 118 : 88;
    const sy = placed.top;
    const minX = Math.round(camX + 8);
    const maxX = Math.max(minX, Math.round(camX + vw - bw - 8));
    const minY = Math.round(camY + 8);
    const maxY = Math.max(minY, Math.round(camY + vh - bh - 8));
    const bx = Math.max(minX, Math.min(maxX, Math.round(placed.center.x - bw / 2)));
    const above = sy - bh - 14 >= minY;
    const by = Math.max(minY, Math.min(maxY, above ? sy - bh - 14 : sy + placed.h + 8));

    const actionBtn = (bid, label, bg, fg, onClick, tip) => div().id(bid).px(6).py(2).rounded(3)
      .bg(bg).border(1).border_color(P.line).cursor_pointer()
      .hover((h) => h.bg(P.pick).border_color(P.gold))
      .on_mouse_down("left", (_e, c) => c?.stop_propagation?.())
      .tooltip(tip)
      .on_click(onClick)
      .child(div().font_family(ui).text_size(uiSz(10.5)).text_color(fg).child(label));

    return [div().id(`hm-sub-bubble-${sub.subagentId}`).absolute().left(bx).top(by).w(bw)
      .on_mouse_down("left", (_e, c) => c?.stop_propagation?.())
      .child(div().absolute().left(3).top(3).right(-3).bottom(-3).bg("#00000048").rounded(5))
      .child(div().relative().w_full().bg(P.paper).border(2).border_color(P.line).rounded(5).overflow_hidden()
        .child(div().flex().items_center().justify_between().gap(6).px(8).py(3).bg(P.cream).border_b(1).border_color(P.shade)
          .child(div().flex().items_center().gap(5).min_w(0).flex_1()
            .child(div().w(7).h(7).rounded(4).flex_none().bg(st.color))
            .child(div().min_w(0).truncate().child(txt(clip(upper(sub.name || shortId), 16), { size: 11.5, color: P.ink, shadow: null })))
            .child(div().font_family(ui).text_size(uiSz(9.5)).text_color(P.seaLo).flex_none().child(shortId)))
          .child(div().flex().items_center().gap(4).flex_none()
            .when(!!elapsed, (e) => e.child(div().font_family(ui).text_size(uiSz(9.5)).text_color(P.ink).child(elapsed)))
            .child(div().px(5).py(0).rounded(2).bg(st.color)
              .child(div().font_family(ui).text_size(uiSz(9.5)).text_color(P.line).child(st.word)))
            .child(div().id("hm-sub-bubble-close").px(4).py(0).rounded(2).cursor_pointer()
              .font_family(ui).text_size(uiSz(11)).text_color(P.ink)
              .hover((h) => h.bg("#00000018"))
              .on_click((_e, c) => { c?.stop_propagation?.(); this.selectedSub = null; c?.notify?.(); })
              .child("×"))))
        .child(div().px(8).py(5).flex().flex_col().gap(3)
          .child(div().font_family(ui).text_size(uiSz(11)).text_color(P.seaLo).truncate()
            .child(`${sourceLabel}${sub.model ? ` · ${sub.model}` : ""} · parent ${sub.parent}`))
          .when(hasTask, (e) => e.child(div().font_family(ui).text_size(uiSz(11.5)).text_color(P.line).whitespace_normal()
            .child(clip(sub.task, 140)))))
        .child(div().px(7).py(4).bg(P.cream).border_t(1).border_color(P.shade).flex().items_center().justify_between().gap(4)
          .child(div().flex().items_center().gap(4)
            .child(actionBtn("hm-subb-inspect", "Inspect", P.seaHi, P.paper, (e) => {
              if (!this.demo) openSubagentInspector(sub, { edition: X.key, anchor: e?.bounds ?? null });
            }, "Open floating transcript/output inspector"))
            .child(actionBtn("hm-subb-pane", "Pane ▸", P.seaLo, P.paper, () => {
              if (!this.demo) openSubagentPane(sub, { edition: X.key, place: "right" });
            }, isHook ? "Open transcript inspector in a split pane" : "Open sub-agent terminal in a split pane")))
          .child(div().flex().items_center().gap(4)
            .child(actionBtn("hm-subb-reply", "Reply…", P.versionLo, P.paper, (e) => {
              dialogWithSubagent(sub, { edition: X.key, anchor: e?.bounds ?? null, demo: this.demo });
            }, isHook ? `Send message to parent (${sub.parent})` : `Send message to ${sub.subagentId}`))
            .child(actionBtn("hm-subb-stop", "Stop", "#9c3024", P.paper, async (_e, c) => {
              if (!this.demo) await stopSubagent(sub);
              this.selectedSub = null;
              c?.notify?.();
            }, isHook ? `Interrupt parent turn (${sub.parent})` : `Interrupt sub-agent ${sub.subagentId}`)))))];
  }

  renderPlayer(target, ps, look, anim) {
    const X = this.X;
    const focus = (_e, cx) => this.focusEntity(target, cx);
    if (ps.surf) {
      const { left, top } = fieldSpriteBox(ps, { tile: T, scale: D, footOffset: 0, presentation: "surf" });
      return div().id("hm-player").absolute().left(Math.round(left)).top(Math.round(top)).cursor_pointer().on_click(focus)
        .child(surfStack(X, null, ps.face, { id: "hm-player-surf", anim, look, player: true }));
    }
    const running = ps.mode === "run";
    const key = running ? look.runKey : look.walkKey;
    const shoeKey = running ? look.runShoeKey : look.walkShoeKey;
    const { w: sw, h: sh } = walkerSize(X, key);
    const left = Math.round(ps.x * T + (T - sw) / 2);
    const top = Math.round((ps.y + 1) * T - sh);
    return div().id("hm-player").absolute().left(left).top(top).cursor_pointer().on_click(focus)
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
    if (s.terrain === "water") {
      const key = swimmerKey(X, p.trainer), { w, h } = walkerSize(X, key);
      const u = Math.min(1, elapsed / SWIMMER_ARRIVAL_MS), id = `hm-townsperson-water-${p.address}`;
      const tiles = fieldSpriteBox(s, { tile: T, scale: D, w, h, footOffset: 0 });
      const face = faceToward(s.x, s.y, s.trainerSpot.x, s.trainerSpot.y);
      return [div().id(id).absolute().left(tiles.left).top(tiles.top).w(w).h(h)
        .child(walker(X, key, face, false, `${id}-swimmer`).opacity(kind === "in" ? u : 1 - u))
        .child(waterRipple(X, `${id}-splash`, false, D, Math.min(4, Math.floor(u * 5)), "water_surfacing")
          .absolute().left(0).bottom(-3 * D).opacity(1 - u))];
    }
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
      trEl = trEl.cursor_pointer().on_click((_e, cx) => this.onActorClick(p, cx, false));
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
    const partner = scenePartner(actor);
    const evolving = partner && anim && evolutionIsStationary(actor.person.evoDisplay);
    const focus = actor.preview ? null : actor.subParent && actor.person
      ? (_e, cx) => {
        cx?.stop_propagation?.();
        const { address } = actor.person;
        if (this.selectedSub?.address === address && this.selectedSub.parent === actor.subParent) this.selectedSub = null;
        else this.selectedSub = { parent: actor.subParent, address };
        cx?.notify?.();
      }
      : partner && actor.person.evolving ? (_e, cx) => this.focusEvolution(actor.person, cx)
        : actor.person?.kind ? (_e, cx) => this.focusEntity(actor.person, cx) : null;
    let left, top, body;
    if (actor.type === "walker") {
      const { w, h } = walkerSize(X, actor.sprite);
      left = Math.round(x * T + (T - w) / 2 + offX + shiftX);
      top = Math.round((y + 1) * T - h + offY + shiftY);
      const walk = anim && (actor.mode === "roam" || actor.animate);
      body = walker(X, actor.sprite, actor.face, walk, `${actor.id}-walker`, D, { period: actor.animate ? 900 : undefined });
    } else {
      const scale = actor.scale ?? D;
      const size = 32 * scale;
      left = Math.round(x * T + (T - size) / 2 + offX + shiftX);
      top = Math.round((y + 1) * T - size + 4 + offY + shiftY);
      const hop = anim ? (actor.hop ?? (actor.role === "challenge" || actor.role === "propose" ? "fast" : false)) : false;
      body = partner
        ? (evolving ? renderEvolution : partnerIcon)(X, actor.person, hop, `${actor.id}-icon`, scale, actor.face)
        : icon(X, actor.sprite, hop, `${actor.id}-icon`, scale, !!actor.person?.shiny, actor.face);
    }
    let el = div().id(actor.id).absolute().left(left).top(top).child(body);
    if (actor.subParent && actor.person) {
      el = el.on_mouse_down("left", (_e, cx) => cx?.stop_propagation?.())
        .tooltip(`${actor.person.name || shortSubId(actor.person)} · ${actor.person.status}\nClick for actions (open pane, reply, stop)`);
    }
    if (focus) el = el.cursor_pointer().on_click(focus);
    if (anim && !evolving && (actor.mode === "roam" || actor.sprite === "rayquaza")) {
      el = el.transition("left", { duration: 360, easing: "ease-out" })
        .transition("top", { duration: 360, easing: "ease-out" });
    }
    const out = [el];
    if (actor.mode === "rest" && !evolving) {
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

  renderWildAttack(attacker, from, target, anim, id, { rolls, odds, map }) {
    const X = this.X;
    const encounter = wildEncounter(encounterPoolAt(X.wild, map, target), rolls, attacker, odds, this.demo);
    if (!encounter) return [];
    const { species: wild, shiny: wildShiny } = encounter;
    const wx = target.x * T + (T - 32 * D) / 2;
    const wy = (target.y + 1) * T - 32 * D + 4;
    const wildFace = target.x > from.x ? "left" : "right";
    const out = [
      div().id(`${id}-g`).absolute().left(target.x * T + (T - 16 * D) / 2).top(target.y * T + 4)
        .child(target.terrain === "water" ? waterRipple(X, `${id}-ge`, anim, D, null, "water_surfacing")
          : effect(X, "tall_grass", `${id}-ge`, 600, anim)),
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

  person(p, s, anim, greeted, playerPos, allowEncounters, encounters, {
    greetingTarget = false, ballHidden = false, townspersonFlying = false,
    interactionFaces = new Map(), interactingVisible = new Set(), look,
  } = {}) {
    const X = this.X, id = `hm-${p.address}`;
    const talk = (_e, cx) => this.onActorClick(p, cx, greeted);
    const working = p.status === "working";
    const out = [];
    if (p.kind === "shell") {
      const wet = s.terrain === "water", key = wet ? swimmerKey(X, p.trainer) : p.trainer;
      const { w: sw, h: sh } = walkerSize(X, key);
      const left = s.x * T + (T - sw) / 2, top = (s.y + 1) * T - sh;
      const faceTarget = greetingTarget && playerPos?.mode === "idle" ? playerPos : greeted || wet ? s.trainerSpot : null;
      const face = interactionFaces.get(p.address) ?? (faceTarget && (faceTarget.x !== s.x || faceTarget.y !== s.y)
        ? faceToward(s.x, s.y, faceTarget.x, faceTarget.y)
        : "down");
      const sr = (this.demo || !this.dialogueContext.split) ? this.shellState[p.address] : null;
      const shellWorking = working || !!(sr && !sr.finished && !sr.dismissed);
      if (!townspersonFlying) out.push(div().id(`${id}-t`).absolute().left(left).top(top).cursor_pointer().on_click(talk)
        .child(walker(X, key, face, anim && shellWorking, `${id}-w`))
        .when(wet, (e) => e.child(waterRipple(X, `${id}-ripple`, anim).absolute().left(0).bottom(-3 * D))));
      const sparkle = X.art.effects.sparkle;
      if (!townspersonFlying && !shellWorking && this.shellOutcome[p.address]?.kind === "success" && sparkle) {
        out.push(div().absolute().left(s.x * T + T / 2).top(top - 12 * D)
          .child(flick(X, sparkle.file, sparkle.fw, sparkle.fh, sparkle.frames, 2, anim ? 3 : null, 500, `${id}-shsp`)));
      }
      if (p.ko && s.koSpot) {
        const kx = s.koSpot.x * T + (T - 32 * D) / 2;
        const ky = (s.koSpot.y + 1) * T - 32 * D + 4 + 4 * D;
        const koFace = faceX(s.koSpot.x, s.x);
        const koEl = div().id(`${id}-ko`).absolute().left(kx).top(ky).cursor_pointer().on_click(talk)
          .child(fieldPartner(X, p.ko, s.koSpot, koFace, { id: `${id}-koi`, anim, look }));
        out.push(anim ? koEl.loop("opacity", { from: 0.45, to: 0.78, period: 1100 }) : koEl.opacity(0.65));
        out.push(div().id(`${id}-kost`).absolute().left(kx + 16 * D).top(ky - 2 * D).children(koStars(`${id}-kost-i`, anim, 1.3)));
        out.push(div().id(`${id}-kotag`).absolute().left(kx + 20 * D).top(ky + 20 * D).px(3).bg(P.blocked).border(1).border_color(P.line).rounded(2)
          .child(txt("KO", { size: 9, color: P.paper, shadow: null, scale: false })));
      }
      if (p.focused && !townspersonFlying) out.push(div().absolute().left(left - 40).w(sw + 80).top(top + sh + 2).flex().justify_center()
        .child(div().px(4).bg("#000000a0").child(txt(clip(upper(p.tabName || p.name), 14), { size: 12, color: P.paper, shadow: "#000000" }))));
      return div().absolute().left(0).top(0).children(out);
    }

    // Agent Pokémon stands alone on its walkable tile (no random trainer), facing its opponent when
    // working, or else facing the player trainer.
    const evolving = anim && evolutionIsStationary(p.evoDisplay);
    const wildActive = allowEncounters && !evolving && ownBattle(p, s, interactingVisible);
    const click = p.evolving ? (_e, cx) => this.focusEvolution(p, cx) : talk;
    const monFace = interactionFaces.get(p.address) ?? monFaceAt(p, s, playerPos, !evolving && allowEncounters);
    const { left: px, top: py } = fieldSpriteBox(s, { tile: T, scale: D, presentation: fieldPresentation(p, s) });
    if (!ballHidden) out.push(div().id(`${id}-p`).absolute().left(px).top(py).cursor_pointer().on_click(click)
      .child(fieldPartner(X, p, s, monFace, { id: `${id}-pi`, anim, evolving, hop: shouldHop(p, anim), look })));
    if (p.shiny && !ballHidden && !evolving) {
      const sp = shinySparkle(X, `${id}-psp`, anim);
      if (sp) out.push(div().absolute().left(px - 2).top(py).child(sp));
    }
    if (wildActive) {
      out.push(...this.renderWildAttack(p, s, s.wildSpot, anim, id, encounters));
    }
    // Sub-agents: placed strictly on verified walkable neighbor tiles.
    (s.subSpots ?? []).forEach((sb, i) => {
      const sub = p.subs[i];
      if (!sub || ballIsHidden(this.ballState, subBallId(p.address, sub.address))) return;
      const { left: sx, top: sy } = fieldSpriteBox(sb, { tile: T, scale: D, presentation: fieldPresentation(sub, sb) });
      const subTarget = allowEncounters ? subBattle(sub, s, i, interactingVisible) : null;
      const subFace = interactionFaces.get(sub.address) ?? subFaceAt(s, sb, subTarget, playerPos, allowEncounters);
      out.push(div().id(`${id}-s${i}`).absolute().left(sx).top(sy).cursor_pointer()
        .tooltip(`${sub.name || shortSubId(sub)} · ${sub.status}\nClick for actions (open pane, reply, stop)`)
        .on_mouse_down("left", (_e, c) => c?.stop_propagation?.())
        .on_click((_e, c) => {
          c?.stop_propagation?.();
          if (this.selectedSub?.address === sub.address) this.selectedSub = null;
          else this.selectedSub = { parent: p.address, address: sub.address };
          c?.notify?.();
        })
        .child(fieldPartner(X, sub, sb, subFace, { id: `${id}-si${i}`, anim, hop: anim && sub.status === "working" ? "fast" : false, look })));
      if (sub.shiny) {
        const ssp = shinySparkle(X, `${id}-ssp${i}`, anim);
        if (ssp) out.push(div().absolute().left(sx - 2).top(sy).child(ssp));
      }
      if (subTarget) out.push(...this.renderWildAttack(sub, sb, subTarget, anim, `${id}-s${i}`, encounters));
    });
    const sp = X.art.effects.sparkle;
    if (!ballHidden && !evolving && p.status === "done" && sp) {
      out.push(div().absolute().left(px + 18 * D).top(py + 4).child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `${id}-sp`)));
    }
    // A nameplate under the focused Pokémon (shifted below wildSpot if the opponent is directly underneath).
    const nameY = wildActive && s.wildSpot.y > s.y && Math.abs(s.wildSpot.x - s.x) <= 1 ? s.wildSpot.y : s.y;
    if (p.focused && !ballHidden) out.push(div().absolute().left(px - 32).w(32 * D + 64).top((nameY + 1) * T + 2).flex().justify_center()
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
    const X = this.X, w = X.art.walkers[key], n = walkerCols(w), cw = w.fw * D, ch = w.fh * D;
    const front = walkerFrames(w, "down").slice(1);
    const one = (i, sid) => div().id(sid).relative().w(cw).h(ch).overflow_hidden()
      .child(image(`${X.dir}/${w.file}`).absolute().left(-i * cw).top(0).w(n * cw).h(ch));
    if (!anim || front[b] == null) return one(front[a], `${key}-a`);
    return div().relative().w(cw).h(ch)
      .child(one(front[a], `${key}-a`).absolute().left(0).top(0).loop("opacity", { from: 7, to: -6, period, easing: "linear" }))
      .child(one(front[b], `${key}-b`).absolute().left(0).top(0).loop("opacity", { from: -6, to: 7, period, easing: "linear" }));
  }

  // Its overworld frames are the Sky Pillar awakening (coiled), so it flies as its battle sprite,
  // gliding right to left with a slow bob over a darkened sky.
  rayquaza(vw, vh, anim) {
    const { phase, position, shiny } = this.ray;
    const motion = anim && position == null;
    const left = !anim ? Math.round((vw - 64 * D) / 2)
      : position != null ? Math.round(vw + 40 - (vw + 320) * position)
        : phase === 0 ? vw + 40 : -280;
    const bob = div().id("hm-ray-bob").relative().child(rayquazaSprite(this.X, "hm-ray", shiny, motion));
    const el = div().id("hm-ray").absolute().top(4).left(left).child(motion ? bob.loop("top", { from: 0, to: 18, period: 1400 }) : bob);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#06101c68"),
      motion ? el.transition("left", { duration: 6500, easing: "linear" }) : el,
    ];
  }
}
