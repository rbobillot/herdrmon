import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import * as S from "../mods/herdrmon/spaces.js";
import { isShiny, isShinyPid, shinyOddsOf, shinyThreshold, trainerId, trainerIds, SHINY_ODDS } from "../mods/herdrmon/shiny.js";
import { advance, createRng, step } from "../mods/herdrmon/rng.js";
import * as Balls from "../mods/herdrmon/balls.js";
import * as Sky from "../mods/herdrmon/rayquaza.js";
import * as Ix from "../mods/herdrmon/interactions.js";
import * as Field from "../mods/herdrmon/field.js";
import * as PcModel from "../mods/herdrmon/pc-model.js";
import * as WalkerFrames from "../mods/herdrmon/walker-frames.js";
import * as Choreography from "../mods/herdrmon/scene-choreography.js";
import { SOOTOPOLIS_DEMO_KEY, sootopolisDemoPlaying } from "../mods/herdrmon/demo-scenes.js";
import { createOverlayTracker } from "../mods/herdrmon/overlay-toggle.js";
import { sceneLocationFor, resolveWorldView, resolveWorldWeather } from "../mods/herdrmon/scenes.js";
import {
  RNG_REPORT_KEY, ROLLS_CAP, ROLLS_KEY, agentRollKey, ballOf, collectRollCandidates, formatRngPosition, formatRngReport,
  encounterPoolAt, formatTrainerId, hookRollKey, legacyEntries, mergeRolls, pruneRolls, readRolls, reconcileWild, shinyOf, shinyOfPid,
  spaceKeyOf, wildEncounter,
} from "../mods/herdrmon/rolls.js";
import { mergeParentSubagents } from "../mods/herdrmon/subagents-model.js";
import * as SanctuaryModel from "../mods/herdrmon/sanctuary-model.js";
import { MOVES_BY_TYPE, pickAttack } from "../mods/herdrmon/attacks.js";
import { extractLastAgentMessage, extractShellCommandResult, formatSpeechSnippet } from "../mods/herdrmon/speech.js";
import * as Dialogue from "../mods/herdrmon/dialogue.js";
import * as Evo from "../mods/herdrmon/evolution.js";
import { isWaterMon, monLabel, TYPES } from "../mods/herdrmon/editions/pokedex.js";
import emerald from "../mods/herdrmon/editions/emerald.js";
import { matchTrackFiles, parseAfinfoDuration, parseTimestamp, parseTracksFile, probeHeaderDuration } from "../tools/lib/music.mjs";
import { lintWiki } from "../tools/wiki-lint.mjs";
import { transformWikiPage } from "../tools/wiki-sync.mjs";
import { GIT_CACHE_LIMIT, gitFetchArgs, networkEnabled, retainedCacheKeys } from "../mods/herdrmon/network-policy.js";

const appearanceModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "appearance.js");
const settingsModelModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "settings-model.js");
const panelsModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "panels.js");
const overlayToggleModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "overlay-toggle.js");
const blockedSeenModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "blocked-seen.js");
const scenesModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "scenes.js");
const demoScenesModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "demo-scenes.js");
const fieldModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "field.js");
const sceneChoreographyModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "scene-choreography.js");
const sanctuaryModelModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "sanctuary-model.js");

test("sky gaps are uniformly bounded with a forty-minute mean", () => {
  assert.equal(Sky.drawGapMs(0), 20 * 60_000);
  assert.equal(Sky.drawGapMs(0x8000), 40 * 60_000);
  assert.ok(Sky.drawGapMs(0xFFFF) < 60 * 60_000);
  let sum = 0, prev = -1;
  for (let i = 0; i < 65536; i++) {
    const gap = Sky.drawGapMs(i);
    assert.ok(gap > prev && gap >= Sky.MIN_GAP_MS && gap < Sky.MAX_GAP_MS);
    sum += gap;
    prev = gap;
  }
  assert.ok(Math.abs(sum / 65536 - 40 * 60_000) < 20);
});

test("sky countdown draws lazily, pauses while hidden, clamps sleep and rollback, and floors cooldown", () => {
  const noDraw = () => assert.fail("spent an unexpected sky draw");
  let state = Sky.tickSky({}, 10, false, noDraw);
  assert.equal(state.lastAt, 10);
  assert.equal(state.due, false);
  state = Sky.tickSky(state, 20, true, () => 2000);
  assert.equal(state.remainingMs, 2000);
  state = Sky.tickSky(state, 5320, true, noDraw);
  assert.equal(state.remainingMs, 2000 - Sky.MAX_TICK_MS);
  state = Sky.tickSky(state, 1000, true, noDraw);
  assert.equal(state.remainingMs, 1000);
  state = Sky.tickSky(state, 61_000, false, noDraw);
  assert.equal(state.lastAt, 61_000);
  assert.equal(state.remainingMs, 1000);
  state = Sky.tickSky(state, 62_000, true, noDraw);
  assert.equal(state.remainingMs, 1000, "the first tick after a hidden interval does not accrue that interval");
  state = Sky.tickSky(state, 63_000, true, noDraw);
  assert.equal(state.remainingMs, 0);
  assert.equal(state.due, true);
  assert.equal(Sky.tickSky(state, 64_000, false, noDraw).due, false);
  assert.deepEqual(Sky.cooldownSky({}, 8), { lastAt: 8, remainingMs: Sky.MIN_GAP_MS, due: false });
  assert.equal(Sky.cooldownSky(state, 9).remainingMs, Sky.MIN_GAP_MS);
  assert.equal(Sky.cooldownSky({ remainingMs: Sky.MAX_GAP_MS }, 10).remainingMs, Sky.MAX_GAP_MS);
});

test("sky flights use distinct frames, strict freshness, Emerald space IDs, and truthful copy", () => {
  const args = { now: 3000, pid: 0x12345678, frame: 17, spaceKey: "s1", weatherKind: "rain" };
  const flight = Sky.makeFlight(args);
  assert.deepEqual(flight, { token: "3000:17", at: 3000, pid: args.pid, frame: 17, spaceKey: "s1", weatherKind: "rain" });
  assert.notEqual(Sky.makeFlight({ ...args, frame: 19 }).token, flight.token);
  const show = (now, bootAt = 3000, lastToken = null, f = flight) => Sky.flightToShow(f, { now, bootAt, lastToken });
  assert.equal(show(3000), flight);
  assert.equal(show(5499), flight);
  assert.equal(show(5500), null);
  assert.equal(show(2999, 0), null, "future timestamp");
  assert.equal(show(3002, 3001), null, "pre-reload token");
  assert.equal(show(3002, 0, flight.token), null, "already seen");
  assert.equal(show(3002, 0, null, { ...flight, token: 17 }), null);
  assert.equal(show(3002, 0, null, null), null);
  const { tid, sid } = trainerIds("s1", 0);
  const pid = ((tid ^ sid) << 16) >>> 0;
  const roll = { ...flight, pid };
  assert.equal(shinyOfPid(pid, "s1", 0, 8192), true);
  assert.equal(Sky.flightShiny(roll, { salt: 0 }, 8192), true);
  assert.equal(Sky.flightShiny(roll, { salt: 0 }, 0), false);
  assert.equal(Sky.flightShiny(roll, { salt: null }, 1), false);
  assert.equal(Sky.flightShiny({ ...roll, pid: (pid ^ 8) >>> 0 }, { salt: 0 }, 8192), false);
  assert.equal(Sky.rayquazaMessage(true, "rain"), "A shiny RAYQUAZA flew across the sky!");
  assert.equal(Sky.rayquazaMessage(false, "rain"), "RAYQUAZA flew across the sky. The weather cleared!");
  assert.equal(Sky.rayquazaMessage(false, "drought"), "RAYQUAZA flew across the sky. The weather cleared!");
  assert.equal(Sky.rayquazaMessage(false, "clear"), "RAYQUAZA flew across the sky!");
  assert.equal(Sky.afterWorkDue(true, true, { working: 0, blocked: 0 }), true);
  assert.equal(Sky.afterWorkDue(false, true, { working: 0, blocked: 0 }), false);
  assert.equal(Sky.afterWorkDue(true, false, { working: 0, blocked: 0 }), false);
  assert.equal(Sky.afterWorkDue(true, true, { working: 1, blocked: 0 }), false);
  assert.equal(Sky.afterWorkDue(true, true, { working: 0, blocked: 1 }), false);
});

test("Emerald seed zero advances to the known first four frames", () => {
  const seeds = [0, 0x00006073, 0xE97E7B6A, 0x52713895, 0x31B0DDE4];
  const rng = createRng({ now: () => 0 });
  assert.deepEqual(rng.snapshot(), { frame: 0, seed: 0 });
  for (let frame = 1; frame < seeds.length; frame++) {
    assert.equal(step(seeds[frame - 1]), seeds[frame]);
    assert.equal(advance(0, frame), seeds[frame]);
    assert.equal(rng.next16(), seeds[frame] >>> 16);
    assert.deepEqual(rng.snapshot(), { frame, seed: seeds[frame] });
  }
});

test("Emerald jump-ahead composes across signed and unsigned 32-bit boundaries", () => {
  let seed = 0xDEADBEEF;
  for (let i = 0; i <= 1234; i++) {
    assert.equal(advance(0xDEADBEEF, i), seed);
    seed = step(seed);
  }
  assert.equal(advance(-1, 0), 0xFFFFFFFF);
  assert.equal(advance(42, 2 ** 32), 42, "a full LCG period returns to its starting seed");
  assert.equal(advance(42, 2 ** 32 + 3), advance(42, 3));
  assert.equal(advance(42, 2 ** 31 + 79), advance(advance(42, 2 ** 31 + 19), 60));
});

test("Method 1 captures one timestamp, draws low then high, and never replays after clock skew", () => {
  let now = 1000, clockReads = 0;
  const rng = createRng({ now: () => { clockReads++; return now; }, bootAt: now });
  assert.deepEqual(rng.method1(), { pid: 0xE97E0000, frame: 0 });
  assert.equal(clockReads, 1);
  now += 1000;
  const batch = rng.advanceBatch();
  const expectedPid = ((advance(0, 64) & 0xFFFF0000) | (advance(0, 63) >>> 16)) >>> 0;
  assert.deepEqual(batch.method1(), { pid: expectedPid, frame: 62 });
  now -= 500;
  assert.equal(batch.randInt(12), (advance(0, 65) >>> 16) % 12);
  assert.equal(clockReads, 2);
  assert.equal(rng.frame(), 65);
  assert.equal(rng.next16(), advance(0, 66) >>> 16);
  now = 2017;
  assert.equal(rng.frame(), 67, "only new wall frames above the high-water mark advance");
});

test("Emerald shiny thresholds and public/secret space IDs", () => {
  assert.equal(shinyOddsOf(null), 128);
  assert.equal(shinyOddsOf(undefined), 128);
  assert.equal(shinyOddsOf(0), 0);
  assert.equal(shinyOddsOf(333), 333);
  for (const [odds, threshold] of [[0, 0], [-1, 0], [Infinity, 0], [NaN, 0], [1, 65536], [0.5, 65536], [128, 512], [8192, 8], [1e10, 1]]) {
    assert.equal(shinyThreshold(odds), threshold);
  }
  assert.equal(isShinyPid(0x12341233, 100, 100, 8192), true); // XOR = 7
  assert.equal(isShinyPid(0x1234123C, 100, 100, 8192), false); // XOR = 8
  assert.equal(isShinyPid(0, 0, 0, 0), false);
  const ids = trainerIds("remote/s1", 0);
  assert.deepEqual(trainerIds("remote/s1", 0), ids);
  assert.notEqual(trainerIds("s1", 0).tid, ids.tid);
  assert.equal(trainerIds("remote/s1", 123).tid, ids.tid);
  assert.notEqual(trainerIds("remote/s1", 123).sid, ids.sid);
  for (const id of Object.values(ids)) assert.ok(Number.isInteger(id) && id >= 0 && id < 65536);
});

test("rolls preserve acquisition space, allow zero salt, and reevaluate only PID odds", () => {
  assert.equal(spaceKeyOf(null), null);
  assert.equal(spaceKeyOf({ id: "mac/s1", machine: "mac", folder: "/repo" }), "mac/s1");
  assert.equal(spaceKeyOf({ machine: "mac", folder: "/repo", name: "work", index: 0 }), "m:mac:f:/repo");
  assert.equal(spaceKeyOf({ name: "work", index: 0 }), "m:local:n:work");
  assert.equal(spaceKeyOf({ index: 0 }), "m:local:i:0");
  assert.equal(spaceKeyOf({}), null);
  const empty = readRolls({ salt: -1, entries: [], migrated: "yes", wild: { by: [] } });
  assert.deepEqual(empty, { version: 1, salt: null, migrated: false, entries: {}, wild: { minute: null, by: {} } });
  const { tid, sid } = trainerIds("mac/s1", 0);
  const entry = { pid: tid ^ sid ^ 8, space: "mac/s1", at: 1, frame: 0 };
  const cur = mergeRolls(empty, { salt: 0, migrated: true, entries: {
    "a:t1": entry, "a:t2": { legacy: true, shiny: true, at: 0 }, "a:t3": { legacy: true, shiny: false, at: 0 },
  } });
  assert.deepEqual(readRolls(JSON.parse(JSON.stringify(cur))), cur);
  assert.equal(mergeRolls(cur, { salt: 123, migrated: false, entries: { "a:t1": { ...entry, space: "s2" } } }), cur);
  assert.equal(shinyOf(cur, "a:t1", 128), true);
  assert.equal(shinyOf(cur, "a:t1", 8192), false);
  assert.equal(shinyOf(cur, "a:t1", 0), false);
  assert.equal(shinyOf(cur, "a:t2", 8192), true);
  assert.equal(shinyOf(cur, "a:t2", 0), false);
  assert.equal(shinyOf(cur, "a:t3", 1), false);
  assert.equal(shinyOf(cur, "a:missing", 1), false);
});

test("roll candidates share terminal and KO identities and defer missing spaces", () => {
  const parent = { kind: "agent", address: "t1", spaceKey: "s1", status: "idle" };
  const seen = [];
  parent.subs = mergeParentSubagents(parent, [
    { address: "child", parent: "t1", status: "working" },
  ], [{ id: "job", parentTerminal: "t1", status: "working" }], {
    pickSpecies: () => "treecko", isShiny: (...args) => { seen.push(args); return true; },
  });
  assert.deepEqual(seen, [
    ["child", "terminal", "a:child", "s1"],
    ["job", "hook", "h:t1:job", "s1"],
  ]);
  assert.equal(agentRollKey("child"), parent.subs[0].rollKey);
  assert.equal(hookRollKey("t1", "job"), parent.subs[1].rollKey);
  const { live, wild } = collectRollCandidates([
    parent, { kind: "shell", address: "child", spaceKey: "elsewhere", ko: {} },
    { kind: "agent", address: "unresolved", status: "working" },
    { kind: "shell", address: "ko", spaceKey: "s2", ko: {} },
  ]);
  assert.deepEqual([...live], [["a:t1", "s1"], ["a:child", "s1"], ["h:t1:job", "s1"], ["a:unresolved", null], ["a:ko", "s2"]]);
  assert.deepEqual([...wild.keys()], ["a:t1", "a:child", "h:t1:job", "a:unresolved"]);
  const empty = readRolls();
  assert.deepEqual(legacyEntries(empty, live, { old: 42, t1: 5 }, null, 10), {}, "unset pre-fix odds disabled shiny hashing");
  const migrated = legacyEntries(empty, live, { "remote/t9": 6 }, 1, 10);
  assert.deepEqual(migrated["a:child"], { legacy: true, shiny: true, space: "s1", at: 10 });
  assert.deepEqual(migrated["a:remote/t9"], { legacy: true, shiny: true, at: 10 });
  assert.equal(migrated["h:t1:job"], undefined);
  assert.equal(legacyEntries(empty, live, {}, 0, 10)["a:ko"].shiny, false);
  assert.deepEqual(legacyEntries(mergeRolls(empty, { migrated: true }), live, { lateLevel: 6 }, 1, 10), {});
});

test("roll pruning protects all confirmed live identities and unavailable machines", () => {
  const entries = {
    ...Object.fromEntries(Array.from({ length: ROLLS_CAP + 1 }, (_, at) => [`a:live${at}`, { at }])),
    "a:old": { at: 0 }, "a:new": { at: 1000 },
    "h:offline/t1:job": { at: 1, space: "offline/s1" },
    "a:loading/t1": { at: 2, space: "m:loading:f:/repo" },
    "a:offline/t2": { at: 3, legacy: true, shiny: true },
  };
  const cur = readRolls({ entries });
  const live = new Set(Object.keys(entries).filter((key) => key.startsWith("a:live")));
  const after = pruneRolls(cur, live, new Set(["loading", "offline"]));
  assert.equal(Object.keys(after.entries).length, ROLLS_CAP + 4);
  for (const key of live) assert.equal(after.entries[key], entries[key]);
  assert.equal(after.entries["h:offline/t1:job"], entries["h:offline/t1:job"]);
  assert.equal(after.entries["a:loading/t1"], entries["a:loading/t1"]);
  assert.equal(after.entries["a:offline/t2"], entries["a:offline/t2"]);
  const small = readRolls({ entries: { "a:old": entries["a:old"], "a:new": entries["a:new"] } });
  assert.deepEqual(Object.keys(pruneRolls(small, new Set(), new Set(), 1).entries), ["a:new"]);
});

test("wild encounter reconciliation draws only for new resolved keys in an active minute", () => {
  const cur = readRolls({ salt: 0 });
  let draws = 0;
  const draw = (spaceKey) => ({ pid: ++draws, draw16: 7, spaceKey, frame: 0 });
  const working = new Map([["a:t1", "s1"], ["h:t1:job", "s1"], ["a:waiting", null]]);
  const first = reconcileWild(cur.wild, working, 10, draw);
  assert.equal(draws, 2);
  assert.equal(reconcileWild(first, working, 10, draw), first);
  assert.equal(reconcileWild(first, working, 9, draw), first);
  assert.equal(reconcileWild(first, new Map(), 11, draw), first);
  const late = reconcileWild(first, new Map([["a:late", "s2"]]), 10, draw);
  assert.equal(late.by["a:t1"], first.by["a:t1"]);
  const next = reconcileWild(late, new Map([["a:t1", "s1"]]), 11, draw);
  assert.deepEqual(Object.keys(next.by), ["a:t1"]);
  assert.equal(draws, 4);
  const state = mergeRolls(cur, { wild: first });
  assert.equal(state.entries, cur.entries);
  assert.deepEqual(wildEncounter(["oddish", "zigzagoon"], state, { rollKey: "a:t1" }, 0), { species: "zigzagoon", shiny: false });
  assert.equal(wildEncounter(["oddish"], state, { rollKey: "missing" }, 1), null);
  assert.deepEqual(wildEncounter(["oddish"], state, { address: "demo0" }, 1, true), { species: "oddish", shiny: false });
});

const runtimeSource = (file) => fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", file), "utf8");

// Load the role class with a minimal Herdr/GPUI harness; use the actual pure helpers.
function roleWithStubs(name, globals) {
  const code = runtimeSource(`${name}.js`).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export (?:default )?/gm, "");
  const className = name === "subagents" ? "SubagentsStore" : `${name[0].toUpperCase()}${name.slice(1)}`;
  return runInNewContext(`${code}\n${className}`, {
    ...Sky, ...Field, ...PcModel, renderPC: () => ({ info: "", body: null }), pcKey: () => {},
    evolutionIsStationary: Evo.evolutionIsStationary, encounterPoolAt, wildEncounter,
    SOOTOPOLIS_DEMO_KEY, sootopolisDemoPlaying, EMU_KEY: "herdrmon.emu", ...globals,
  });
}

test("open sessions stay out between turns and visits, including v0.21.1 task-based recalls", () => {
  let state = Balls.createBallState(), now = 0;
  state.ledger = { v: 1, entries: { "t:host": { status: "recalled", gen: 3, ball: "master" } } };
  const town = (scope, address, status) => {
    const id = Balls.monBallId(address);
    state = Balls.trackBallActors(state, { scope, surface: scope, enabled: true, ready: new Set([""]), now: ++now,
      actors: [{ id, address, kind: "mon", terminal: true, who: { status }, spot: { x: 1, y: 1 }, ball: "great" }] });
    return Balls.ballIsHidden(state, id);
  };
  assert.equal(town("rustboro", "host", "working"), false);
  assert.equal(town("rustboro", "host", "idle"), false);
  assert.equal(town("rustboro", "host", "done"), false);
  assert.equal(town("petalburg", "peer", "idle"), false);
  assert.equal(town("rustboro", "host", "idle"), false);
  town("rustboro", "host", "blocked");
  assert.equal(state.fx.size, 0);
  assert.equal(state.prev.get("mon:host").gen, 3);
  assert.equal(state.prev.get("mon:host").ball, "master");
});

test("the 16-bit ball draw covers all weighted non-Safari balls, with a 1/4096 Master Ball", () => {
  const { BALL_WEIGHTS, ballFromDraw16 } = Balls;
  const hits = {};
  for (let i = 0; i < 65536; i++) {
    const ball = ballFromDraw16(i);
    hits[ball] = (hits[ball] ?? 0) + 1;
  }
  assert.deepEqual(hits, BALL_WEIGHTS);
  let start = 0;
  for (const [ball, weight] of Object.entries(BALL_WEIGHTS)) {
    assert.equal(ballFromDraw16(start), ball);
    assert.equal(ballFromDraw16(start + weight - 1), ball);
    start += weight;
  }
  assert.equal(start, 65536);
  assert.equal(Object.keys(hits).length, 11);
  assert.equal(hits.master, 16);
});

test("legacy and PID-only entries derive a namespaced ball independently of shiny state without rewriting", () => {
  const { ballOfEntry } = Balls;
  const observed = new Set();
  for (let i = 0; i < 2048; i++) {
    const key = `a:t${i}`, pid = (i << 16) | i; // Same shiny XOR for every PID.
    const legacy = ballOfEntry(key, { legacy: true, shiny: true });
    assert.equal(legacy, ballOfEntry(key, { legacy: true, shiny: false }));
    observed.add(ballOfEntry(key, { pid }));
  }
  assert.ok(observed.size >= 8, "one shiny outcome does not collapse ball diversity");
  assert.equal(ballOfEntry("a:0", { ball: "master" }), "master");
  assert.equal(ballOfEntry("a:0", { ball: "safari" }), ballOfEntry("a:0", { pid: 0 }));
  assert.equal(ballOfEntry("a:unknown", undefined), null);
});

test("send-out and recall animate the closed, half-open, and open frames on the exact timeline", () => {
  const { ballFxFrame: f, BALL_IN_MS, BALL_OUT_MS } = Balls;
  assert.equal(BALL_IN_MS, 500);
  assert.equal(BALL_OUT_MS, 500);
  const inPhases = [[0, "closed"], [159, "closed"], [160, "half"], [199, "half"], [200, "open"],
    [249, "open"], [250, "open"], [419, "open"], [420, null], [499, null], [500, null]];
  const outPhases = [[0, "open"], [119, "open"], [120, "open"], [329, "open"], [330, "half"], [389, "half"],
    [390, "closed"], [449, "closed"], [450, "closed"], [499, "closed"], [500, null]];
  for (const [at, phase] of inPhases) assert.equal(f("in", at).ball, phase, `send-out at ${at}`);
  for (const [at, phase] of outPhases) assert.equal(f("out", at).ball, phase, `recall at ${at}`);
  assert.ok(f("in", 48).y < f("in", 0).y && f("in", 159).y > f("in", 48).y);
  assert.equal(f("in", 200).flash, 1);
  assert.equal(f("in", 250).size, 0.15);
  assert.equal(f("in", 460).white, 0.5);
  assert.equal(f("in", 460).sprite, 0.5);
  assert.equal(f("in", 500).sprite, 1);
  assert.equal(f("out", 0).beam, 1);
  assert.equal(f("out", 120).white, 1);
  assert.ok(f("out", 329).size < 0.11);
  assert.ok(Math.abs(f("out", 398).x) > 0.9);
  assert.equal(f("out", 475).opacity, 0.5);
});

test("the ball renderer crops a single white row and scales a custom icon from the same foot anchor", () => {
  const node = (props = {}) => {
    const el = new Proxy({}, { get: (_target, method) => {
      if (method === "props") return props;
      return (arg) => { props[method] = arg; return el; };
    } });
    return el;
  };
  const kit = runtimeSource("kit.js");
  const src = kit.slice(kit.indexOf("export function silhouette"), kit.indexOf("/** Render declarative type attack")).replace(/^export /gm, "");
  const { silhouette, renderBallFx } = runInNewContext(`${src}\n({ silhouette, renderBallFx })`, {
    D: 2, ballFxFrame: Balls.ballFxFrame, div: node, image: (file) => node({ file }),
    partnerIcon: (_edition, actor, _hop, _id, scale) => node({ customFile: actor.customFile, scale }),
  });
  const X = { dir: "/art", art: { mons: { treecko: { iconWhite: "white.png" } } } };
  const crop = silhouette(X, "treecko", "right", 20, 12, "white");
  assert.equal(crop.props.h, 12);
  assert.deepEqual(crop.props.child.props, { file: "/art/white.png", absolute: undefined, left: -20, top: 0, w: 40, h: 12 });
  assert.equal(silhouette(X, { species: "missing" }, "right", 20, 12, "white"), null);
  const custom = { kind: "in", spot: { x: 0, y: 0 }, actor: { id: "mon:t1", who: { species: "treecko", customFile: "custom.png" } }, at: 0 };
  const layer = renderBallFx(X, custom, 250, "test").props.children[0].props;
  assert.equal(layer.customFile, "custom.png");
  assert.equal(layer.scale, 10 / 32);
  assert.equal(layer.top + 10, 36, "the resized icon is anchored by its feet");
  assert.equal(layer.opacity, 0.75);
});

const ballPerson = (address, ball = "great", extra = {}) => ({ kind: "agent", address, rollKey: agentRollKey(address), ball, ...extra });
const ballSpot = (x, y = 2) => ({ x, y });
const atBall = (previous, people, spots, now, options = {}) => Balls.trackBallActors(previous, {
  enabled: true, scope: "s", surface: "map", ready: new Set([""]), now, actors: Balls.ballActorsOf(people, spots), ...options,
});

test("new visible actors wait at most 320 ms for Bar; recall locks its ball and a rapid return starts a new appearance", () => {
  const { createBallState, BALL_WAIT_MS, BALL_IN_MS, BALL_OUT_MS, ballIsArriving } = Balls;
  const first = ballPerson("a", null), second = ballPerson("b", null);
  const placed = { a: ballSpot(1), b: ballSpot(2) };
  let s = atBall(createBallState(), [], {}, 0);
  s = atBall(s, [first, second], placed, 0);
  assert.equal(BALL_WAIT_MS, 320);
  assert.deepEqual([...s.pending], [["mon:a", 0], ["mon:b", 0]]);
  assert.equal(s.prev.get("mon:a").visible, false);
  assert.equal(Balls.ballTickDelay(s, 302, 33), 18);
  const waiting = s;
  const rolled = ballPerson("a", "master");
  s = atBall(s, [rolled, second], placed, 319);
  assert.equal(waiting.fx.size, 0, "old state stays untouched");
  assert.equal(s.fx.get("mon:a").ball, "master");
  assert.equal(ballIsArriving(s, "mon:b"), true);
  s = atBall(s, [rolled, second], placed, 320);
  const fallback = Balls.ballOfEntry(second.rollKey, { pid: 0 });
  assert.equal(s.pending.size, 0);
  assert.equal(s.fx.get("mon:b").ball, fallback);
  const nextB = ballPerson("b", fallback === "timer" ? "ultra" : "timer");
  s = atBall(s, [rolled, nextB], placed, 320 + BALL_IN_MS);
  assert.equal(s.fx.size, 0);
  assert.equal(s.prev.get("mon:b").ball, fallback);
  s = atBall(s, [rolled], { a: placed.a }, 826);
  assert.equal(s.fx.get("mon:b").kind, "out");
  assert.equal(s.fx.get("mon:b").ball, fallback);
  s = atBall(s, [rolled, nextB], placed, 827);
  assert.equal(s.fx.get("mon:b").kind, "in");
  assert.equal(s.prev.get("mon:b").gen, 1);
  const secondBall = s.fx.get("mon:b").ball;
  s = atBall(s, [rolled], { a: placed.a }, 900);
  assert.equal(s.fx.get("mon:b").kind, "out");
  assert.equal(s.fx.get("mon:b").ball, secondBall);
  assert.equal(atBall(s, [rolled], { a: placed.a }, 900 + BALL_OUT_MS).fx.size, 0);
});

test("pending actors never produce a recall before visible and KO transitions reuse the exact ball", () => {
  const p = ballPerson("t1", "net");
  const ko = { kind: "shell", address: p.address, ko: { species: "treecko", rollKey: p.rollKey, ball: "poke" } };
  const koSpot = ballSpot(2), koPage = { t1: { ...ballSpot(1), koSpot } };
  let s = atBall(Balls.createBallState(), [], {}, 0);
  s = atBall(s, [ballPerson("never", null)], { never: ballSpot(8) }, 1);
  s = atBall(s, [p], { t1: ballSpot(1) }, 2);
  assert.deepEqual([...s.fx.keys()], ["mon:t1"]);
  s = atBall(s, [ko], koPage, 3);
  assert.equal(s.fx.size, 0, "a crash cancels an unfinished send-out and does not recall");
  assert.equal(s.prev.get("ko:t1").ball, "net");
  s = atBall(s, [{ ...p, ball: "dive" }], { t1: ballSpot(1) }, 4);
  assert.deepEqual([...s.fx].map(([id, f]) => [id, f.kind, f.ball]), [["mon:t1", "in", "net"]]);
  s = atBall(s, [ko], koPage, 5);
  s = atBall(s, [], {}, 6);
  const departure = s.fx.get("ko:t1");
  assert.equal(departure.kind, "out");
  assert.equal(departure.ball, "net");
  assert.equal(departure.spot, koSpot);
  s = atBall(s, [p], { t1: ballSpot(1) }, 7);
  assert.deepEqual([...s.fx].map(([id, f]) => [id, f.kind, f.ball]), [["mon:t1", "in", "net"]]);
});

test("unfiltered membership prevents fake arrivals and recalls across pasture pages and filters", () => {
  const a = ballPerson("a"), b = ballPerson("b"), c = ballPerson("c", null);
  let s = atBall(Balls.createBallState(), [a], { a: ballSpot(1) }, 0);
  s = atBall(s, [a, b, c], { a: ballSpot(1) }, 1);
  assert.equal(s.prev.size, 3);
  assert.equal(s.pending.size + s.fx.size, 0, "off-page newcomers never queue an effect");
  s = atBall(s, [a, b], { b: ballSpot(1) }, 2, { surface: "next-page" });
  assert.equal(s.fx.size, 0, "page changes are not arrivals or recalls");
  s = atBall(s, [b], { b: ballSpot(1) }, 3, { surface: "next-page" });
  assert.equal(s.fx.size, 0, "a departure requires a previously visible spot");
  s = atBall(s, [], {}, 4, { surface: "next-page" });
  assert.equal(s.fx.get("mon:b").kind, "out");
  assert.equal(atBall(s, [a], { a: ballSpot(1) }, 5, { scope: "another-space" }).fx.size, 0);
});

test("subagent reorder preserves identity and a kept terminal hands off its ball both ways", () => {
  const terminal = { kind: "terminal", address: "child", rollKey: "a:child", ball: "dive" };
  const hook = { kind: "hook", address: "parent:hook", rollKey: "h:parent:hook", ball: "timer" };
  const root = (...subs) => ballPerson("parent", "poke", { subs });
  const slots = { parent: { ...ballSpot(1), subSpots: [ballSpot(2), ballSpot(3)] }, child: ballSpot(6) };
  let s = atBall(Balls.createBallState(), [root(terminal)], slots, 0);
  s = atBall(s, [root(hook, terminal)], slots, 1);
  assert.deepEqual([...s.fx].map(([id, f]) => [id, f.kind]), [["sub:parent:parent:hook", "in"]]);
  s = atBall(s, [root(terminal, hook)], slots, 2);
  assert.equal(s.fx.get("sub:parent:parent:hook").spot.x, 3);
  s = atBall(s, [root(hook), ballPerson("child", "great")], slots, 3);
  assert.equal(s.fx.has("sub:parent:child") || s.fx.has("mon:child"), false);
  assert.equal(s.prev.get("mon:child").ball, "dive");
  s = atBall(s, [root(terminal)], slots, 4);
  assert.equal(s.fx.has("sub:parent:child") || s.fx.has("mon:child"), false);
  assert.equal(s.prev.get("sub:parent:child").ball, "dive");
  assert.equal(s.fx.get("sub:parent:parent:hook").kind, "out");
});

test("readiness baselines each machine independently and disables both FX maps when hidden", () => {
  const { readyMachinesOf } = Dialogue;
  const ready = readyMachinesOf([], [{ name: "dev", layout: "ready" }, { name: "other", layout: "loading" }]);
  assert.deepEqual([...ready], ["dev"]);
  assert.deepEqual([...readyMachinesOf([{ id: "s" }], [{ name: "dev", layout: "loading" }])], [""]);
  assert.deepEqual([...readyMachinesOf([], [{ name: "dev", layout: "offline" }])], [""]);
  const remote = ballPerson("dev/old"), remoteNew = ballPerson("dev/new"), local = ballPerson("local");
  const spots = { "dev/old": ballSpot(1), "dev/new": ballSpot(2), local: ballSpot(3) };
  const both = new Set(["", "dev"]);
  let s = atBall(Balls.createBallState(), [remote], spots, 0, { ready: both });
  s = atBall(s, [local], spots, 1);
  assert.deepEqual([...s.fx.keys()], ["mon:local"], "remote roster loss does not recall, local arrivals continue");
  s = atBall(s, [local, remoteNew], spots, 2, { ready: both });
  assert.deepEqual([...s.fx.keys()], ["mon:local"], "a different roster on reconnection is silently baselined");
  s = atBall(s, [local], spots, 3, { ready: both });
  assert.equal(s.fx.get("mon:dev/new").kind, "out");
  s = atBall(s, [local], spots, 4);
  assert.equal(s.fx.has("mon:dev/new"), false, "disconnect cancels in-progress ghost");
  s = atBall(s, [local], spots, 5, { enabled: false });
  assert.equal(s.fx.size + s.pending.size + s.prev.size, 0);
  assert.equal(s.field.get("mon:local").status, "present");
});

test("cast propagates persisted balls to agents, KO, terminal children, and hook actors", () => {
  const source = runtimeSource("model.js").replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  const startingPane = { pane: "p2", terminal: "starting", tab: "tab", program: { key: "cursor" } };
  let startingReport = false;
  const cast = runInNewContext(`${source}\ncast`, {
    ...Evo, checking: () => false, animPref: () => true,
    agents: () => [{ address: "root", status: "idle", space: "s1", tab: "tab", program: { key: "cursor" } },
      ...(startingReport ? [{ address: "starting", pane: "p2", status: "working", space: "s1", tab: "tab", program: startingPane.program }] : [])],
    panes: () => [{ terminal: "ko", tab: "tab" }, startingPane], shared: () => null,
    pick: (items) => items[0], shinyOddsOf, shinyOf, ballOf, agentRollKey, spaceKeyOf, mergeParentSubagents,
    createBlockedSeenTracker: () => ({ sync() {}, effectiveAgentStatus: (agent) => agent.status }),
    subagentsStore: { forTerminal: () => [{ id: "job", parentTerminal: "root", status: "working" }] },
    monLabel: (s) => s,
  });
  const read = () => cast({ partners: { cursor: ["treecko"] }, trainers: ["may"], townsfolk: ["boy_1"], jobs: [], party: ["treecko"] }, {
    spaceList: [{ id: "s1", tabs: [{ id: "tab", settled: true }] }],
    terminalList: [{ address: "root" }, { address: "t2", parent: "root", state: "finished" }, { address: "ko", labels: { "revive.agent": "cursor" } },
      { address: "starting", state: "live", foreground: { argv: ["cursor-agent"] } }],
    rolls: readRolls({ entries: { "a:root": { ball: "master" }, "a:t2": { ball: "net" },
      "h:root:job": { ball: "premier" }, "a:ko": { ball: "ultra" } } }),
  });
  const roster = read();
  assert.equal(roster[0].ball, "master");
  assert.ok(roster[0].tabSettled && roster[0].subs[0].tabSettled && roster[0].subs[0].exited);
  assert.equal(roster[0].subs[0].ball, "net");
  assert.equal(roster[0].subs[1].ball, "premier");
  assert.equal(roster.find((p) => p.address === "ko").ko.ball, "ultra");
  assert.equal(roster.find((p) => p.address === "starting").kind, "agent");
  startingReport = true;
  assert.equal(read().filter((p) => p.address === "starting").length, 1);
  startingReport = false;
  startingPane.program = { key: "shell", shell: true };
  const returned = read().find((p) => p.address === "starting");
  assert.equal(returned.kind, "shell");
  assert.equal(returned.ko, null, "exiting or suspending a working program isn't evidence of a crash");
});

test("actual cast keeps canonical combat identity, validated display names and terminal-scoped cancellation", () => {
  const source = runtimeSource("model.js").replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  const state = new Map(), addresses = ["a", "b"], tab = { id: "tab" };
  const line = ["treecko", 16, "grovyle", 36, "sceptile"], partner = { line, partnerKey: "cursor" };
  const entry = Evo.detectEvolution(partner, 15, 16, 1000), at = entry.at;
  const roster = addresses.map((address) => ({ address, status: "idle", space: "s", tab: "tab", program: { key: "cursor" } }));
  const X = { partners: { cursor: line }, trainers: ["may"], art: { mons: { treecko: true } }, evolutions: { treecko: line } };
  let check = false;
  const { cast, tabMeta, partnerKeyOf, customPartners } = runInNewContext(`${source}\n({ cast, tabMeta, partnerKeyOf, customPartners })`, {
    ...Evo, checking: () => check, animPref: () => state.get("herdrmon.animations") !== false,
    agents: () => roster, panes: () => [], shared: (key) => state.get(key),
    pick: (items) => items[0], shinyOddsOf, shinyOf, ballOf, agentRollKey, spaceKeyOf, mergeParentSubagents, monLabel,
    createBlockedSeenTracker: () => ({ sync() {}, effectiveAgentStatus: (agent) => agent.status }),
    subagentsStore: { forTerminal: () => [] },
    setShared: () => assert.fail("cast must not write shared state"),
  });
  const people = (now) => cast(X, { spaceList: [{ id: "s", tabs: [tab] }], terminalList: roster,
    rolls: readRolls({ entries: { "a:a": { legacy: true, shiny: true } } }), now });
  state.set("herdrmon.levels", { a: 16, b: 16 });
  state.set(Evo.EVOLVING_KEY, Evo.evolutionState({ a: entry, b: { ...entry, from: "mudkip" } }));
  const [a, b] = people(at - 1);
  assert.equal(a.species, "grovyle");
  assert.equal(a.visualSpecies, "treecko");
  assert.equal(a.evolving, false);
  assert.equal(a.shiny, true);
  assert.equal(b.evoDisplay, undefined, "wrong from species is rejected");
  assert.match(tabMeta(tab, 0, [a]).tooltip, /TREECKO ★ Lv 16/);
  assert.match(tabMeta(tab, 0, people(at + Evo.EVO_REVEAL_AT)).tooltip, /GROVYLE/);
  state.set(Evo.EVOLVING_KEY, Evo.evolutionState({ a: { ...entry, to: "sceptile" } }));
  assert.equal(people(at)[0].evoDisplay, undefined);
  state.set(Evo.EVOLVING_KEY, Evo.evolutionState({ a: entry, b: entry }));
  check = true;
  assert.equal(people(at)[0].evoDisplay, undefined);
  check = false;
  assert.equal(people(at)[0].evolving, true);
  state.set("herdrmon.animations", false);
  assert.equal(people(at + 1)[0].visualSpecies, undefined);
  state.set("herdrmon.animations", true);
  assert.equal(people(at + 2)[0].evoDisplay, undefined, "turning motion back on does not replay the interrupted token");

  const stopped = Evo.cancelEvolution(entry, at + 3);
  state.set(Evo.EVOLVING_KEY, Evo.evolutionState({ a: stopped.evolution, b: entry }));
  state.set(Evo.EVERSTONE_KEY, Evo.evolutionState({ a: stopped.everstone }));
  state.set("herdrmon.levels", { a: 37, b: 37 });
  const [stillA, stillB] = people(at + Evo.EVO_TOTAL_MS + 1);
  assert.equal(stillA.species, "treecko");
  assert.equal(stillA.level, 37);
  assert.equal(stillA.evolveStopped, true);
  assert.equal(stillB.species, "sceptile");
  state.set("herdrmon.partners", { cursor: { kind: "custom", file: "custom.png", name: "Custom" } });
  const [custom] = people(at + Evo.EVO_TOTAL_MS + 2);
  assert.equal(custom.customFile, "custom.png");
  assert.equal(custom.evolveStopped, undefined);

  const Sprites = roleWithStubs("sprites", {
    ...Evo, agents: () => roster, checking: () => false, customPartners, partnerKeyOf,
    shared: (key) => state.get(key), setShared: (key, value) => state.set(key, value),
  });
  const sprites = new Sprites();
  sprites.X = X;
  state.set("herdrmon.partners", { cursor: { kind: "mon", species: "treecko", evolve: true } });
  state.set(Evo.EVERSTONE_KEY, Evo.evolutionState({ a: stopped.everstone, other: { ...stopped.everstone, partnerKey: "codex" } }));
  sprites.toggleEvolve("cursor");
  assert.deepEqual(Object.keys(state.get(Evo.EVERSTONE_KEY).entries), ["other"]);
  assert.equal(state.get(Evo.EVOLVING_KEY), null);
  assert.equal(state.get("herdrmon.partners").cursor.evolve, false);
  sprites.resetAll();
  assert.equal(state.get(Evo.EVERSTONE_KEY), null);
});

test("dialogue wraps whole words, paragraphs and overlong Unicode without splitting graphemes", () => {
  const { dialogueCols, wrapText, paginate, LINES_PER_PAGE } = Dialogue;
  assert.equal(LINES_PER_PAGE, 2);
  assert.equal(dialogueCols(224, 16 * 0.72), 13);
  assert.equal(dialogueCols(20, 16 * 0.72), 1);
  assert.ok(dialogueCols(224, 24 * 0.72) < dialogueCols(224, 16 * 0.72));
  assert.deepEqual(wrapText("  Welcome  trainer.\r\n\r\nHow are you?  ", 8), ["Welcome", "trainer.", "", "How are", "you?"]);
  assert.deepEqual(wrapText("aa abcd ef", 4), ["aa", "abcd", "ef"]);
  assert.deepEqual(wrapText("x🙂🙂🙂y", 2), ["x🙂", "🙂🙂", "y"]);
  assert.deepEqual(wrapText("e\u0301👩🏽‍💻🇫🇷日", 1), ["e\u0301", "👩🏽‍💻", "🇫🇷", "日"]);
  assert.deepEqual(wrapText(null, 0), [""]);
  assert.deepEqual(paginate(["one", "two", "three"]), [["one", "two"], ["three"]]);
  assert.deepEqual(paginate([], 0), [[]]);
});

test("dialogue advances immutably and reflows around the reading position without losing the choice", () => {
  const { makeDialogue, advanceDialogue, reflowDialogue, DEFAULT_CHOICES } = Dialogue;
  const start = makeDialogue({ text: "one two six ten red blue", choices: DEFAULT_CHOICES, cols: 4 });
  assert.equal(start.page, 0);
  const second = { ...advanceDialogue(start), cursor: 1 };
  assert.deepEqual(second.pages[second.page], ["six", "ten"]);
  assert.equal(start.page, 0);
  const wide = reflowDialogue(second, 30);
  assert.equal(wide.page, 0);
  assert.equal(wide.cursor, 1);
  assert.equal(wide.choices, DEFAULT_CHOICES);
  assert.equal(reflowDialogue(wide, 4).page, 1);
  assert.equal(reflowDialogue(second, 4), second);
  const last = advanceDialogue(second);
  assert.equal(advanceDialogue(last), last);
});

test("dialogue chooses prompt, agent status and shell emotes without reviving an acknowledged alert", () => {
  const { isQuestionPrompt, emoteFor, dialogueTextFor, hasSomethingToSay } = Dialogue;
  for (const prompt of ["Allow? Continue with this.", "Proceed (Y/N)", "[y / n]", "(yes/no)"]) assert.equal(isQuestionPrompt(prompt), true);
  for (const text of ["(year/month)", "Waiting for your command…", "yes/no"]) assert.equal(isQuestionPrompt(text), false);
  const blocked = { kind: "agent", status: "blocked", speech: "Continue (y/n)" };
  assert.equal(emoteFor(blocked), "question");
  assert.equal(emoteFor(blocked, false), "exclamation");
  assert.equal(emoteFor({ ...blocked, speech: "" }), "exclamation");
  const acknowledged = { ...blocked, status: "idle", rawStatus: "blocked" };
  assert.equal(emoteFor(acknowledged), "zzz");
  assert.equal(hasSomethingToSay(acknowledged), true);
  assert.equal(dialogueTextFor(acknowledged), blocked.speech);
  assert.equal(dialogueTextFor({ ...acknowledged, speech: "" }), "Waiting for your command…");
  assert.equal(emoteFor({ ...blocked, status: "working" }), "dots");
  assert.equal(emoteFor({ ...blocked, status: "working" }, false), null);
  assert.equal(emoteFor({ ...blocked, status: "working", speech: "" }), null);
  assert.equal(emoteFor({ ...blocked, status: "done" }), "heart");
  assert.equal(hasSomethingToSay({ kind: "agent", status: "idle" }), false);
  const shell = { kind: "shell", status: "idle", progName: "zsh" };
  assert.equal(emoteFor(shell), null);
  assert.equal(emoteFor({ ...shell, shellRun: { finished: false } }), "dots");
  assert.equal(emoteFor({ ...shell, shellOutcome: { kind: "success" } }), "check");
  assert.equal(emoteFor({ ...shell, shellOutcome: { kind: "failure" } }), "exclamation");
});

test("shell dialogue distinguishes a running command, known exit codes, unknown exit and ready", () => {
  const shell = { kind: "shell", status: "idle", progName: "zsh" };
  assert.equal(Dialogue.dialogueTextFor(shell), "zsh is ready.");
  assert.equal(Dialogue.dialogueTextFor({ ...shell, status: "working" }), "Running command…");
  assert.equal(Dialogue.dialogueTextFor({ ...shell, shellOutcome: { kind: "success" } }), "Done");
  const shellRun = { cmd: "test", output: "one\ntwo" };
  assert.equal(Dialogue.dialogueTextFor({ ...shell, shellRun }), "$ test\nRunning command…\none\ntwo");
  for (const [exitCode, badge] of [[0, "✓ exit 0"], [1, "✕ exit 1"], [-3, "✕ exit -3"], [null, "Done"]]) {
    assert.equal(Dialogue.dialogueTextFor({ ...shell, shellRun: { ...shellRun, finished: true, exitCode } }), `$ test\n${badge}\none\ntwo`);
  }
});

test("dialogue key policy accepts only GPUI keys; modified chords and held confirms/cancels pass through", () => {
  const { normKey, dialogueKey } = Dialogue;
  assert.equal(normKey("A"), "a");
  for (const key of ["enter", "space", "a"]) assert.equal(dialogueKey({ key }), "confirm");
  for (const key of ["escape", "b"]) assert.equal(dialogueKey({ key }), "cancel");
  for (const key of ["enter", "space", "a", "escape", "b"]) assert.equal(dialogueKey({ key, is_held: true }), null);
  for (const key of ["return", " ", "esc", "z", "x", "arrowup", "tab"]) assert.equal(dialogueKey({ key }), null);
  for (const mod of ["control", "platform", "alt"]) assert.equal(dialogueKey({ key: "down", modifiers: { [mod]: true } }), null);
  assert.equal(dialogueKey({ key: "up", is_held: true }), "up");
  assert.equal(dialogueKey({ key: "down" }), "down");
});

test("dialogue intent waits for its own arrival, but cancels after retarget, disappearance, scene or mode change", () => {
  const intent = { address: "t2", fromAddress: "t1", at: 0, spaceId: "s", mapKey: "town" };
  const ctx = { now: 10, spaceId: "s", mapKey: "town", focusedAddress: "t1", targetAddress: "t1", actorPresent: true, facing: true };
  const resolve = (overrides = {}, pending = intent) => Dialogue.resolveTalkIntent(pending, { ...ctx, ...overrides });
  assert.equal(resolve(), "wait");
  assert.equal(resolve({ targetAddress: "t2" }), "wait", "an unconfirmed native selection does not open the box");
  assert.equal(resolve({ focusedAddress: "t2", targetAddress: "t2", facing: false }), "wait");
  assert.equal(resolve({ focusedAddress: "t2", targetAddress: "t2" }), "open");
  assert.equal(resolve({}, { ...intent, selected: true }), "clear", "the user moved away after selection");
  for (const lost of [{ focusedAddress: "t3" }, { actorPresent: false }, { split: true }, { frame: true },
    { spaceId: "other" }, { mapKey: "gym" }, { now: 10000 }]) assert.equal(resolve(lost), "clear");
});

test("dialogue lifetime is scoped to the prior selection, not the actor whose emote was clicked", () => {
  const chat = { target: { address: "t2" }, focusAddress: "t1", spaceId: "s", mapKey: "town" };
  const ctx = { now: 10, spaceId: "s", mapKey: "town", focusedAddress: "t1", actorPresent: true };
  assert.equal(Dialogue.shouldAutoClose(chat, ctx), false);
  for (const lost of [{ focusedAddress: "t2" }, { actorPresent: false }, { spaceId: "other" }, { mapKey: "gym" }, { frame: true }, { split: true }]) {
    assert.equal(Dialogue.shouldAutoClose(chat, { ...ctx, ...lost }), true);
  }
  assert.equal(Dialogue.shouldAutoClose({ ...chat, allowInSplit: true }, { ...ctx, split: true }), false);
  assert.equal(Dialogue.shouldAutoClose({ expiresAt: 10 }, ctx), true);
  assert.equal(Dialogue.shouldAutoClose({ expiresAt: 11 }, ctx), false);
});

test("dialogue pauses non-demo notices only for their actual overlap and queues passively in FIFO order", () => {
  const { resumeMessages, queuePush, queueNext } = Dialogue;
  const msgs = [
    { from: 0, until: 10 }, { from: 0, until: 15 }, { from: 12, until: 22 },
    { from: 21, until: 31 }, { from: 1, until: 15, demo: true },
  ];
  assert.deepEqual(resumeMessages(msgs, 10, 20), [
    msgs[0], { from: 10, until: 25 }, { from: 20, until: 30 }, msgs[3], msgs[4],
  ]);
  assert.deepEqual(resumeMessages(msgs, 10, 10), msgs);
  const first = queuePush([], { text: "First" });
  const q = queuePush(first, { text: "Second" });
  assert.equal(first.length, 1);
  assert.equal(queueNext(q).entry, first[0]);
  assert.equal(queueNext(queueNext(q).queue).entry.text, "Second");
  assert.deepEqual(queueNext([]), { entry: null, queue: [] });
});

function dialogueWorldFixture({ demo = false, demoGreet = false, check = false, live = false,
  storage, readRows, read, inputGeneration, sharedState = new Map(), worldProps = {}, evolutionLive = false, interactionsLive = false,
} = {}) {
  let active = "t1", activeSpace = "s", split = live, hasFocus = false, focusCalls = 0, stops = 0;
  let now = 0, visible = true, worldShown = true, anim = false, mapKey = "town", scene = "town";
  let people = [], spaceList = [{ id: "s", active: true }], machineList = [{ name: null, layout: "ready" }], detached = [], sceneActors;
  let talk = [];
  const nodes = new Map(), commands = [], overlays = [], after = [], every = [], walkers = new Map(), icons = new Map(), drawnPlayers = [], writes = [];
  const div = () => {
    const el = new Proxy({}, { get: (target, key) => {
      if (key in target) return target[key];
      if (key === "data") return target;
      if (key === "id") return (id) => { nodes.set(id, target); return el; };
      if (key === "when") return (ok, fn) => ok ? fn(el) : el;
      if (key === "child" || key === "children") return (...args) => { (target.kids ??= []).push(...args.flat()); return el; };
      if (key.startsWith("on_")) return (...args) => { target[key] = args.at(-1); return el; };
      return (...args) => { (target.styles ??= {})[key] = args; return el; };
    } });
    return el;
  };
  const actors = [
    { address: "demo0", kind: "agent", focused: true, status: "working", program: "Agent" },
    { address: "demo4", kind: "shell", status: "working", program: "cargo" },
  ];
  const town = { file: "map", w: 40, h: 40, town: [0, 0, 40, 40] };
  const X = {
    dir: "", towns: [{ key: "town" }], locations: [{ key: "gym" }],
    art: { towns: { town, other: town }, locations: { gym: { ...town, scene: { choreography: true } } }, effects: {} },
  };
  const cx = {
    spawn() {}, notify() { this.notifications = (this.notifications ?? 0) + 1; }, stop_propagation: () => stops++,
    timer: {
      after(ms, fn) {
        const entry = { ms, fn, cancelled: false };
        after.push(entry);
        return { cancel: () => { entry.cancelled = true; } };
      },
      every: (ms, fn) => every.push({ ms, fn }),
    },
    focus_handle: () => ({
      focus: () => { hasFocus = true; focusCalls++; },
      is_focused: () => hasFocus,
    }),
  };
  const World = roleWithStubs("world", {
    ...Dialogue, ...Balls, ...Evo, ...Ix, ...WalkerFrames, D: 2, P: {}, STATE: { idle: {} }, div, image: div,
    txt: (value) => div().child(value), effect: div, monLabel,
    icon: (_x, _species, _hop, id, _scale, _shiny, face) => { icons.set(id, face); return div().id(id); },
    partnerIcon: (_x, p, hop, id, _scale, face) => {
      icons.set(id, face);
      return div().id(id).child(p?.visualSpecies ?? p?.species).child(hop);
    },
    renderEvolution: (_x, p, _hop, id) => div().id(id).child(`${p.evoDisplay.phase}:${p.visualSpecies}:${!!p.shiny}`),
    fieldPartner: (_x, p, _spot, face, { id, evolving, hop }) => {
      icons.set(id, face);
      return evolving ? div().id(id).child(`${p.evoDisplay.phase}:${p.visualSpecies}:${!!p.shiny}`)
        : div().id(id).child(p?.visualSpecies ?? p?.species).child(hop);
    },
    swimmerKey: () => "swimmer_m", waterRipple: (_x, id) => div().id(id),
    shouldHop: (p, enabled) => !!(enabled && p.status === "working" && !p.evolving),
    renderBallFx: (_x, fx) => div().id(`test-ball-${fx.kind}-${fx.actor.id}`),
    koStars: () => [], shinySparkle: () => null,
    walker: (_x, _look, face, _anim, id) => { walkers.set(id, face); return div(); },
    walkerSize: () => ({ w: 32, h: 48 }), clip: (s) => s, upper: (s) => String(s ?? "").toUpperCase(),
    textWindow: (_x, _n, child) => div().child(child), pxSz: (n) => n, frameT: () => 16, uiFont: () => "", uiSz: (n) => n,
    isHookSubagent: (sub) => sub.kind === "hook", shortSubId: (sub) => sub.subagentId, subagentSourceLabel: () => "Hook",
    formatElapsedMs: () => "", openSubagentInspector: (sub) => commands.push(["inspect", sub.address]),
    openSubagentPane: (sub) => commands.push(["open", sub.address]),
    dialogWithSubagent: (sub) => commands.push(["reply", sub.address]),
    stopSubagent: (sub) => commands.push(["stop", sub.address]),
    checking: () => check, animPref: () => anim, animOn: () => anim && visible && worldShown, blockShown: (block) => block === "middle" ? split : worldShown,
    settings: () => ({ zoom: 1 }), shared: (key) => sharedState.get(key), window: () => ({ visible }),
    gitStore: { subscribe() {}, snapshot() {} }, subagentsStore: { subscribe() {}, talk: () => talk },
    focused: () => ({ terminal: active, space: activeSpace }), paneMode: () => split ? "split" : "hidden",
    run: (...args) => commands.push(args), setPaneMode: (mode) => { commands.push(["mode", mode]); split = mode === "split"; },
    openOverlay: (overlay) => overlays.push(overlay), demoTown: () => X.towns[0], normalizeDemoScene: () => null,
    cast: (_x, { space = null, demo: fixture = false } = {}) => fixture || !live ? actors
      : people.filter((p) => !space || p.space === space).map((p) => {
        const row = { ...p, focused: p.address === active };
        if (!evolutionLive || p.kind !== "agent" || !p.line) return row;
        const level = Number(sharedState.get("herdrmon.levels")?.[p.address] ?? 5);
        const species = Evo.speciesAt(p.line, level);
        const stone = Evo.everstoneFor(sharedState.get(Evo.EVERSTONE_KEY)?.entries[p.address], { ...p, species }, level);
        const evoDisplay = anim ? Evo.evolutionDisplay(sharedState.get(Evo.EVOLVING_KEY)?.entries[p.address], p, level, now) : null;
        const visualSpecies = evoDisplay ? Evo.evolutionVisualSpecies(evoDisplay) : stone?.species ?? species;
        return { ...row, level, species: stone?.species ?? species, visualSpecies, displaySpecies: monLabel(visualSpecies), evoDisplay,
          evolveStopped: !!stone, evolving: !!evoDisplay && Evo.evolutionIsActive(evoDisplay.phase) };
      }),
    RNG_REPORT_KEY, ROLLS_KEY, weather: () => ({ kind: "clear" }), resolveWorldWeather, colorway: () => ({ key: "green" }),
    resolveWorldView: interactionsLive ? resolveWorldView : () => ({ id: scene }), resolveScene: () => ({}), sceneLocationFor,
    planScene: interactionsLive ? Choreography.planScene : ({ focusedPerson }) => ({ entityTiles: [], motionActive: false, focusedPerson }),
    sceneFrame: interactionsLive ? Choreography.sceneFrame : (plan, tick) => ({ actors: sceneActors?.(plan, tick) ?? [], effects: [] }),
    readRolls, shinyOdds: () => shinyOddsOf(sharedState.get("herdrmon.shinyOdds")),
    rayquazaSprite: (_x, id, shiny, anim) => div().id(`${id}-test-palette`).child(`${shiny ? "shiny" : "normal"}:${anim ? "animated" : "static"}`),
    towns: () => ({ [activeSpace]: { key: mapKey } }),
    faceToward: (x, y, tx, ty) => x !== tx ? (x < tx ? "right" : "left") : (y < ty ? "down" : "up"),
    bfsPath: () => null, sceneTransitionMode: () => "fly",
    placeCast: (list, _town, _seed, opts) => ({ out: live ? Object.fromEntries(list.filter((p) => !p.unplaced).map((p, i) => {
      const base = p.spot ?? { x: 10 + 3 * i, y: 15, trainerSpot: { x: 11 + 3 * i, y: 15 } };
      return [p.address, { ...base, ...opts?.pinned?.get(p.address) }];
    })) : {
      demo0: { x: 25, y: 20, trainerSpot: { x: 24, y: 20 } },
      demo4: { x: 30, y: 22, trainerSpot: { x: 29, y: 22 } },
    }, walkSet: new Set(), entityTiles: new Set() }),
    spaces: () => live ? spaceList : assert.fail("dialogue checked live spaces"),
    machines: () => live ? machineList : assert.fail("dialogue checked live machines"),
    panes: () => live ? [] : assert.fail("dialogue checked live panes"),
    terminals: () => live ? [...people, ...detached].map((p) => ({ address: p.address, state: "live" }))
      : assert.fail("dialogue checked live terminals"),
    setAgentOrder: () => { if (!live) assert.fail("dialogue touched agent order"); },
    setShared: (key, value) => {
      if (live && key === Balls.FIELD_KEY) { sharedState.set(key, value); return; }
      if (!evolutionLive) assert.fail("dialogue wrote shared state");
      writes.push([key, value]);
      sharedState.set(key, value);
    },
    host: { terminalInputGeneration: inputGeneration },
    terminalRows: (...args) => readRows ? readRows(...args) : null,
    hc: (...args) => read ? read(...args) : assert.fail("unexpected terminal subprocess"),
    ...(live ? { Date: { now: () => now } } : {}),
    ...(storage ? { sessionStorage: storage } : {}),
  });
  const t1 = { address: "t1", kind: "agent", status: "working", program: "Cursor" };
  const t2 = { address: "t2", kind: "agent", status: "blocked", program: "Codex" };
  // The Bar writes levels before World draws them.
  const taskStatus = {};
  const award = () => {
    const next = Evo.awardLevels(people, taskStatus, {
      levels: sharedState.get(Evo.LEVELS_KEY), evolving: sharedState.get(Evo.EVOLVING_KEY), animated: anim, now,
    });
    for (const [key, field] of [[Evo.EVOLVING_KEY, "evolving"], [Evo.LEVELS_KEY, "levels"]]) {
      if (field in next) { writes.push([key, next[field]]); sharedState.set(key, next[field]); }
    }
  };
  const makeWorld = () => {
    const world = new World();
    world.init({ demo, demoGreet, ...worldProps }, X, cx);
    world.dialogueContext = {
      spaceId: "s", mapKey: "town", focusedAddress: "t1", focusedActor: t1, addresses: new Set(["t1", "t2"]),
    };
    if (live) {
      if (!evolutionLive) world.observe = () => {};
      world.renderPlayer = (_p, ps) => { drawnPlayers.push(ps); return div(); };
      world.renderTownspersonFly = () => [];
      world.renderFly = () => [];
      world.renderSceneEffects = () => [];
    }
    return world;
  };
  const world = makeWorld();
  return {
    world, cx, X, t1, t2, nodes, commands, overlays, every, after, focusCalls: () => focusCalls, stops: () => stops,
    blur: () => { hasFocus = false; },
    select: (p) => { active = p.address; Object.assign(world.dialogueContext, { focusedAddress: active, focusedActor: p }); },
    setSplit: (value) => { split = value; world.dialogueContext.split = value; },
    render: (at = now, view = world) => { now = at; if (evolutionLive) award(); nodes.clear(); walkers.clear(); icons.clear(); drawnPlayers.length = 0; return view.render(cx); },
    makeWorld, walkers, icons, drawnPlayers, sharedState, writes,
    setTalk: (...rows) => { talk = rows; },
    setPeople: (...list) => { people = list; },
    setDetached: (...list) => { detached = list; },
    setSpaces: (...list) => { spaceList = list; },
    setMachines: (...list) => { machineList = list; },
    setActive: (address, space = activeSpace) => { active = address; activeSpace = space; },
    setVisible: (value) => { visible = value; },
    setWorldShown: (value) => { worldShown = value; },
    setAnim: (value) => { anim = value; },
    setMap: (value) => { mapKey = value; },
    setScene: (value) => { scene = value; world.sceneResolved = { id: value }; },
    setSceneActors: (value) => { sceneActors = value; },
  };
}

const evolutionAgent = (address, species, next, extra = {}) => ({
  address, space: "s", tab: "tab", kind: "agent", status: "working", ball: "poke", shiny: address === "t1",
  partnerKey: address, line: [species, 16, next], subs: [], ...extra,
});
const evoFixture = (levels, opts = {}) => {
  const f = dialogueWorldFixture({ live: true, evolutionLive: true, sharedState: new Map([["herdrmon.levels", levels], ...Object.entries(opts)]) });
  f.setAnim(true);
  f.world.renderWildAttack = (_p, _s, _target, _anim, id) => {
    f.nodes.set(`${id}-wild`, true);
    return [];
  };
  return f;
};

test("World observes a parallel crossing before the level write and drives sprites and both dialogue reveals on one clock", () => {
  const f = evoFixture({ t1: 15, t2: 15 });
  const torchic = evolutionAgent("t1", "torchic", "combusken", {
    spot: { x: 7, y: 7, trainerSpot: { x: 6, y: 7 }, wildSpot: { x: 9, y: 7 } },
  });
  const mudkip = evolutionAgent("t2", "mudkip", "marshtomp");
  const other = evolutionAgent("other", "treecko", "grovyle", {
    spot: { x: 12, y: 7, trainerSpot: { x: 11, y: 7 }, wildSpot: { x: 14, y: 7 } },
  });
  f.setPeople(torchic, mudkip, other);
  f.render(10);
  f.setPeople({ ...torchic, status: "done" }, { ...mudkip, status: "idle" }, other);
  f.render(20);
  assert.deepEqual(f.writes.map(([key]) => key), [Evo.EVOLVING_KEY, "herdrmon.levels"]);
  const entries = f.sharedState.get(Evo.EVOLVING_KEY).entries;
  assert.equal(entries.t1.at, 20 + Evo.EVO_LEAD_MS);
  assert.equal(entries.t1.at, entries.t2.at);
  assert.equal(f.sharedState.get("herdrmon.levels").t1, 16);
  assert.equal(f.world.messageAt(20).text, "TORCHIC grew to Lv. 16!");
  assert.equal(f.nodes.has("hm-evolution-stop"), false);
  assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["torchic", false]);
  // The next task during lead still hops and attacks as the old icon.
  f.setPeople(torchic, { ...mudkip, status: "idle" }, other);
  f.render(entries.t1.at - 1);
  assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["torchic", true]);
  assert.equal(f.nodes.has("hm-t1-wild"), true);
  const left = f.nodes.get("hm-t1-p").styles.left[0];
  f.setPeople({ ...torchic, spot: { ...torchic.spot, x: 20 } }, { ...mudkip, status: "idle" }, other);
  const at = entries.t1.at;
  f.render(at);
  assert.equal(f.nodes.get("hm-t1-p").styles.left[0], left);
  assert.equal(f.nodes.has("hm-t1-wild"), false);
  assert.equal(f.nodes.has("hm-other-wild"), true);
  assert.equal(f.world.evolutionBox(at).text, "What? TORCHIC and MUDKIP are evolving!");
  assert.equal(f.world.evolutionBox(at).focusOwned, false);
  assert.equal(f.nodes.has("hm-dialogue") && f.nodes.has("hm-evolution-stop"), true);
  assert.equal(f.focusCalls(), 0);
  f.render(at + Evo.EVO_FLASH_AT);
  assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["flash:torchic:true"]);
  f.render(at + Evo.EVO_REVEAL_AT);
  assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["reveal:combusken:true"]);
  assert.equal(f.world.evolutionBox(at + Evo.EVO_REVEAL_AT).text, "Congratulations! Your TORCHIC evolved into COMBUSKEN!");
  assert.equal(f.nodes.has("hm-evolution-stop"), false);
  f.render(at + 5510);
  assert.equal(f.world.evolutionBox(at + 5510).text, "Congratulations! Your MUDKIP evolved into MARSHTOMP!");
  const expiry = at + Evo.EVO_TOTAL_MS, wake = f.after.at(-1), pending = f.cx.notifications ?? 0;
  assert.equal(wake.ms, expiry - (at + 5510));
  wake.fn(f.cx);
  assert.equal(f.cx.notifications, pending + 1, "the current wake requests one render");
  f.render(expiry);
  assert.equal(f.nodes.has("hm-dialogue"), false);
  assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["combusken", true]);
  assert.ok(f.nodes.has("hm-t2-pi") && !f.nodes.has("test-ball-out-mon:t2"), "the idle sibling stays out after evolution");
  f.render(expiry + Balls.BALL_OUT_MS);
  assert.equal(f.world.animTimer, null);
});

test("World protects focus-owned conversations and offers passive mouse stop or explicit B/Esc", () => {
  for (const press of ["mouse", "b", "escape"]) {
    const f = evoFixture({ t1: 15, t2: 15 });
    const a = evolutionAgent("t1", "torchic", "combusken"), sibling = { ...a, address: "t2" };
    f.setPeople(a, sibling);
    f.render(10);
    f.setPeople({ ...a, status: "done" }, { ...sibling, status: "done" });
    f.render(20);
    const at = f.sharedState.get(Evo.EVOLVING_KEY).entries.t1.at;
    f.world.showDialogue({ text: "The active conversation stays here.", choices: [], allowInSplit: true }, f.cx, { focus: true, now: at - 1 });
    f.render(at);
    assert.equal(f.world.evolutionBox(at), null);
    assert.equal(f.world.dialogue.focusOwned, true);
    assert.equal(f.nodes.has("hm-evolution-stop"), false);
    assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["intro:torchic:true"], "the sprite clock does not pause");
    f.world.closeDialogue(null, { now: at + 1 });
    f.blur();
    f.render(at + 2);
    const before = f.focusCalls();
    if (press === "mouse") {
      f.nodes.get("hm-dialogue").on_key_down({ key: "b" }, f.cx);
      assert.equal(f.sharedState.has(Evo.EVERSTONE_KEY), false);
      f.nodes.get("hm-evolution-stop").on_click({}, f.cx);
      assert.equal(f.focusCalls(), before, "the mouse button never focuses the box");
    } else {
      f.nodes.get("hm-t1-p").on_click({}, f.cx);
      assert.equal(f.focusCalls(), before + 1);
      f.nodes.get("hm-dialogue").on_key_down({ key: press }, f.cx);
    }
    f.render(at + 2);
    const cancelled = f.sharedState.get(Evo.EVOLVING_KEY).entries.t1;
    assert.equal(cancelled.cancelledAt, at + 2);
    assert.equal(f.sharedState.get("herdrmon.levels").t1, 16);
    assert.deepEqual(Object.keys(f.sharedState.get(Evo.EVERSTONE_KEY).entries), ["t1"]);
    assert.equal(f.world.evolutionBox(at + 2).text, "Huh? TORCHIC stopped evolving!");
    assert.deepEqual(f.nodes.get("hm-t1-pi").kids, ["torchic", false]);
    f.render(at + 2 + Evo.EVO_CANCEL_MS);
    assert.equal(f.world.evolutionBox(at + 2 + Evo.EVO_CANCEL_MS).text, "What? TORCHIC is evolving!", "sibling continues");
  }
});

test("World does not announce an invisible or sending-out evolution, and choreographed actors pin their anchors", () => {
  const f = evoFixture({ t1: 15 });
  const agent = evolutionAgent("t1", "treecko", "grovyle");
  f.setScene("gym");
  f.setSceneActors(({ focusedPerson }, tick) => focusedPerson ? [{
    id: "gym-partner", type: "partner", person: focusedPerson, anchor: { x: 6 + tick, y: 7 },
    face: "left", mode: "roam",
  }] : []);
  f.setPeople(agent);
  f.render(10);
  f.setPeople({ ...agent, status: "done" });
  f.render(20);
  const left = f.nodes.get("gym-partner").styles.left[0], at = f.sharedState.get(Evo.EVOLVING_KEY).entries.t1.at;
  f.render(at);
  assert.equal(f.nodes.get("gym-partner").styles.left[0], left);
  assert.equal(f.nodes.get("gym-partner").styles.transition, undefined);
  assert.deepEqual(f.nodes.get("gym-partner-icon").kids, ["intro:treecko:true"]);
  f.setSceneActors(() => []);
  f.render(at + 100);
  assert.equal(f.nodes.has("hm-dialogue"), false);
  f.setSceneActors(({ focusedPerson }) => [{ id: "gym-partner", type: "partner", person: focusedPerson, anchor: { x: 7, y: 7 } }]);
  f.render(at + 200);
  assert.deepEqual(f.nodes.get("gym-partner-icon").kids, ["grovyle", false], "returning mid-effect is settled");

  const arriving = evoFixture({ t1: 16 });
  const entry = Evo.detectEvolution(agent, 15, 16, 1000);
  arriving.render(entry.at - 1);
  arriving.sharedState.set(Evo.EVOLVING_KEY, Evo.evolutionState({ t1: entry }));
  arriving.setPeople({ ...agent, status: "done" });
  arriving.render(entry.at);
  assert.equal(arriving.nodes.has("test-ball-in-mon:t1"), true);
  assert.equal(arriving.nodes.has("hm-dialogue"), false);
  arriving.render(entry.at + Balls.BALL_IN_MS);
  assert.deepEqual(arriving.nodes.get("hm-t1-pi").kids, ["grovyle", false]);
  assert.equal(arriving.nodes.has("hm-dialogue"), false);
});

test("Evolution preview skips startup tokens, works in an empty map, and settles under reduced motion", () => {
  const f = evoFixture({}, { [Evo.EVO_DEMO_KEY]: { action: "play", token: "stale" } });
  f.render(10);
  assert.equal(f.nodes.has("hm-evolution-demo"), false);
  f.sharedState.set(SOOTOPOLIS_DEMO_KEY, { action: "play", token: "sootopolis", restorePaneMode: "maximized" });
  f.sharedState.set(Evo.EVO_DEMO_KEY, { action: "play", token: "fresh", restorePaneMode: "maximized" });
  f.render(20);
  assert.equal(f.nodes.has("hm-evolution-demo"), true);
  assert.deepEqual(f.nodes.get("hm-evolution-demo-partner-icon").kids, ["intro:treecko:true"]);
  assert.equal(f.sharedState.get(SOOTOPOLIS_DEMO_KEY), null);
  f.setAnim(false);
  f.render(100);
  assert.deepEqual(f.nodes.get("hm-evolution-demo-partner-icon").kids, ["grovyle", false]);
  f.setAnim(true);
  f.render(200);
  assert.deepEqual(f.nodes.get("hm-evolution-demo-partner-icon").kids, ["grovyle", false], "toggling motion on does not rewind the preview");
  f.render(100 + Evo.EVO_TOTAL_MS - Evo.EVO_REVEAL_AT);
  assert.equal(f.nodes.has("hm-evolution-demo"), false);
  assert.deepEqual(f.commands.filter(([name]) => name === "mode"), [["mode", "maximized"]]);
  assert.deepEqual(f.writes.map(([key]) => key), [SOOTOPOLIS_DEMO_KEY, Evo.EVO_DEMO_KEY]);
});

test("World waits before facing or talking but keeps independent wild and kept-child spots visible", () => {
  const f = dialogueWorldFixture({ live: true });
  const nested = { kind: "terminal", address: "t2", rollKey: "a:t2", name: "child", species: "treecko", ball: "master", status: "idle" };
  const parent = ballPerson("t1", null, { space: "s", subs: [nested], status: "working",
    spot: { x: 10, y: 15, trainerSpot: { x: 11, y: 15 }, wildSpot: { x: 9, y: 15 }, subSpots: [{ x: 10, y: 16 }] } });
  const child = ballPerson("t2", "master", { space: "s", status: "idle" });
  const wild = [];
  f.world.syncPlayer = () => ({ mode: "idle", x: 11, y: 15, face: "left" });
  f.world.renderWildAttack = (p) => { wild.push(p.address); return []; };
  f.setSplit(false);
  f.setAnim(true);
  f.setPeople(child);
  f.render(0);
  f.setPeople(parent);
  f.world.speech.t1 = { text: "Ready to talk." };
  f.render(20);
  assert.ok(f.world.ballState.pending.has("mon:t1"));
  assert.ok(f.after.some(({ ms }) => ms === 33), "pending alone wakes the animation ticker");
  assert.equal(f.world.dialogue, null);
  assert.equal(f.nodes.has("hm-t1-p") || f.nodes.has("hm-t1-emote"), false);
  assert.ok(f.nodes.has("hm-t1-s0"), "known terminal stays visible when it becomes a child");
  assert.deepEqual(wild, ["t1"]);
  f.setPeople({ ...parent, ball: "ultra" });
  f.render(200);
  assert.ok(f.nodes.has("test-ball-in-mon:t1"));
  assert.equal(f.world.dialogue, null);
  f.render(700);
  assert.ok(f.nodes.has("hm-t1-p") && f.nodes.has("hm-t1-emote"));
  assert.equal(f.world.dialogue?.text, "Ready to talk.");
});

test("World renders KO immediately, preserves recall during Rayquaza, and resets before demo playback", () => {
  const sharedState = new Map();
  const f = dialogueWorldFixture({ live: true, sharedState });
  const p = ballPerson("t1", "luxury", { space: "s", status: "working" });
  const ko = { kind: "shell", address: p.address, space: "s", status: "idle", ko: { species: "treecko", ball: "poke" },
    spot: { x: 10, y: 15, trainerSpot: { x: 11, y: 15 }, koSpot: { x: 11, y: 16 } } };
  f.setAnim(true);
  f.setPeople(p);
  f.render(0);
  f.setPeople(ko);
  f.render(1);
  assert.equal(f.world.ballState.fx.size, 0);
  assert.ok(f.nodes.has("hm-t1-ko"), "the shell's independent Fly-In never hides its KO spot");
  f.setPeople(p);
  f.render(2);
  assert.ok(f.nodes.has("test-ball-in-mon:t1"));
  f.render(502);
  sharedState.set(Sky.SKY_FLIGHT_KEY, Sky.makeFlight({ now: 503, pid: 0, frame: 2, spaceKey: "s", weatherKind: "clear" }));
  f.setPeople();
  f.render(503);
  assert.ok(f.nodes.has("hm-ray"));
  assert.ok(f.nodes.has("test-ball-out-mon:t1"));
  assert.equal(f.world.ballState.fx.get("mon:t1").ball, "luxury");
  f.X.art.locations.legends = f.X.art.towns.town;
  f.world.syncSootopolisDemo = () => ({ tick: 0 });
  f.world.renderSootopolisDemo = () => null;
  f.render(504);
  assert.equal(f.world.ballState.fx.size + f.world.ballState.pending.size + f.world.ballState.prev.size, 0);
});

test("World consumes fresh tokens only in visible towns and freezes shiny art and copy", () => {
  const sharedState = new Map([[ROLLS_KEY, { salt: 0 }], ["herdrmon.shinyOdds", 1]]);
  const f = dialogueWorldFixture({ live: true, sharedState });
  const publish = (now, frame, weatherKind) => sharedState.set(Sky.SKY_FLIGHT_KEY,
    Sky.makeFlight({ now, frame, weatherKind, pid: 0x12345678, spaceKey: "s" }));
  publish(-1, 0, "rain");
  f.render(1);
  assert.equal(f.world.ray, null);
  f.setWorldShown(false);
  publish(100, 2, "rain");
  f.render(100);
  assert.equal(f.world.ray, null);
  f.setWorldShown(true);
  f.render(2600);
  assert.equal(f.world.ray, null, "exactly 2500 ms old is stale");
  f.setScene("gym");
  publish(2700, 4, "rain");
  f.render(2700);
  assert.equal(f.world.ray, null, "scripted scenes don't consume sky flights");
  f.setScene("town");
  publish(2800, 6, "rain");
  f.world.say("A normal notice", 2800);
  f.render(2800);
  const first = f.world.ray.token, [phase, end] = f.after.filter(({ ms }) => ms === 150 || ms === Sky.FLIGHT_MS);
  assert.equal(first, "2800:6");
  assert.deepEqual(f.nodes.get("hm-ray").styles.left, [(1200 - 128) / 2]);
  assert.equal(f.nodes.get("hm-ray").styles.transition, undefined);
  assert.equal(f.nodes.get("hm-ray-bob").styles?.loop, undefined);
  assert.deepEqual(f.nodes.get("hm-ray-test-palette").kids, ["shiny:static"]);
  assert.equal(f.world.messageAt(2800).text, "A shiny RAYQUAZA flew across the sky!");
  sharedState.set("herdrmon.shinyOdds", 0);
  f.render(2801);
  assert.deepEqual(f.nodes.get("hm-ray-test-palette").kids, ["shiny:static"]);
  assert.equal(f.world.messageAt(2801).text, "A shiny RAYQUAZA flew across the sky!");
  const reload = f.makeWorld();
  f.render(2802, reload);
  assert.equal(reload.ray, null, "fresh-by-age but pre-reload tokens are ignored");
  publish(2900, 8, "drought");
  f.render(2900);
  assert.equal(f.world.ray.token, "2900:8");
  phase.fn(f.cx);
  end.fn(f.cx);
  assert.equal(f.world.ray.phase, 0, "old callbacks cannot move or clear the newer flight");
  assert.equal(f.world.messageAt(2900).text, "RAYQUAZA flew across the sky. The weather cleared!");
  f.after.filter(({ ms }) => ms === 150).at(-1).fn(f.cx);
  assert.equal(f.world.ray.phase, 1);
  f.after.filter(({ ms }) => ms === Sky.FLIGHT_MS).at(-1).fn(f.cx);
  f.render(2902);
  assert.equal(f.world.ray, null, "seen token never restarts");
});

function sanctuarySkyFixture() {
  const nodes = new Map(), after = [], every = [];
  const sharedState = new Map([[ROLLS_KEY, { salt: 0 }], ["herdrmon.shinyOdds", 1],
    [SOOTOPOLIS_DEMO_KEY, { action: "play", token: "old-demo" }]]);
  const state = { now: 100, window: true, tab: false, anim: false, people: [] };
  const div = () => {
    const el = new Proxy({}, { get: (target, method) => {
      if (method in target) return target[method];
      if (method === "id") return (id) => { nodes.set(id, target); return el; };
      if (method === "when") return (ok, fn) => ok ? fn(el) : el;
      if (method === "child" || method === "children") return (...args) => { (target.kids ??= []).push(...args.flat()); return el; };
      return (...args) => { (target.styles ??= {})[method] = args; return el; };
    } });
    return el;
  };
  const X = { dir: "", towns: [{ key: "town" }], frameN: () => 1,
    art: { towns: { town: { town: [0, 0, 40, 40], w: 40, h: 40, file: "map" } }, walkers: {} } };
  const cx = { focus_handle: () => ({}), notify() {}, timer: {
    after: (ms, fn) => after.push({ ms, fn }), every: (ms, fn) => every.push({ ms, fn }),
  } };
  const Sanctuary = roleWithStubs("sanctuary", {
    ...Balls, ...SanctuaryModel, ...Dialogue, D: 2, P: {}, div, image: div,
    STATE: { working: { word: "Working" } }, frameT: () => 4, upper: (value) => String(value).toUpperCase(),
    clip: (value, n) => (value.length > n ? `${value.slice(0, n - 1)}…` : value),
    txt: (value) => div().child(value), checking: () => false, animOn: () => state.anim,
    syncEvolutionWake() {},
    settings: () => ({}), props: () => ({}), shared: (key) => sharedState.get(key), readRolls, ROLLS_KEY,
    shinyOdds: () => shinyOddsOf(sharedState.get("herdrmon.shinyOdds")),
    subagentsStore: { subscribe() {} },
    setShared: (key, value) => { assert.ok([Balls.FIELD_KEY, "herdrmon.globalView"].includes(key), key); sharedState.set(key, value); },
    window: () => ({ visible: state.window }), sanctuaryTabShown: () => state.tab,
    spaces: () => [{ id: "s", active: true }], sanctuarySpace: () => null, terminals: () => [], machines: () => [{ layout: "ready" }],
    placePastures: (people) => [{ out: Object.fromEntries(people.map(({ address }, i) => [address, { x: 4 + i, y: 7 }])) }],
    cast: () => state.people, weather: () => ({ kind: "clear" }), uiFont: () => "", uiSz: (n) => n,
    Date: { now: () => state.now },
    rayquazaSprite: (_x, id, shiny, anim) => div().id(`${id}-test-palette`).child(`${shiny ? "shiny" : "normal"}:${anim ? "animated" : "static"}`),
    renderBallFx: (_x, fx) => div().id(`test-sanc-ball-${fx.kind}-${fx.actor.id}`),
    textWindow: (_x, _n, child) => child, faceToward: () => "left",
  });
  const make = (props = {}) => {
    const view = new Sanctuary();
    view.init(props, X, cx);
    view.trainerPosition = () => null;
    view.trainerLook = () => ({});
    view.renderEntity = () => [];
    view.renderTalk = () => null;
    return view;
  };
  const view = make();
  return { view, make, cx, nodes, after, every, state, sharedState,
    render: (now = state.now, target = view) => { state.now = now; nodes.clear(); target.render(cx); } };
}

test("Sanctuary speech is one bottom dialogue box with REPLY / OPEN PANES, one speaker at a time", () => {
  const f = sanctuarySkyFixture(), view = f.make();
  const talk = (people) => { f.nodes.clear(); return Object.getPrototypeOf(view).renderTalk.call(view, people, 800); };
  const words = (node) => (node?.kids ?? []).flatMap((kid) => typeof kid === "string" ? [kid] : words(kid));
  const people = [
    { address: "a", kind: "agent", status: "working", tabName: "fix login", displaySpecies: "Charmeleon" },
    { address: "b", kind: "agent", status: "blocked", tabName: "migrate db", displaySpecies: "Mudkip" },
  ];
  view.speech = { a: { text: "Running the tests." } };
  view.selected = "b";
  assert.ok(talk(people));
  assert.deepEqual(words(f.nodes.get("hm-sanc-talk")).filter((w) => w !== "▼"), ["MIGRATE DB: Mudkip needs you!"]);
  assert.ok(f.nodes.has("hm-sanc-choice-reply") && f.nodes.has("hm-sanc-choice-open-panes"));
  f.nodes.get("hm-sanc-talk").styles.on_click[0]({}, { stop_propagation() {}, notify() {} });
  talk(people);
  assert.deepEqual(words(f.nodes.get("hm-sanc-talk")), ["FIX LOGIN: Running the tests."]);
  view.dismissed.add("a");
  assert.equal(talk(people), null);
});

test("Sanctuary overlay and tab consume the same flight without replay; reduced motion stays static", () => {
  const f = sanctuarySkyFixture(), { sharedState, state, view } = f;
  const overlay = f.make({ overlay: "dialog" });
  const flight = Sky.makeFlight({ now: 101, frame: 2, weatherKind: "rain", pid: 0, spaceKey: "s" });
  sharedState.set(Sky.SKY_FLIGHT_KEY, flight);
  f.render(101);
  assert.equal(view.ray, null, "not a shown tab");
  state.window = false;
  f.render(102, overlay);
  assert.equal(overlay.ray, null, "overlay respects window visibility");
  state.window = true;
  f.render(103, overlay);
  assert.equal(overlay.ray.token, flight.token);
  assert.deepEqual(f.nodes.get("hm-sanc-rayquaza").styles.left, [(900 - 128) / 2]);
  assert.equal(f.nodes.get("hm-sanc-rayquaza").styles.transition, undefined);
  assert.equal(f.nodes.get("hm-sanc-rayquaza").styles.loop, undefined);
  assert.deepEqual(f.nodes.get("hm-sanc-rayquaza-test-palette").kids, ["shiny:static"]);
  const announcement = () => f.nodes.get("hm-sanc-ray-notice").kids[0].kids[0];
  assert.equal(announcement(), "A shiny RAYQUAZA flew across the sky!");
  state.tab = true;
  f.render(104);
  assert.equal(view.ray.token, overlay.ray.token);
  sharedState.set("herdrmon.shinyOdds", 0);
  f.render(105);
  assert.equal(announcement(), "A shiny RAYQUAZA flew across the sky!");
  const reload = f.make();
  f.render(106, reload);
  assert.equal(reload.ray, null);
  sharedState.set(SOOTOPOLIS_DEMO_KEY, { action: "play", token: "new-demo" });
  f.render(107);
  assert.equal(view.ray, null);
  sharedState.delete(SOOTOPOLIS_DEMO_KEY);
  sharedState.set(Sky.SKY_FLIGHT_KEY, Sky.makeFlight({ now: 108, frame: 4, weatherKind: "rain", pid: 0, spaceKey: "s" }));
  sharedState.set("herdrmon.emu", { terminal: "emu" });
  f.render(108);
  assert.equal(view.ray, null);
  sharedState.delete("herdrmon.emu");
  f.render(109);
  assert.equal(view.ray.token, "108:4");
  assert.equal(announcement(), "RAYQUAZA flew across the sky. The weather cleared!");
  const [, , phase, end] = f.after.filter(({ ms }) => ms === 150 || ms === Sky.FLIGHT_MS);
  phase.fn(f.cx);
  end.fn(f.cx);
  assert.equal(view.ray.phase, 0);
  assert.equal(view.ray.token, "108:4");
});

test("Sanctuary recall remains active when its Rayquaza token starts", () => {
  const f = sanctuarySkyFixture();
  f.state.tab = true;
  f.state.anim = true;
  f.state.people = [ballPerson("a1", "luxury", { space: "s" })];
  f.render(200);
  f.state.people = [];
  f.sharedState.set(Sky.SKY_FLIGHT_KEY, Sky.makeFlight({ now: 201, frame: 2, weatherKind: "clear", pid: 1, spaceKey: "s" }));
  f.render(201);
  assert.ok(f.nodes.has("hm-sanc-rayquaza"));
  assert.ok(f.nodes.has("test-sanc-ball-out-mon:a1"));
  assert.equal(f.view.ballState.fx.get("mon:a1").ball, "luxury");
});

test("the sky kit recognizes both Sanctuary surfaces and renders a static shiny palette and sparkle", () => {
  const source = runtimeSource("kit.js").replace(/^import [\s\S]*?;\n/gm, "")
    .replace(/^export \{[^\n]+\};\n/gm, "").replace(/^export /gm, "");
  const images = [], loops = [];
  const div = () => {
    const el = new Proxy({}, { get: (_target, key) => {
      if (key === "when") return (ok, fn) => ok ? fn(el) : el;
      if (key === "loop" || key === "transition") return (...args) => { loops.push(args); return el; };
      return () => el;
    } });
    return el;
  };
  const middle = { id: "middle", hidden: false }, world = { id: "world", hidden: true };
  let tabs = [], paneList = [];
  const kit = runInNewContext(`${source}\n({ blockShown, registerOverlay, unregisterOverlay, rayquazaSprite })`, {
    emerald: {}, emeraldArt: {}, FONT_DEFAULTS: { region: {}, pixel: {}, ui: {} },
    checking: () => false, closeOverlay() {}, openOverlay() {}, createOverlayTracker, sanctuarySpace: S.sanctuarySpace,
    layout: () => ({ children: [middle, world] }), spaces: () => tabs, panes: () => paneList,
    div, image: (file) => { images.push(file); return div(); },
  });
  assert.equal(kit.blockShown("world"), false);
  assert.equal(kit.blockShown("sanctuary"), false, "absence of a layout node does not imply visibility");
  kit.registerOverlay("sanctuary", "dlg");
  assert.equal(kit.blockShown("sanctuary"), true);
  kit.unregisterOverlay("sanctuary", "dlg");
  assert.equal(kit.blockShown("sanctuary"), false);
  tabs = [{ name: S.SANCTUARY_SPACE, named: true, active: true, tabs: [{ id: "sanc", active: true }] }];
  paneList = [{ tab: "sanc", mod: "herdrmon" }, { tab: "sanc", zoomed: true }];
  assert.equal(kit.blockShown("sanctuary"), false, "another zoomed pane covers the Sanctuary");
  paneList.pop();
  assert.equal(kit.blockShown("sanctuary"), true);
  middle.hidden = true;
  assert.equal(kit.blockShown("sanctuary"), false, "a hidden pane stack does not count");
  const X = { dir: "art", art: {
    mons: { rayquaza: { front: "normal.png", frontShiny: "shiny.png" } },
    effects: { sparkle: { file: "sparkle.png", fw: 8, fh: 8, frames: 4 } },
  } };
  kit.rayquazaSprite(X, "ray", true, false);
  assert.deepEqual([...images].sort(), ["art/shiny.png", "art/sparkle.png"]);
  assert.deepEqual(loops, []);
  kit.rayquazaSprite(X, "ray", false, false);
  assert.equal(images.at(-1), "art/normal.png");
});

test("evolution kit keeps shiny palettes, tolerates missing silhouettes, and deduplicates per-view deadline wakes", () => {
  const source = runtimeSource("kit.js").replace(/^import [\s\S]*?;\n/gm, "")
    .replace(/^export \{[^\n]+\};\n/gm, "").replace(/^export /gm, "");
  const images = [], ids = [], jobs = [];
  let visible = true, motion = true, isCheck = false, redraws = 0;
  const div = () => {
    const el = new Proxy({}, { get: (_target, key) => {
      if (key === "when") return (ok, fn) => ok ? fn(el) : el;
      if (key === "id") return (id) => { ids.push(id); return el; };
      return () => el;
    } });
    return el;
  };
  const kit = runInNewContext(`${source}\n({ partnerIcon, renderEvolution, clearEvolutionWake, syncEvolutionWake })`, {
    ...Evo, emerald: {}, emeraldArt: {}, FONT_DEFAULTS: { region: {}, pixel: {}, ui: {} },
    checking: () => isCheck, shared: () => motion, window: () => ({ visible: true }),
    closeOverlay() {}, openOverlay() {}, createOverlayTracker, div,
    image: (file) => { images.push(file); return div(); },
  });
  const X = { dir: "art", art: {
    mons: {
      treecko: { icon: "treecko.png", iconShiny: "treecko-shiny.png", iconWhite: "treecko-white.png" },
      grovyle: { icon: "grovyle.png", iconShiny: "grovyle-shiny.png" },
    }, effects: { sparkle: { file: "star.png", fw: 8, fh: 8, frames: 4 } },
  } };
  const partner = { partnerKey: "cursor", line: ["treecko", 16, "grovyle"] };
  const entry = Evo.detectEvolution(partner, 15, 16, 1000), at = entry.at;
  const personAt = (ms) => {
    const evoDisplay = Evo.evolutionDisplay(entry, partner, 16, at + ms);
    return { address: "t", species: "grovyle", shiny: true, evoDisplay,
      evolving: Evo.evolutionIsActive(evoDisplay.phase), visualSpecies: Evo.evolutionVisualSpecies(evoDisplay) };
  };
  kit.partnerIcon(X, personAt(-1), true, "lead");
  assert.ok(images.every((file) => file === "art/treecko-shiny.png"));
  images.length = 0;
  kit.renderEvolution(X, personAt(Evo.EVO_MORPH_AT), false, "morph");
  assert.deepEqual(images, ["art/treecko-shiny.png", "art/treecko-white.png"]);
  assert.equal(ids.filter((id) => id.startsWith("morph-evo-light-")).length, 6);
  images.length = 0;
  kit.renderEvolution(X, personAt(Evo.EVO_FLASH_AT), false, "flash");
  assert.deepEqual(images, ["art/grovyle-shiny.png"], "missing white art uses the correctly colored target with a light flash");
  assert.ok(ids.includes("flash-evo-light-flash"));
  images.length = 0;
  kit.renderEvolution(X, personAt(Evo.EVO_REVEAL_AT), false, "reveal");
  assert.equal(images[0], "art/grovyle-shiny.png");
  assert.ok(images.includes("art/star.png"));

  const cx = { notify: () => redraws++, timer: { after(ms, callback) {
    const job = { ms, callback, cancelled: false };
    jobs.push(job);
    return { cancel: () => { job.cancelled = true; } };
  } } };
  const view = {};
  const wake = (ms, coarse = true) => kit.syncEvolutionWake(view, cx, [personAt(ms)], at + ms, { visible: () => visible, coarse });
  wake(0);
  wake(100);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].ms, Evo.EVO_FLASH_AT);
  jobs[0].callback(cx);
  assert.equal(redraws, 1);
  wake(Evo.EVO_FLASH_AT);
  assert.equal(jobs[1].ms, Evo.EVO_REVEAL_AT - Evo.EVO_FLASH_AT);
  visible = false;
  wake(Evo.EVO_FLASH_AT + 1);
  assert.equal(jobs[1].cancelled, true);
  jobs[1].callback(cx);
  assert.equal(redraws, 1);
  visible = true;
  motion = false;
  wake(0);
  motion = true;
  isCheck = true;
  wake(0);
  isCheck = false;
  view.demo = true;
  wake(0);
  assert.equal(jobs.length, 2, "hidden, disabled, check and demo views schedule no wakes");
  view.demo = false;
  wake(Evo.EVO_MORPH_AT, false);
  wake(Evo.EVO_MORPH_AT + 10, false);
  assert.equal(jobs.length, 3, "animation frame wake survives an unrelated redraw");
  assert.equal(jobs[2].ms, 40);
  kit.clearEvolutionWake(view);
  assert.equal(jobs[2].cancelled, true);
});

test("screenshot Rayquaza is an explicit reproducible frame with no timers, shared writes, or live replay", () => {
  const f = dialogueWorldFixture({ demo: true, worldProps: { demoCapture: true } });
  f.setAnim(true);
  f.world.captureCommand("rayquaza", f.cx);
  f.render();
  assert.equal(f.nodes.has("hm-ray"), false, "the live command is never used in capture");
  f.world.captureCommand("capture_rayquaza:0.40", f.cx);
  f.render();
  assert.deepEqual(f.nodes.get("hm-ray").styles.left, [Math.round(1240 - 1520 * 0.4)]);
  assert.equal(f.nodes.get("hm-ray").styles.transition, undefined);
  f.world.captureCommand("capture_rayquaza:0.50", f.cx);
  f.render();
  assert.deepEqual(f.nodes.get("hm-ray").styles.left, [480]);
  assert.equal(f.after.length + f.every.length, 0);
  f.world.captureCommand("capture_sootopolis_duel", f.cx);
  f.render();
  assert.equal(f.world.captureStage.phase, "duel");
  assert.equal(f.nodes.has("hm-ray"), false);
  f.world.captureCommand("capture_sootopolis_ray", f.cx);
  assert.equal(f.world.captureStage.forceRay, true);
  f.world.captureCommand("capture_sootopolis_stop", f.cx);
  assert.equal(f.world.captureStage, null);
});

test("World clears pending arrivals when hidden or switched to reduced motion and silently baselines again", () => {
  const f = dialogueWorldFixture({ live: true });
  f.world.syncPlayer = () => null;
  const a = ballPerson("t1", null, { space: "s", status: "idle" });
  const b = ballPerson("t2", "great", { space: "s", status: "idle" });
  f.setAnim(true);
  f.render(0);
  f.setPeople(a);
  f.render(1);
  assert.equal(f.world.ballState.pending.size, 1);
  f.setAnim(false);
  f.render(2);
  assert.ok(f.nodes.has("hm-t1-p"));
  assert.equal(f.world.ballState.prev.size, 0);
  f.setAnim(true);
  f.render(3);
  assert.equal(f.world.ballState.pending.size + f.world.ballState.fx.size, 0);
  f.setPeople(a, b);
  f.render(4);
  assert.equal(f.world.ballState.fx.size, 1);
  f.setWorldShown(false);
  f.render(5);
  assert.equal(f.world.ballState.prev.size, 0);
  f.setWorldShown(true);
  f.render(6);
  assert.equal(f.world.ballState.fx.size, 0);
});

test("World and Sanctuary static demo and check paths schedule no ball work or writes", () => {
  for (const [demo, check] of [[true, false], [false, true]]) {
    const f = dialogueWorldFixture({ demo, check });
    f.setAnim(true);
    f.render(100);
    assert.equal(f.after.length + f.every.length + f.world.ballState.prev.size, 0);
  }
  let check = false, now = 0, visible = true;
  const fail = () => assert.fail("static Sanctuary touched a live host or scheduled a timer");
  const el = new Proxy({}, { get: (_target, method) => method === "when" ? (ok, fn) => (ok ? fn(el) : el) : () => el });
  const map = { town: [0, 0, 40, 40], w: 40, h: 40, file: "map" };
  const cx = { focus_handle: () => ({}), notify() {}, timer: { after: fail, every: fail } };
  const Sanctuary = roleWithStubs("sanctuary", {
    ...Balls, ...SanctuaryModel, readyMachinesOf: Dialogue.readyMachinesOf, D: 2, P: {}, div: () => el, image: () => el, txt: () => el,
    checking: () => check, animOn: () => visible, settings: () => ({}), shared: () => null, props: () => ({}),
    syncEvolutionWake() {},
    spaces: fail, machines: fail, terminals: fail, setShared: fail,
    renderBallFx: fail, cast: () => [], demoSpaces: () => ({ all: [] }), weather: () => ({}), uiFont: () => "", uiSz: (n) => n,
    placePastures: () => [{ out: {} }], Date: { now: () => now },
  });
  for (const demo of [true, false]) {
    check = !demo;
    const view = new Sanctuary();
    view.init({ demo }, { towns: [{ key: "town" }], art: { towns: { town: map }, walkers: {} } }, cx);
    view.trainerLook = () => ({});
    view.render(cx);
    assert.equal(view.ballState.prev.size, 0);
  }
  check = false;
  const ticks = [], view = new Sanctuary();
  view.surfaceVisible = () => visible;
  view.ballState = { ...Balls.createBallState(), pending: new Map([["mon:t1", 0]]) };
  view.ensureTicker({ timer: { after: (ms, fn) => ticks.push({ ms, fn }) } });
  assert.equal(ticks[0].ms, 40);
  let redraws = 0;
  now = 300;
  ticks[0].fn({ notify: () => redraws++, timer: { after: (ms, fn) => ticks.push({ ms, fn }) } });
  assert.equal(redraws, 1);
  assert.equal(ticks[1].ms, 20, "pending-only loop wakes at the fallback deadline");
  visible = false;
  ticks[1].fn(cx);
  assert.equal(view.ballState.pending.size, 0);
  assert.equal(view.animLoop, false);
});

test("clicking a dialogue emote never selects its pane, even when Esc restores prior focus", () => {
  const { world, cx, t2, nodes, commands, focusCalls, after } = dialogueWorldFixture();
  world.speech.t2 = { text: "Proceed? (y/n)" };
  world.renderActorEmote(t2, { x: 1, y: 1 }, "dots", false, 0, true);
  nodes.get("hm-t2-emote").on_click({}, cx);
  assert.equal(world.dialogue.target.address, "t2");
  assert.equal(world.dialogue.text, "Proceed? (y/n)");
  assert.equal(world.dialogue.focusAddress, "t1");
  assert.equal(focusCalls(), 1);
  assert.equal(after.length, 0);
  assert.deepEqual(commands, []);
  world.onDialogueKey({ key: "b" }, cx);
  assert.equal(world.dialogue, null);
  assert.equal(commands.length, 1);
  assert.equal(commands[0][0], "agent.focus");
  assert.equal(commands[0][1].terminal, "t1", "Esc restores the previous terminal, not the emote target");
});

test("sprite dialogue snapshots a blocked prompt before focus, then defers focus only on arrival", () => {
  const { world, cx, t1, t2, select, commands, overlays, focusCalls, after } = dialogueWorldFixture();
  world.speech.t2 = { text: "Proceed? (y/n)" };
  world.onActorClick(t2, cx, false);
  assert.equal(commands[0][1].terminal, "t2");
  assert.equal(world.dialogue, null);
  world.speech.t2.text = "Terminal prompt changed after acknowledgement";
  world.syncDialogue(t1, true, Date.now(), cx);
  const acknowledged = { ...t2, status: "idle", rawStatus: "blocked" };
  select(acknowledged);
  world.syncDialogue(acknowledged, false, Date.now(), cx);
  assert.equal(world.dialogue, null);
  assert.equal(after.length, 0);
  world.syncDialogue(acknowledged, true, Date.now(), cx);
  assert.equal(world.dialogue.text, "Proceed? (y/n)");
  assert.equal(world.dialogue.target.rawStatus, "blocked");
  assert.equal(focusCalls(), 0, "never call FocusHandle.focus() during arrival render");
  assert.deepEqual(after.map(({ ms }) => ms), [20]);
  after[0].fn(cx);
  assert.equal(focusCalls(), 1);
  world.dialogueReplyBounds = world.replyAnchor = { x: 100, y: 100, height: 10 };
  world.onDialogueKey({ key: "enter" }, cx);
  assert.equal(overlays[0].props.rawStatus, "blocked");
  assert.equal(overlays[0].props.lastSaid, "Proceed? (y/n)");
  assert.equal("at" in overlays[0], false, "keyboard reply has no stale mouse anchor");
  world.syncDialogue(acknowledged, true, Date.now(), cx);
  assert.equal(world.dialogue, null, "closing a conversation does not reopen it while still facing");
  world.onActorClick(acknowledged, cx, true);
  assert.equal(focusCalls(), 2);
  assert.equal(commands.length, 1, "clicking a faced sprite is an immediate talk, not a second selection");
});

test("passive facing and programmatic dialogue never grab keyboard; Split needs an explicit opt-in", () => {
  const { world, cx, t1, focusCalls, stops, after, setSplit, commands } = dialogueWorldFixture();
  world.speech.t1 = { text: "I found a file." };
  world.syncDialogue(t1, true, 10, cx);
  assert.equal(world.dialogue.text, "I found a file.");
  assert.equal(focusCalls(), 0);
  assert.equal(after.length, 0);
  world.onDialogueKey({ key: "escape" }, cx);
  assert.equal(stops(), 0);
  assert.ok(world.dialogue);
  setSplit(true);
  world.syncDialogue(t1, true, 11, cx);
  assert.equal(world.dialogue, null);
  assert.equal(world.showDialogue({ text: "Hello!" }, cx), null);
  world.enqueueDialogue({ text: "Hello!" }, cx);
  world.enqueueDialogue({ text: "What? A Pokémon is evolving!", allowInSplit: true, expiresAt: 18 }, cx);
  world.syncDialogue(t1, true, 12, cx);
  assert.equal(world.dialogue.text, "What? A Pokémon is evolving!");
  assert.equal(world.dialogue.restoreFocusOnClose, false);
  assert.equal(world.dialogueQueue.length, 0);
  world.syncDialogue(t1, true, 18, cx);
  assert.equal(world.dialogue, null);
  assert.deepEqual(commands, []);
  assert.equal(focusCalls(), 0);
});

test("dialogue mouse choices use current bounds, while keyboard navigation only consumes handled input", () => {
  const { world, cx, t2, nodes, commands, overlays, stops } = dialogueWorldFixture();
  world.openTalk(t2, { cx, focus: true });
  world.renderDialogue(false, world.dialogue);
  nodes.get("hm-dialogue-choice-reply").on_mouse_down({ bounds: { x: 215, y: 117, height: 15 } }, cx);
  nodes.get("hm-dialogue-choice-reply").on_click({}, cx);
  assert.equal(overlays[0].at.x, 215);
  assert.equal(overlays[0].at.y, 138);
  assert.deepEqual(commands, []);
  world.openTalk(t2, { cx, focus: true });
  const before = stops();
  world.onDialogueKey({ key: "a", is_held: true }, cx);
  world.onDialogueKey({ key: "a", modifiers: { platform: true } }, cx);
  world.onDialogueKey({ key: "z" }, cx);
  assert.equal(stops(), before);
  world.onDialogueKey({ key: "up" }, cx);
  assert.equal(world.dialogue.cursor, 1);
  world.renderDialogue(false, world.dialogue);
  nodes.get("hm-dialogue-choice-reply").on_hover(true, cx);
  assert.equal(world.dialogue.cursor, 0);
  world.onDialogueKey({ key: "down" }, cx);
  world.onDialogueKey({ key: "a" }, cx);
  assert.equal(world.dialogue, null);
  assert.deepEqual(commands.map(([name]) => name), ["mode", "agent.focus"]);
  assert.equal(commands[1][1].terminal, "t2");
});

test("dialogue text advances before choices and re-clicking the speaker keeps the current page", () => {
  const { world, cx, t2, nodes, stops, overlays } = dialogueWorldFixture();
  world.speech.t2 = { text: "First line.\nSecond line.\nLast line." };
  const first = world.openTalk(t2, { cx, focus: true });
  world.renderDialogue(false, first);
  assert.ok(nodes.has("hm-dialogue-next"));
  assert.equal(nodes.has("hm-dialogue-choices"), false);
  const before = stops();
  world.onDialogueKey({ key: "down" }, cx);
  assert.equal(stops(), before, "cursor cannot move before choices are shown");
  world.onDialogueKey({ key: "space" }, cx);
  assert.equal(world.dialogue.page, 1);
  assert.deepEqual(overlays, []);
  world.onActorClick(t2, cx, true);
  assert.equal(world.dialogue.id, first.id);
  assert.equal(world.dialogue.page, 1);
  world.renderDialogue(false, world.dialogue);
  assert.ok(nodes.has("hm-dialogue-choices"));
});

test("a deferred dialogue handoff cannot steal focus after another terminal is selected", () => {
  const { world, cx, t1, t2, select, after, focusCalls } = dialogueWorldFixture();
  world.onActorClick(t2, cx, false);
  select(t2);
  world.syncDialogue(t2, true, Date.now(), cx);
  assert.equal(after.length, 1);
  select(t1);
  after[0].fn(cx);
  assert.equal(focusCalls(), 0);
  world.syncDialogue(t1, true, Date.now(), cx);
  assert.equal(world.dialogue, null);
});

test("a shell dialogue holds the KO owner's result through travel until it closes", () => {
  const { world, cx, select, commands } = dialogueWorldFixture();
  const shell = { address: "t2", pane: "p2", kind: "shell", status: "idle", ko: { species: "treecko" } };
  world.shellState.t2 = { sentAt: 1, finished: true, exitCode: 0, output: "OK" };
  world.shellOutcome.t2 = { kind: "success", at: 3, fromSentAt: 1, autoClearAt: 4 };
  world.onActorClick(shell, cx, false);
  assert.equal(commands[0][0], "pane.focus");
  select(shell);
  world.syncShellStatus([{ ...shell, focused: true }], true, Date.now());
  assert.equal(world.shellOutcome.t2.at, 3, "the arrival does not clear an expired result held by the intent");
  world.syncDialogue(shell, true, Date.now(), cx);
  assert.equal(world.dialogue.text, "✓ exit 0\nOK");
  world.syncShellStatus([{ ...shell, focused: true }], true, Date.now());
  assert.equal(world.shellOutcome.t2.at, 3);
  world.closeDialogue(cx);
  assert.equal(world.shellOutcome.t2, undefined);
  assert.equal(world.shellState.t2.dismissed, true);
});

test("demo actors offer local dialogue on click but initial demo and check World never start work", () => {
  const demo = dialogueWorldFixture({ demo: true });
  demo.setSplit(true);
  demo.world.render(demo.cx);
  assert.equal(demo.world.dialogue, null);
  demo.nodes.get("hm-demo4-t").on_click({}, demo.cx);
  assert.equal(demo.world.demoSelectedAddr, "demo4");
  demo.world.render(demo.cx);
  assert.equal(demo.world.player.targetAddr, "demo4");
  assert.match(demo.world.dialogue.text, /cargo test --workspace\nRunning command…/);
  assert.equal(demo.world.dialogueFocus, null);
  assert.equal(demo.every.length + demo.after.length + demo.commands.length, 0);

  const check = dialogueWorldFixture({ check: true });
  check.world.render(check.cx);
  assert.ok(check.nodes.has("hm-check-world-cast"));
  assert.equal(check.nodes.has("hm-dialogue"), false);
  assert.equal(check.world.showDialogue({ text: "Do not show" }, check.cx), null);
  check.world.enqueueDialogue({ text: "Do not queue" }, check.cx);
  assert.equal(check.world.dialogueQueue.length + check.every.length + check.after.length + check.commands.length, 0);
});

const shell = (address, space = "s", extra = {}) => ({ address, space, pane: `pane:${address}`, kind: "shell", status: "idle", program: "zsh", ...extra });
const machine = (name, layout = "ready") => ({ name, layout });
const greetedKey = "herdrmon.greeted";

function greetingStorage() {
  const entries = new Map(), writes = [];
  return {
    writes,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); writes.push(key); },
    state: () => JSON.parse(entries.get(greetedKey) ?? "null"),
  };
}

test("greeting history validates addresses, caps only known stale entries and preserves greeted tombstones", () => {
  const { machineOfAddress, normalizeGreeted, rememberGreeted, diffGreetingNewcomers, GREET_MAX_KNOWN } = Dialogue;
  assert.equal(machineOfAddress("t1"), "");
  assert.equal(machineOfAddress("dev/t1"), "dev");
  assert.deepEqual(normalizeGreeted({ v: 0, known: ["unsupported"] }), { v: 1, known: [], greeted: [] });
  assert.deepEqual(normalizeGreeted({ v: 1, known: [null, 4, "", "one", "one"], greeted: "bad" }),
    { v: 1, known: ["one"], greeted: [] });
  const live = new Set(Array.from({ length: 520 }, (_, i) => `live${i}`));
  const stale = Array.from({ length: 514 }, (_, i) => `old${i}`);
  const known = ["offline/t1", ...stale, ...live];
  const ready = new Set([""]);
  const state = rememberGreeted({ v: 1, known, greeted: ["old0"] }, { ready, live, known: ["dev/latest"] });
  assert.equal(state.known.length, GREET_MAX_KNOWN + live.size + 2);
  assert.deepEqual(state.known.slice(0, 3), ["offline/t1", "old2", "old3"]);
  assert.deepEqual(state.greeted, ["old0"]);
  assert.equal(rememberGreeted(state, { ready, live }), state);
  assert.deepEqual(diffGreetingNewcomers([
    shell("old0"), shell("old1"), shell("live519"), shell("offline/t2"), shell("t2", "s", { kind: "agent" }),
  ], state, ready).map((p) => p.address), ["old1"]);
  const next = rememberGreeted(state, { ready, live: new Set([...live, "t9"]), greeted: ["t9"] });
  assert.equal(next.known.at(-1), "t9");
  assert.deepEqual(next.greeted, ["old0", "t9"]);
});

test("greeting policy picks a focused or last active-space shell and gates on arrival context", () => {
  const { pickGreeting, greetingDisposition, greetingFocusLost, greetingTargetStale, makeGreetingSpec, promptSignature } = Dialogue;
  const first = shell("first", "s", { focused: true }), last = shell("last");
  assert.equal(pickGreeting([first, last, shell("elsewhere", "else", { focused: true })], "s"), first);
  assert.equal(pickGreeting([{ ...first, focused: false }, last], "s"), last);
  assert.equal(pickGreeting([last], undefined), null);
  const context = { now: 100, spaceId: "s", mapKey: "town", visible: true, ready: true, actor: last, anim: true, playerMode: "idle" };
  const pending = { at: 0, spaceId: "s", mapKey: "town", greetFrom: "before" };
  assert.equal(greetingDisposition(pending, context), "open");
  for (const wait of [{ playerMode: "fly" }, { playerMode: "run" }, { flyingIn: true }]) {
    assert.equal(greetingDisposition(pending, { ...context, ...wait }), "wait");
    assert.equal(greetingDisposition(pending, { ...context, ...wait, anim: false }), "open");
  }
  for (const drop of [{ visible: false }, { ready: false }, { frame: true }, { spaceId: "else" },
    { mapKey: "gym" }, { hasDialogue: true }, { hasTalkIntent: true }, { actor: null },
    { actor: { ...last, status: "working" } }, { actor: { ...last, kind: "agent" } },
    { focusedAddress: "third" }, { now: Dialogue.GREET_PENDING_MS }]) {
    assert.equal(greetingDisposition(pending, { ...context, ...drop }), "drop");
  }
  const spec = makeGreetingSpec(last, 500, "before", first);
  assert.equal(spec.text, "Hello! What can I do for you?");
  assert.equal(spec.choices, Dialogue.DEFAULT_CHOICES);
  assert.equal(spec.expiresAt, 6500);
  assert.equal(spec.focusAddress, undefined);
  for (const focus of [null, "before", last.address]) assert.equal(greetingFocusLost(spec, focus), false);
  assert.equal(greetingFocusLost(spec, "third"), true);
  assert.equal(greetingTargetStale(last), false);
  assert.equal(greetingTargetStale({ ...last, status: "working" }), true);
  assert.equal(promptSignature("old\r\n  a \r\n\r\nb\t\nc\n \n$ npm  \n"), "  a\nb\nc\n$ npm");
});

test("World baselines each machine at startup, recovery and visibility restoration", () => {
  const storage = greetingStorage(), f = dialogueWorldFixture({ live: true, storage });
  const local = shell("t1"), oldRemote = shell("dev/old"), mounted = shell("dev/mounted"), recovered = shell("dev/recovered");
  f.setMachines(machine(null, "loading"), machine("dev", "loading"));
  f.setPeople(local, oldRemote);
  f.setDetached(shell("detached"));
  f.render();
  assert.equal(f.world.dialogue, null);
  assert.ok(f.world.greet.ready.has(""), "loaded spaces make the local machine ready");
  assert.deepEqual(storage.state().known, ["t1", "dev/old", "detached"]);

  f.setPeople(local, oldRemote, mounted);
  f.setMachines(machine(null), machine("dev"));
  f.render(5000);
  assert.equal(f.world.dialogue, null, "late remote restore is a baseline even after five seconds");
  f.setMachines(machine(null), machine("dev", "unavailable"));
  f.setPeople(local);
  f.render(5010);
  assert.ok(storage.state().known.includes(mounted.address));
  f.setPeople(local, oldRemote, mounted, recovered);
  f.setMachines(machine(null), machine("dev"));
  f.render(5020);
  assert.equal(f.world.dialogue, null, "remotes recover silently");

  f.setVisible(false);
  f.every.find((timer) => timer.ms === 1000).fn(f.cx);
  assert.equal(f.world.greet.stale, true);
  f.setPeople(local, oldRemote, mounted, recovered, shell("whileMinimized"));
  f.setVisible(true);
  f.render(7000);
  assert.equal(f.world.dialogue, null);
  f.setWorldShown(false);
  f.every.find((timer) => timer.ms === 1000).fn(f.cx);
  f.setPeople(local, shell("whileMaximized"));
  f.setWorldShown(true);
  f.render(8000);
  assert.equal(f.world.dialogue, null);

  f.setPeople(local, shell("whileMaximized"), shell("dev/new"), shell("detached"));
  f.render(8001);
  assert.equal(f.world.dialogue.target.address, "dev/new", "an already-known detached pane is not an arrival");
  assert.deepEqual(storage.state().greeted, ["dev/new"]);
});

test("World greets the first shell in an empty ready space without waiting for focus or a wall-clock grace period", () => {
  const f = dialogueWorldFixture({ live: true });
  f.setSpaces();
  f.setActive(null);
  f.setMachines(machine(null, "loading"), machine("dev", "loading"));
  f.render();
  assert.equal(f.world.greet.ready.has(""), false);
  f.setMachines(machine(null), machine("dev", "unavailable"));
  f.render(1);
  assert.equal(f.world.greet.ready.has(""), true);
  f.setPeople(shell("first"));
  f.render(2);
  assert.equal(f.world.dialogue.target.address, "first");
  assert.equal(f.world.dialogue.expiresAt, 2 + Dialogue.GREET_MS);
  assert.equal(f.focusCalls(), 0);
  assert.deepEqual(f.commands, []);
});

test("World coalesces large bursts, observes inactive spaces, and merges reload history synchronously", () => {
  const storage = greetingStorage(), f = dialogueWorldFixture({ live: true, storage });
  const prior = shell("t1"), away = shell("elsewhere", "else");
  const burst = Array.from({ length: 24 }, (_, i) => shell(`new${i}`));
  f.setSpaces({ id: "s", active: true }, { id: "else" });
  f.setPeople(prior);
  f.render();
  f.setPeople(prior, ...burst, away);
  f.setActive("new4");
  f.render(1);
  assert.equal(f.world.dialogue.target.address, "new4");
  assert.deepEqual(storage.state(), { v: 1, known: ["t1", ...burst.map((p) => p.address), away.address], greeted: ["new4"] });
  f.setActive(away.address, "else");
  f.render(2);
  assert.equal(f.world.dialogue, null);

  const reloaded = dialogueWorldFixture({ live: true, storage });
  reloaded.setPeople(prior, away);
  reloaded.render(3);
  storage.setItem(greetedKey, JSON.stringify({
    v: 1, known: [...storage.state().known, "external"], greeted: ["new4", "external"],
  }));
  reloaded.setPeople(prior, away, ...burst, shell("external"));
  reloaded.render(4);
  assert.equal(reloaded.world.dialogue, null);
  reloaded.setPeople(prior, away, ...burst, shell("fresh"));
  reloaded.render(5);
  assert.equal(reloaded.world.dialogue.target.address, "fresh");
  assert.deepEqual(storage.state().greeted, ["new4", "external", "fresh"]);
  const before = storage.writes.length;
  reloaded.render(6);
  assert.equal(storage.writes.length, before, "unchanged renders don't rewrite storage");
});

test("World uses in-memory greeting history between instances without sessionStorage", () => {
  const f = dialogueWorldFixture({ live: true });
  f.render();
  f.setPeople(shell("once"));
  f.render(1);
  assert.equal(f.world.dialogue.target.address, "once");
  f.world.close();
  const loaded = f.makeWorld();
  f.setPeople();
  f.render(2, loaded);
  f.setPeople(shell("once"));
  f.render(3, loaded);
  assert.equal(loaded.dialogue, null);
});

test("greeting waits for Fly-In and trainer arrival; reduced motion uses the same passive box immediately", () => {
  const f = dialogueWorldFixture({ live: true });
  const first = shell("t1"), next = shell("t2");
  f.setPeople(first);
  f.setAnim(true);
  f.render();
  f.setPeople(first, next);
  f.render(100);
  assert.equal(f.world.dialogue, null);
  assert.ok(f.world.townsfolkFlies.find((fly) => fly.address === next.address && fly.kind === "in"));
  Object.assign(f.world.player, { mode: "fly", startedAt: 1300 });
  f.render(1800);
  assert.equal(f.world.townsfolkFlies.length, 0);
  assert.equal(f.world.dialogue, null, "the landed townsperson still waits for the moving player");
  f.render(3000);
  assert.equal(f.world.dialogue.target.address, "t2");
  assert.equal(f.world.dialogue.expiresAt, 3000 + Dialogue.GREET_MS);
  f.render(9000);
  assert.equal(f.world.dialogue, null);

  const reduced = dialogueWorldFixture({ live: true });
  reduced.setSplit(false);
  reduced.render();
  reduced.setPeople(next);
  reduced.setActive(next.address);
  reduced.render(5);
  assert.equal(reduced.world.dialogue.text, Dialogue.GREETING_TEXT, "the focused shell greeting outranks its automatic readiness dialogue");
  assert.match(reduced.world.facingVisit, /:t2$/);
  assert.equal(reduced.world.townsfolkFlies.length, 0);
  assert.equal(reduced.focusCalls(), 0);
  reduced.render(6005);
  assert.equal(reduced.world.dialogue, null, "the ready dialogue doesn't flash on greeting expiry");
});

test("a pending greeting is dropped on a space, map, frame, visibility or talk change", () => {
  for (const [label, change] of [
    ["space", (f) => f.setActive(null, "else")],
    ["map", (f) => f.setMap("other")],
    ["scene", (f) => f.setScene("gym")],
    ["visibility", (f) => f.setWorldShown(false)],
    ["intent", (f) => { f.world.talkIntent = { address: "t1", at: 0 }; }],
    ["active dialogue", (f) => f.world.showDialogue({ text: "Even now", allowInSplit: true }, f.cx, { now: 10 })],
  ]) {
    const f = dialogueWorldFixture({ live: true });
    const first = shell("t1");
    f.setPeople(first);
    f.setAnim(true);
    f.render();
    f.setPeople(first, shell("t2"));
    f.render(10);
    assert.ok(f.world.greet.pending);
    change(f);
    f.render(20);
    assert.equal(f.world.greet.pending, null, label);
    assert.notEqual(f.world.dialogue?.greeting, true, label);
  }
});

test("new arrivals never replace an open actor conversation or an engaged greeting", () => {
  for (const kind of ["actor talk", "engaged greeting"]) {
    const storage = greetingStorage(), f = dialogueWorldFixture({ live: true, storage });
    const first = shell("t1"), next = shell("t2"), third = shell("t3");
    f.setSplit(false);
    f.setPeople(first);
    f.render();
    assert.ok(f.world.dialogue.actorTalk);
    if (kind === "engaged greeting") {
      f.world.closeDialogue(f.cx);
      f.setPeople(first, next);
      f.render(1);
      f.nodes.get("hm-dialogue-box").on_click({}, f.cx);
      assert.equal(f.world.dialogue.engaged, true);
    }
    const id = f.world.dialogue.id;
    f.setPeople(first, next, third);
    f.render(2);
    assert.equal(f.world.dialogue.id, id, kind);
    assert.ok(storage.state().known.includes(third.address));
    f.world.closeDialogue(f.cx);
    f.render(3);
    assert.equal(f.world.dialogue, null, "suppressed newcomers are not queued");
  }
});

test("a welcome draws both facing turns without overwriting a different visit or treating the newcomer as faced", () => {
  const f = dialogueWorldFixture({ live: true });
  const first = shell("t1"), next = shell("t2");
  f.setSplit(false);
  f.setPeople(first);
  f.render();
  assert.equal(f.world.dialogue.text, "zsh is ready.");
  const visit = f.world.facingVisit;
  f.world.closeDialogue(f.cx);
  f.setPeople(first, next);
  f.render(1);
  assert.equal(f.world.dialogue.text, Dialogue.GREETING_TEXT);
  assert.equal(f.world.facingVisit, visit);
  assert.equal(f.world.player.face, "left");
  assert.equal(f.drawnPlayers.at(-1).face, "right");
  assert.equal(f.walkers.get("hm-t2-w"), "left");
  f.nodes.get("hm-t2-t").on_click({}, f.cx);
  assert.equal(f.world.talkIntent.address, "t2", "the greeting turn is visual, not an arrived visit");
  assert.equal(f.commands[0][0], "pane.focus");
  assert.equal(f.commands[0][1].pane, "pane:t2");
});

test("passive greeting dismissal leaves outside clicks intact and guards against stale handlers", () => {
  const f = dialogueWorldFixture({ live: true });
  const first = shell("t1"), next = shell("t2"), third = shell("t3", "s", { kind: "agent" });
  f.setPeople(first, third);
  f.render();
  f.setPeople(first, next, third);
  f.render(1);
  const outside = f.nodes.get("hm-dialogue").on_mouse_down_out;
  const stopped = f.stops();
  outside({}, f.cx);
  assert.equal(f.stops(), stopped);
  assert.equal(f.world.dialogue, null);
  assert.equal(f.after.find(({ ms }) => ms === 250).cancelled, true);
  f.nodes.get("hm-t1-t").on_click({}, f.cx);
  assert.equal(f.commands[0][0], "pane.focus", "the outside sprite still gets its click");

  f.setPeople(first, next, third, shell("t4"));
  f.render(2);
  outside({}, f.cx);
  assert.equal(f.world.dialogue.target.address, "t4", "a callback from a stale greeting cannot close a new one");
  f.setActive("t4");
  f.render(3);
  assert.equal(f.world.dialogue.target.address, "t4", "native focus can arrive after the pane snapshot");
  f.setActive("t3");
  f.render(4);
  assert.equal(f.world.dialogue, null);
  f.setPeople(first, next, third, shell("t4"), shell("t5"));
  f.render(5);
  assert.ok(f.world.dialogue?.greeting);
  f.world.replyToFocused(f.cx);
  assert.equal(f.world.dialogue, null);
  assert.equal(f.overlays.at(-1).props.address, "t3");
});

test("greeting choices reply to or open the newcomer, regardless of which pane has focus", () => {
  for (const choice of ["reply", "open-panes"]) {
    const f = dialogueWorldFixture({ live: true });
    f.setSplit(false);
    f.render();
    f.setPeople(shell("new"));
    f.render(1);
    f.nodes.get(`hm-dialogue-choice-${choice}`).on_click({}, f.cx);
    assert.equal(f.world.dialogue, null);
    assert.equal(f.focusCalls(), 0);
    if (choice === "reply") {
      assert.equal(f.overlays[0].props.address, "new");
      assert.deepEqual(f.commands, []);
    } else {
      assert.deepEqual(f.commands.map(([command, value]) => [command, value?.pane ?? value]), [
        ["mode", "split"], ["pane.focus", "pane:new"],
      ]);
    }
  }
});

test("World watches attached terminal rows first, falls back to hc, and bounds prompt reads", async () => {
  const start = (initialText = "$ ") => {
    const rowCalls = [], hcCalls = [];
    let text = initialText, attached = true, pending;
    const f = dialogueWorldFixture({
      live: true,
      readRows: (address, from, count) => {
        rowCalls.push([address, from, count]);
        if (!attached) return null;
        const row = { cells: Array.from(text, (c) => ({ text: c })), wrapped: false };
        return { total: 145, rows: count ? [row, { cells: [{ text: "" }], wrapped: false }] : [] };
      },
      read: async (args) => { hcCalls.push(Array.from(args)); return pending ?? { code: 0, stdout: JSON.stringify({ text }) }; },
    });
    f.render();
    f.setPeople(shell("t2"));
    f.render(1);
    return {
      ...f, rowCalls, hcCalls,
      setText: (value) => { text = value; }, setAttached: (value) => { attached = value; },
      deferRead: (value) => { pending = value; },
      sample: async () => { const task = f.after.at(-1); if (!task.cancelled) await task.fn(f.cx); },
    };
  };
  const visible = start();
  assert.deepEqual(visible.rowCalls, [["t2", 0, 0], ["t2", 17, 128]], "baseline captured at discovery");
  assert.equal(visible.after.at(-1).ms, 250);
  visible.setText("$ pwd");
  await visible.sample();
  assert.equal(visible.world.dialogue, null, "typing before the first timer counts");
  assert.deepEqual(visible.hcCalls, []);
  assert.equal(visible.focusCalls(), 0);

  const startup = start("");
  startup.setText("$ ");
  await startup.sample();
  assert.ok(startup.world.dialogue?.greeting, "the initial shell prompt is not a keystroke");

  const hidden = start();
  hidden.setAttached(false);
  hidden.setText("differently serialized prompt");
  await hidden.sample();
  assert.ok(hidden.world.dialogue?.greeting, "switching readers is not a keystroke");
  assert.equal(hidden.after.at(-1).ms, 450);
  hidden.setText("$ pwd");
  await hidden.sample();
  assert.deepEqual(hidden.hcCalls, Array.from({ length: 2 }, () => ["read", "t2", "--lines", "12", "--json"]));
  assert.equal(hidden.world.dialogue, null);

  const unchanged = start();
  for (let i = 0; i < Dialogue.GREET_WATCH_MAX; i++) await unchanged.sample();
  assert.equal(unchanged.rowCalls.length, 2 * (1 + Dialogue.GREET_WATCH_MAX));
  assert.equal(unchanged.after.length, Dialogue.GREET_WATCH_MAX);
  assert.equal(unchanged.world.greet.watch, null);
  assert.ok(unchanged.world.dialogue?.greeting);

  const race = start();
  race.setAttached(false);
  await race.sample();
  let settle;
  race.deferRead(new Promise((resolve) => { settle = resolve; }));
  const inFlight = race.sample();
  race.nodes.get("hm-dialogue-box").on_click({}, race.cx);
  settle({ code: 0, stdout: JSON.stringify({ text: "$ late" }) });
  await inFlight;
  assert.ok(race.world.dialogue?.engaged, "a read begun before the text click cannot close the engaged box");
  assert.equal(race.after.length, 2);
});

test("greetings observe scoped input generations, including before arrival and with echo off", async () => {
  const start = (anim = false) => {
    const calls = [], counts = new Map();
    const f = dialogueWorldFixture({ live: true,
      inputGeneration(address) { calls.push(address); return counts.get(address) ?? 0; },
      readRows() { calls.push("rows"); }, read() { calls.push("subprocess"); },
    });
    f.setAnim(anim);
    f.setPeople(shell("before"));
    f.render();
    return { ...f, calls, counts, arrive() { f.setPeople(shell("before"), shell("new")); f.render(1); } };
  };
  const f = start();
  f.setActive("new");
  f.arrive();
  assert.equal(f.world.dialogue?.text, Dialogue.GREETING_TEXT);
  f.counts.set("before", 3);
  await f.after.at(-1).fn(f.cx);
  assert.ok(f.world.dialogue?.greeting, "another terminal does not dismiss the greeting");
  f.counts.set("new", 1);
  await f.after.at(-1).fn(f.cx);
  assert.equal(f.world.dialogue, null, "no terminal redraw or echoed character is required");
  assert.equal(f.world.greet.watch, null);
  assert.equal(f.focusCalls(), 0);
  assert.ok(f.calls.every((call) => call === "new"), "no output or private input was read");

  const kept = start();
  kept.setActive("before");
  kept.counts.set("before", 5);
  kept.arrive();
  assert.ok(kept.world.dialogue?.greeting, "the previous shell's history is not new typing");
  kept.counts.set("before", 6);
  await kept.after.at(-1).fn(kept.cx);
  assert.equal(kept.world.dialogue, null, "continuing to type in the pane that kept focus dismisses the welcome");
  assert.equal(kept.focusCalls(), 0);

  const early = start();
  early.counts.set("new", 1);
  early.arrive();
  assert.equal(early.world.dialogue, null, "typing before the first newcomer render suppresses the greeting");
  assert.equal(early.after.length, 0);
  const fly = start(true);
  fly.arrive();
  assert.ok(fly.world.greet.pending);
  fly.counts.set("new", 1);
  fly.render(5000);
  assert.equal(fly.world.greet.pending, null);
  assert.equal(fly.world.dialogue, null, "typing while the NPC flies in must not leave a late welcome");
  assert.equal(fly.focusCalls(), 0);
});

test("working, agent conversion, or disappearance immediately closes a greeting", () => {
  for (const replacement of [{ status: "working" }, { kind: "agent" }, null]) {
    const f = dialogueWorldFixture({ live: true });
    const first = shell("t1");
    f.setPeople(first);
    f.render();
    f.setPeople(first, shell("t2"));
    f.render(1);
    assert.ok(f.world.dialogue?.greeting);
    f.setPeople(first, ...(replacement ? [shell("t2", "s", replacement)] : []));
    f.render(2);
    assert.equal(f.world.dialogue, null);
  }
});

test("160px Split fits greeting text and both choices; engaging keeps the box and Esc restores the prior pane", () => {
  const f = dialogueWorldFixture({ live: true });
  const first = shell("t1");
  f.world.size = { width: 460, height: 160 };
  f.setPeople(first);
  f.render();
  f.setPeople(first, shell("t2"));
  f.render(1);
  const root = f.nodes.get("hm-dialogue"), textBox = f.nodes.get("hm-dialogue-box"), menu = f.nodes.get("hm-dialogue-choices");
  assert.ok("flex_row" in root.styles);
  assert.ok("items_end" in root.styles);
  assert.equal(root.kids[0].data, textBox);
  assert.equal(root.kids[1].data, menu);
  assert.equal(f.world.dialogue.pages.length, 1, "both choices fit on the first two-line page");
  const textMin = textBox.kids[0].data.styles.min_h[0];
  const menuLines = menu.kids[0].data.kids.length;
  const layout = f.world.dialogueLayout(f.world.dialogue.choices);
  assert.ok(Math.max(textMin, menuLines * Math.ceil(layout.size * 1.4))
    + 2 * layout.padding + root.styles.bottom[0] <= 160);
  assert.ok(f.nodes.has("hm-dialogue-choice-reply") && f.nodes.has("hm-dialogue-choice-open-panes"));
  const before = f.focusCalls();
  textBox.on_click({}, f.cx);
  assert.equal(f.focusCalls(), before + 1);
  assert.equal(f.world.dialogue.engaged, true);
  assert.equal(f.world.dialogue.expiresAt, null);
  assert.equal(f.world.greet.watch, null);
  root.on_mouse_down_out({}, f.cx);
  f.render(7000);
  assert.equal(f.nodes.get("hm-dialogue").on_mouse_down_out, undefined);
  f.world.onDialogueKey({ key: "escape" }, f.cx);
  assert.equal(f.world.dialogue, null);
  assert.deepEqual(f.commands.map(([command, { pane }]) => [command, pane]), [["pane.focus", "pane:t1"]]);
});

test("demoGreet uses a local static fixture; default demo and check never read terminal rows or greeting storage", () => {
  let reads = 0;
  const count = () => { reads++; return null; };
  const options = { storage: { getItem: count, setItem: count }, readRows: count, read: count, inputGeneration: count };
  const demo = dialogueWorldFixture({ ...options, demo: true });
  const check = dialogueWorldFixture({ ...options, demo: true, demoGreet: true, check: true });
  const optIn = dialogueWorldFixture({ ...options, demo: true, demoGreet: true });
  const optInScene = dialogueWorldFixture({ ...options, demo: true, demoGreet: true });
  optInScene.setScene("gym");
  for (const f of [demo, check, optIn, optInScene]) {
    f.render();
    assert.equal(f.every.length + f.after.length + f.commands.length, 0);
  }
  assert.equal(reads, 0);
  assert.equal(demo.world.dialogue, null);
  assert.equal(check.nodes.has("hm-dialogue"), false);
  assert.equal(optIn.world.dialogue.text, Dialogue.GREETING_TEXT);
  assert.equal(optIn.world.dialogue.choices, Dialogue.DEFAULT_CHOICES);
  assert.equal(optIn.world.dialogue.expiresAt, null);
  assert.ok(optIn.nodes.has("hm-dialogue-choices"));
  assert.equal(optInScene.world.dialogue.text, Dialogue.GREETING_TEXT);
});

test("reply honors the raw blocked status even when the displayed status is idle", async () => {
  const commands = [];
  const Reply = roleWithStubs("reply", {
    checking: () => false, props: () => ({ address: "t1", kind: "agent", status: "idle", rawStatus: "blocked" }),
    hc: async (args) => { commands.push(args); return { code: 0 }; }, closeOverlay() {},
  });
  const reply = new Reply();
  reply.text = "yes";
  await reply.send({ notify() {} });
  assert.deepEqual(Array.from(commands[0]), ["send", "--force", "--json", "t1", "yes"]);
});

test("dialogue is host-free; World tracks its keyboard handle only on the active bottom box", () => {
  const world = runtimeSource("world.js");
  assert.doesNotMatch(runtimeSource("dialogue.js"), /(?:^|\n)\s*import\b|\b(?:herdr|setTimeout|setShared|Date\.now|Math\.random)\s*\(/);
  assert.doesNotMatch(world, /renderSpeechBubbles|dismissedBubbles|runbar|setTimeout\s*\(/);
  assert.equal(world.match(/\.track_focus\(this\.dialogueFocus\)/g)?.length, 1);
  assert.match(world, /id\("hm-dialogue"\)[^\n]*\n[^\n]*track_focus\(this\.dialogueFocus\)\.on_key_down/);
  assert.match(world, /this\.hasDotsEmote \|\| this\.hasWorkingShell \|\| this\.sceneMotionActive/);
});

test("Bar levels every space's agents once per finished task in Max panes, writing the evolution first", () => {
  const store = new Map([[Evo.LEVELS_KEY, { t1: 15 }]]), writes = [];
  let now = 1000, checking = false, anim = true;
  const agent = (address, space, extra) => ({ kind: "agent", address, space, status: "working", spaceKey: space,
    partnerKey: "claude", line: ["treecko", 16, "grovyle"], ...extra });
  let people = [agent("t1", "s1"), agent("t2", "s2"), agent("t3", "s1", { status: "idle" })];
  const Bar = roleWithStubs("bar", {
    ...Evo, ...PcModel, Date: { now: () => now }, checking: () => checking, animPref: () => anim,
    focused: () => ({ space: "s1" }), spaces: () => [{ id: "s1", active: true }], terminals: () => [], machines: () => [],
    blockShown: (id) => id !== "world", window: () => ({ visible: true }),
    shared: (key) => store.get(key), setShared: (key, value) => { store.set(key, value); writes.push(key); },
    cast: () => people, weather: () => ({ working: 0, blocked: 0, kind: "clear" }),
    gitStore: { subscribe() {} }, subagentsStore: { subscribe() {}, talk: () => [] }, syncAgentPolicy() {}, emu: {},
    createRng: () => createRng({ now: () => now }), crypto: { getRandomValues: (buffer) => buffer.fill(0) },
    ROLLS_KEY, RNG_REPORT_KEY, formatRngReport, trainerId, spaceKeyOf, agentRollKey, collectRollCandidates, legacyEntries,
    mergeRolls, pruneRolls, readRolls, reconcileWild, ballFromDraw16: Balls.ballFromDraw16,
  });
  const every = [], cx = { timer: { after() {}, every: (ms, fn) => every.push({ ms, fn }) }, spawn() {} };
  const bar = new Bar();
  bar.init({}, {}, cx);
  bar.syncPanels = () => {};
  const tick = () => { writes.length = 0; every.find(({ ms }) => ms === 250).fn(); return writes.filter((key) => key !== ROLLS_KEY); };
  assert.deepEqual(tick(), [], "agents already working or idle at startup earn nothing");
  people = people.map((p) => ({ ...p, status: p.address === "t1" ? "done" : "idle" }));
  assert.deepEqual(tick(), [Evo.EVOLVING_KEY, Evo.LEVELS_KEY]);
  assert.deepEqual({ ...store.get(Evo.LEVELS_KEY) }, { t1: 16, t2: 6 });
  assert.equal(store.get(Evo.EVOLVING_KEY).entries.t1.to, "grovyle");
  assert.deepEqual(tick(), [], "a finished task counts once");
  now += Evo.EVO_LEAD_MS + Evo.EVO_TOTAL_MS;
  assert.deepEqual(tick(), [Evo.EVOLVING_KEY]);
  assert.equal(store.get(Evo.EVOLVING_KEY), null, "expired evolutions are pruned without World");
  // A blocked turn only levels once it resumes and finishes; `rawStatus` wins over an acknowledged alert.
  for (const status of ["working", "blocked", "working"]) {
    people = [agent("t2", "s2", { status: "idle", rawStatus: status })];
    assert.deepEqual(tick(), []);
  }
  people = [agent("t2", "s2", { status: "done" })];
  assert.deepEqual(tick(), [Evo.LEVELS_KEY]);
  assert.equal(store.get(Evo.LEVELS_KEY).t2, 7);

  for (const [demo, check] of [[true, false], [false, true]]) {
    checking = check;
    const isolated = new Bar();
    isolated.init({ demo }, {}, cx);
    writes.length = 0;
    isolated.observeLevels([agent("t2", "s2")]);
    isolated.observeLevels([agent("t2", "s2", { status: "done" })]);
    assert.deepEqual(writes, []);
  }
});

test("Bar batches roll writes even in Max panes; late level writes do not migrate", () => {
  const store = new Map([["herdrmon.levels", { old: 15 }], ["herdrmon.shinyOdds", null]]);
  const writes = [], toasts = [];
  let now = 0, checking = false, windowShown = false, cryptoCalls = 0, timerCalls = 0;
  const known = [{ id: "s1", active: true }];
  const person = { kind: "agent", address: "t1", status: "working", spaceKey: null };
  const people = [person];
  const Bar = roleWithStubs("bar", {
    Date: { now: () => now },
    checking: () => checking,
    focused: () => ({ space: "s1" }),
    spaces: () => known, terminals: () => [], machines: () => [{ layout: "ready", name: null }],
    blockShown: () => windowShown, window: () => ({ visible: true }),
    notify: (value) => toasts.push(value),
    shared: (key) => store.get(key), setShared: (key, value) => { store.set(key, JSON.parse(JSON.stringify(value))); writes.push(key); },
    cast: () => people, weather: () => ({ working: 0, blocked: 0, kind: "clear" }),
    gitStore: { subscribe() {} }, subagentsStore: { subscribe() {}, talk: () => [] }, syncAgentPolicy() {}, emu: {},
    createRng: () => createRng({ now: () => now }),
    crypto: { getRandomValues: (buffer) => { cryptoCalls++; return buffer.fill(0); } },
    ROLLS_KEY, RNG_REPORT_KEY, formatRngReport, trainerId, spaceKeyOf, agentRollKey, collectRollCandidates, legacyEntries,
    mergeRolls, pruneRolls, readRolls, reconcileWild, ballFromDraw16: Balls.ballFromDraw16,
  });
  const cx = { timer: { after: () => timerCalls++, every: () => timerCalls++ }, spawn() {} };
  const bar = new Bar();
  bar.init({}, {}, cx);
  assert.ok(timerCalls > 0);
  bar.reconcileRolls();
  assert.deepEqual(writes, [ROLLS_KEY]);
  assert.deepEqual(store.get(ROLLS_KEY), { ...readRolls(), migrated: true });
  assert.equal(cryptoCalls, 0, "an unresolved space cannot spend a draw or initialize the salt");
  store.set("herdrmon.levels", { late: 6 });
  store.set("herdrmon.shinyOdds", 0);
  person.spaceKey = "s1";
  bar.reconcileRolls();
  const rolled = store.get(ROLLS_KEY);
  assert.equal(rolled.salt, 0);
  assert.deepEqual(rolled.entries, { "a:t1": { pid: 0xE97E0000, frame: 0, ball: "poke", space: "s1", at: 0 } });
  assert.deepEqual(rolled.wild.by["a:t1"], { pid: 0x8E4231B0, frame: 3, draw16: 0xE2CC, spaceKey: "s1" });
  bar.reconcileRolls();
  assert.equal(writes.length, 2, "steady-state reconciliation does not flush");
  people.push(
    { kind: "agent", address: "t2", status: "working", spaceKey: "s1" },
    { kind: "agent", address: "t3", status: "idle", spaceKey: "s2" },
  );
  bar.reconcileRolls();
  const second = store.get(ROLLS_KEY);
  assert.deepEqual(second.entries, {
    ...rolled.entries,
    "a:t2": { pid: 0x67DBAFC5, frame: 6, ball: "luxury", space: "s1", at: 0 },
    "a:t3": { pid: 0xFC5EEF2C, frame: 9, ball: "ultra", space: "s2", at: 0 },
  });
  assert.deepEqual(second.wild.by, {
    ...rolled.wild.by,
    "a:t2": { pid: 0x993DEBD6, frame: 12, draw16: 0x7ABC, spaceKey: "s1" },
  });
  for (const actor of people) actor.status = "idle";
  now = 60000;
  bar.reconcileRolls();
  assert.equal(writes.length, 3, "an idle herd does not flush a new encounter minute");
  assert.equal(cryptoCalls, 1, "salt zero is retained");
  bar.command("rng", cx);
  const report = store.get(RNG_REPORT_KEY);
  assert.deepEqual(Object.keys(report).sort(), ["announce", "at", "frame", "seed", "tid"]);
  assert.equal(report.frame, 3615);
  assert.equal(report.seed, advance(0, 3615));
  assert.equal(report.tid, trainerId("s1"));
  assert.equal(toasts[0].body, formatRngReport(report));
  windowShown = true;
  bar.command("rng", cx);
  assert.equal(toasts.length, 1);
  assert.equal(store.get(RNG_REPORT_KEY).announce, true);

  const timersBefore = timerCalls, writesBefore = writes.length;
  for (const [demo, check] of [[true, false], [false, true]]) {
    checking = check;
    const isolated = new Bar();
    isolated.init({ demo }, {}, cx);
    isolated.command("rng", cx);
    isolated.reconcileRolls();
    assert.equal(isolated.rng, undefined);
  }
  assert.equal(timerCalls, timersBefore);
  assert.equal(writes.length, writesBefore);
});

function barSkyFixture({ demo = false, check = false, capture = false } = {}) {
  const store = new Map([[SOOTOPOLIS_DEMO_KEY, { action: "play", token: "pre-reload" }]]);
  const writes = [], draws = [], timers = [], overlays = [], spawns = [];
  const all = [{ id: "s1", active: true }, { id: "s2" }];
  const state = { now: 100, window: true, world: true, sanctuary: false, scene: "town", status: [], saltCalls: 0 };
  const weather = (people) => {
    const working = people.filter((p) => p.status === "working").length;
    const blocked = people.filter((p) => p.status === "blocked").length;
    return { working, blocked, kind: blocked >= 2 ? "rain" : working >= 3 ? "drought" : "clear" };
  };
  const cast = () => [{ address: "t1", kind: "agent", space: "s1", focused: true,
    labels: { "herdrmon.scene": state.scene }, status: "idle" }, ...state.status.map((status, i) => ({
    address: `other-${i}`, kind: "agent", space: "s2", status,
  }))];
  const Bar = roleWithStubs("bar", {
    Date: { now: () => state.now },
    checking: () => check, focused: () => ({ space: "s1", terminal: "t1" }), spaces: () => all,
    cast, weather, resolveWorldView, resolveWorldWeather,
    blockShown: (id) => state[id], window: () => ({ visible: state.window }),
    shared: (key) => store.get(key),
    setShared: (key, value) => { store.set(key, JSON.parse(JSON.stringify(value))); writes.push(key); },
    readRolls, mergeRolls, ROLLS_KEY, spaceKeyOf,
    gitStore: { subscribe() {} }, subagentsStore: { subscribe() {}, talk: () => [] }, syncAgentPolicy() {}, emu: { EMU_KEY: "herdrmon.emu" },
    toggleOverlay: (_role, make) => overlays.push(make()),
    createRng: () => ({
      next16: () => { draws.push("gap"); return 0x8000; },
      method1: () => { draws.push("pid"); return { pid: 0xFFFFFFFF, frame: draws.length }; },
    }),
    crypto: { getRandomValues: (buffer) => { state.saltCalls++; return buffer.fill(0); } },
  });
  const cx = { timer: { after: (ms) => timers.push(ms), every: (ms) => timers.push(ms) },
    spawn: (fn) => spawns.push(fn) };
  const bar = new Bar();
  bar.init({ demo, demoCapture: capture }, { key: "emerald", locations: [{ key: "gym", interior: true }] }, cx);
  return { bar, cx, store, state, writes, draws, timers, spawns, overlays,
    tick: (now = state.now) => { state.now = now; bar.skyTick(cast(), now, all); },
    manual: () => bar.command("rayquaza", cx) };
}

test("Bar gates manual and random flyovers before spending either RNG draw", () => {
  const f = barSkyFixture(), { bar, state, draws, store, writes } = f;
  for (const [label, apply, undo] of [
    ["hidden window", () => { state.window = false; }, () => { state.window = true; }],
    ["Max panes", () => { state.world = false; }, () => { state.world = true; }],
    ["interior", () => { state.scene = "gym"; }, () => { state.scene = "town"; }],
    ["scene with no ordinary weather", () => { state.scene = "legends"; }, () => { state.scene = "town"; }],
    ["active demo token", () => store.set(SOOTOPOLIS_DEMO_KEY, { action: "play", token: "new" }),
      () => store.set(SOOTOPOLIS_DEMO_KEY, { action: "play", token: "pre-reload" })],
    ["active Sootopolis visit", () => store.set("herdrmon.flyDestination", { kind: "sootopolis", spaceId: "s1" }),
      () => store.set("herdrmon.flyDestination", { kind: "sootopolis", spaceId: "s2" })],
    ["emulator", () => store.set("herdrmon.emu", { terminal: "emu" }), () => store.delete("herdrmon.emu")],
  ]) {
    apply();
    f.tick(state.now + 250);
    f.manual();
    assert.deepEqual(draws, [], label);
    assert.deepEqual(writes, [], label);
    assert.equal(bar.sky.lastAt, state.now, label);
    undo();
  }
  f.tick(state.now + 250);
  assert.deepEqual(draws, ["gap"], "ignored demo token and another space's Fly destination do not block");
  assert.equal(bar.sky.remainingMs, Sky.drawGapMs(0x8000));
  bar.sky.remainingMs = 100;
  f.tick(state.now + 250);
  assert.deepEqual(draws, ["gap", "pid"]);
  assert.deepEqual(writes, [ROLLS_KEY, Sky.SKY_FLIGHT_KEY], "salt is ready before observers see the PID");
  assert.equal(store.get(ROLLS_KEY).salt, 0);
  assert.equal(store.get(Sky.SKY_FLIGHT_KEY).spaceKey, "s1");
  assert.equal(bar.sky.remainingMs, null, "wait to draw the next interval until eligible again");
  f.manual();
  f.tick(state.now + Sky.FLIGHT_MS - 1);
  assert.deepEqual(draws, ["gap", "pid"], "active flight blocks both triggers");
  f.tick(state.now + Sky.FLIGHT_START_WINDOW_MS + 1);
  assert.deepEqual(draws, ["gap", "pid", "gap"]);
});

test("Bar publishes a single manual flight for the visible Sanctuary and preserves fresh rolls", () => {
  const f = barSkyFixture(), { bar, state, draws, store, writes } = f;
  state.world = false;
  f.manual();
  assert.equal(store.has(Sky.SKY_FLIGHT_KEY), false, "never queue a flight in Max panes");
  state.sanctuary = true;
  state.status = ["blocked", "blocked"];
  const entries = { "a:t2": { legacy: true, shiny: true } };
  store.set(ROLLS_KEY, { ...readRolls(), migrated: true, entries });
  f.manual();
  assert.deepEqual(writes, [ROLLS_KEY, Sky.SKY_FLIGHT_KEY]);
  assert.deepEqual(store.get(ROLLS_KEY), { ...readRolls(), migrated: true, entries, salt: 0 });
  assert.deepEqual(store.get(Sky.SKY_FLIGHT_KEY), Sky.makeFlight({
    now: state.now, pid: 0xFFFFFFFF, frame: 1, spaceKey: "s1", weatherKind: "rain",
  }));
  assert.deepEqual(draws, ["pid"], "manual before first scheduled tick consumes no gap draw");
  assert.equal(bar.sky.remainingMs, Sky.MIN_GAP_MS);
  state.now += Sky.FLIGHT_MS + Sky.FLIGHT_START_WINDOW_MS;
  state.world = true;
  state.scene = "gym";
  f.manual();
  assert.deepEqual(writes, [ROLLS_KEY, Sky.SKY_FLIGHT_KEY, Sky.SKY_FLIGHT_KEY]);
  assert.equal(state.saltCalls, 1, "initialized zero salt is retained");
});

test("Bar tracks regional work while Off and hidden; only a new opted-in transition flies", () => {
  const f = barSkyFixture(), { bar, state, draws, store, writes } = f;
  state.status = ["working"];
  f.tick();
  state.status = [];
  f.tick(350);
  store.set(Sky.AFTER_WORK_KEY, true);
  f.tick(600);
  assert.deepEqual(writes, [], "enabling after work never revives a transition already observed while Off");
  state.status = ["working"];
  f.tick(850);
  state.status = ["blocked"];
  f.tick(1100);
  state.status = [];
  f.tick(1350);
  assert.deepEqual(writes, [], "a blocked finish is not a delayed trigger");
  state.status = ["working"];
  f.tick(1600);
  state.world = false;
  state.status = [];
  f.tick(1850);
  state.world = true;
  f.tick(2100);
  assert.deepEqual(writes, [], "a finish while hidden is neither queued nor replayed");
  state.status = ["working"];
  f.tick(2350);
  state.status = [];
  bar.sky.remainingMs = 10;
  f.tick(2600);
  assert.deepEqual(draws, ["gap", "pid"], "simultaneous random and after-work triggers publish once");
  assert.deepEqual(writes, [ROLLS_KEY, Sky.SKY_FLIGHT_KEY]);
  state.status = ["working"];
  f.tick(13000);
  state.status = [];
  bar.sky.remainingMs = 20;
  f.tick(13001);
  assert.deepEqual(writes, [ROLLS_KEY, Sky.SKY_FLIGHT_KEY, Sky.SKY_FLIGHT_KEY]);
  assert.equal(bar.sky.remainingMs, Sky.MIN_GAP_MS, "after-work-only flight enforces the minimum next gap");
});

test("Bar demo and checking skip live flyovers and capture permits only fixture overlays", () => {
  for (const flags of [{ demo: true }, { check: true }, { demo: true, capture: true }]) {
    const f = barSkyFixture(flags);
    f.manual();
    f.tick();
    f.bar.command("frame", f.cx);
    f.bar.command("rng", f.cx);
    f.bar.command("options:tools", f.cx);
    assert.deepEqual(f.draws, []);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.timers, []);
    assert.equal(f.spawns.length, flags.capture ? 1 : 0);
    assert.equal(f.overlays.length, flags.capture ? 1 : 0);
    if (flags.capture) assert.equal(f.overlays[0].props.demo, true);
  }
});

test("Options' demo and check cards never read the live frame or space or write settings", () => {
  let checking = false;
  const children = [];
  const unexpected = () => assert.fail("static Trainer Card accessed live data or scheduled work");
  const el = new Proxy({}, { get: (_target, method) => {
    if (method === "child") return (child) => { children.push(child); return el; };
    if (method === "when") return (condition, fn) => condition ? fn(el) : el;
    return () => el;
  } });
  const Options = roleWithStubs("options", {
    checking: () => checking,
    spaces: unexpected, focused: unexpected, shared: unexpected, setShared: unexpected, run: unexpected,
    div: () => el, uiFont: () => "", uiSz: (n) => n, P: {}, OPTION_SECTIONS: [{ id: "tools" }],
    SHINY_ODDS, formatRngPosition, formatTrainerId, spaceKeyOf, trainerId, RNG_REPORT_KEY,
  });
  for (const [demo, check] of [[true, false], [false, true]]) {
    checking = check;
    children.length = 0;
    const options = new Options();
    options.init({ section: "tools", demo }, {}, { focus_handle: () => ({ focus() {} }), spawn: unexpected });
    options.trainerCard();
    options.setPreference("herdrmon.shinyOdds", 0);
    assert.deepEqual(children.filter((x) => typeof x === "string"), ["Trainer Card", "ID No. 00000", "Frame 0 · Seed 0x00000000"]);
  }
});

test("the visible World immediately displays the current announced RNG sample", () => {
  let visible = false, report = { tid: 12, seed: 0x6073, frame: 1, at: 100, announce: true };
  const World = roleWithStubs("world", {
    D: 2,
    checking: () => false, blockShown: () => visible, window: () => ({ visible }),
    shared: () => report, RNG_REPORT_KEY, formatRngReport,
  });
  const world = new World();
  world.msgs = [];
  world.say("A normal message", 100);
  world.showRngReport(100);
  assert.equal(world.messageAt(100).text, "A normal message");
  visible = true;
  world.showRngReport(120);
  assert.equal(world.messageAt(120).text, "ID No. 00012 · Frame 1 · Seed 0x00006073");
  world.showRngReport(130);
  assert.equal(world.msgs.length, 2);
  report = { ...report, at: 140, announce: false };
  world.showRngReport(140);
  assert.equal(world.msgs.length, 2, "opening Options does not create dialogue");
  report = { ...report, announce: true };
  world.showRngReport(5140);
  assert.equal(world.messageAt(5140), undefined, "a stale command is not replayed");
});

test("RNG, roll and flyover maths are host-free, and only Bar can publish their state", () => {
  for (const file of ["rng.js", "rolls.js", "balls.js", "rayquaza.js", "evolution.js", "interactions.js", "walker-frames.js"]) assert.doesNotMatch(runtimeSource(file), /(?:from|import)\s*["'](?:herdr|gpui-[^"']+)["']|setTimeout\s*\(|setShared\s*\(|Date\.now\s*\(|Math\.random\s*\(/);
  for (const file of ["model.js", "world.js", "party.js", "sanctuary.js", "options.js", "subagent.js", "subagents.js"]) {
    assert.doesNotMatch(runtimeSource(file), /setShared\s*\(\s*(?:ROLLS_KEY|SKY_FLIGHT_KEY|["']herdrmon\.(?:rolls|skyFlight)["'])|c === "rayquaza"/);
  }
  for (const file of ["world.js", "sanctuary.js"]) {
    assert.doesNotMatch(runtimeSource(file), /\.method1\(|\.next16\(/);
  }
});

const surfPool = { slots: [
  { species: "marill", rate: 60 }, { species: "wingull", rate: 30 }, { species: "tentacool", rate: 5 },
  { species: "pelipper", rate: 4 }, { species: "goldeen", rate: 1 },
] };
const terrainRect = (x, y, w, h, flag = () => 0) => Array.from({ length: w * h }, (_, i) =>
  [x + i % w, y + Math.floor(i / w), flag(x + i % w, y + Math.floor(i / w))]);
const shoreMap = () => ({ town: [0, 0, 20, 20], walk: terrainRect(4, 11, 8, 6),
  surf: terrainRect(12, 11, 6, 6, (x) => Number(x === 12)), waterWild: surfPool });
const wetAgent = (extra = {}) => ({ address: "surfer", kind: "agent", status: "working", species: "mudkip",
  demoTerrain: "water", subs: [], ...extra });

test("water encounter draws preserve Gen 3 slot boundaries and land uses the exact old modulo", () => {
  const land = ["oddish", "zigzagoon", "poochyena"], map = shoreMap();
  const p = { address: "demo1", rollKey: "a:test", species: "venusaur" };
  for (const [draw16, species] of [[0, "marill"], [59, "marill"], [60, "wingull"], [89, "wingull"], [90, "tentacool"],
    [94, "tentacool"], [95, "pelipper"], [98, "pelipper"], [99, "goldeen"], [100, "marill"], [65535, "marill"]]) {
    const r = readRolls({ wild: { by: { [p.rollKey]: { draw16 } } } });
    assert.equal(wildEncounter(encounterPoolAt(land, map, { terrain: "water" }), r, p, 0).species, species);
    assert.equal(wildEncounter(encounterPoolAt(land, map, { terrain: "land" }), r, p, 0).species, land[draw16 % land.length]);
    assert.equal(wildEncounter(encounterPoolAt(land, {}, { terrain: "water" }), r, p, 0), null);
  }
  assert.equal(wildEncounter(surfPool, null, p, 0, true).species, wildEncounter(surfPool, null, p, 1, true).species);
  for (const species of ["constructor", "__proto__", null]) assert.equal(isWaterMon(species), false);
  assert.equal(isWaterMon("wingull"), true);
  assert.equal(isWaterMon("wingull", "upload.png"), false);
});

test("World and Sanctuary pick Marill from the active map by opponent tile, including a working dry-type surfer", () => {
  const map = shoreMap(), p = wetAgent({ species: "venusaur", rollKey: "a:surf" });
  const { out } = Field.placeCast([p], map, "", { demo: true });
  const from = out[p.address], target = from.wildSpot;
  assert.equal(from.terrain, "water");
  assert.equal(target.terrain, "water");
  const rolls = readRolls({ wild: { by: { [p.rollKey]: { draw16: 0 } } } });
  for (const name of ["world", "sanctuary"]) {
    const drawn = [], tileFx = [];
    const node = new Proxy({}, { get: () => (...args) => node });
    const Role = roleWithStubs(name, {
      D: 2, P: {}, div: () => node, pickAttack: () => null,
      icon: (_X, species) => { drawn.push(species); return node; },
      effect: (_X, key) => { tileFx.push(key); return node; },
      waterRipple: (_X, _id, _anim, _scale, _frame, key) => { tileFx.push(key); return node; },
    });
    const view = new Role();
    view.X = { wild: ["oddish"] };
    view.renderWildAttack(p, from, target, false, "surf", { rolls, odds: 0, map });
    view.renderWildAttack({ ...p, species: "mudkip" }, from, { ...target, terrain: "land" }, false, "land", { rolls, odds: 0, map });
    assert.equal(view.renderWildAttack(p, from, target, false, "no-pool", { rolls, odds: 0, map: {} }).length, 0);
    assert.deepEqual(drawn, ["marill", "oddish"]);
    assert.deepEqual(tileFx, ["water_surfacing", "tall_grass"]);
  }
});

test("shore placements reserve a dry approach and distinct same-terrain wild targets for working subs", () => {
  const map = shoreMap();
  const p = wetAgent({ subs: [{ species: "torchic", status: "working" }, { species: "wingull", status: "working" }] });
  const placed = Field.placeCast([p], map, "", { demo: true });
  const spot = placed.out[p.address], tile = ({ x, y }) => Field.keyOf(x, y);
  assert.equal(spot.terrain, "water");
  assert.deepEqual(spot.trainerSpot, spot.battleTrainerSpot, "one dry approach serves two exclusive states");
  assert.equal(spot.trainerSpot.terrain, "land");
  assert.ok(placed.walkSet.has(tile(spot.trainerSpot)));
  assert.equal(Math.abs(spot.x - spot.trainerSpot.x) + Math.abs(spot.y - spot.trainerSpot.y), 1);
  for (const [i, terrain] of ["land", "water"].entries()) {
    assert.equal(spot.subSpots[i].terrain, terrain);
    assert.equal(spot.subWildSpots[i].terrain, terrain);
    const set = terrain === "land" ? placed.walkSet : placed.surfSet;
    for (const t of [spot.subSpots[i], spot.subWildSpots[i]]) assert.ok(set.has(tile(t)));
  }
  const tiles = [spot, spot.trainerSpot, spot.wildSpot, ...spot.subSpots, ...spot.subWildSpots].map(tile);
  assert.equal(new Set(tiles).size, tiles.length);
  assert.ok(tiles.every((k) => placed.reservedTiles.has(k)));
  assert.equal(Field.bfsPath(placed.walkSet, spot.x, spot.y, spot.x, spot.y), null);
  assert.equal(Field.bfsPath(placed.walkSet, spot.trainerSpot.x, spot.trainerSpot.y, spot.x, spot.y), null);
  const idle = Field.placeCast([{ ...p, status: "idle" }], map, "", { demo: true, strict: true }).out[p.address];
  assert.equal(idle.wildSpot.terrain, "water");
  assert.equal(idle.subWildSpots[0].terrain, "land", "dry sub must not borrow a wet opponent");
  assert.notDeepEqual(idle.subWildSpots[0], idle.wildSpot);
  const quiet = Field.placeCast([wetAgent({ status: "idle" })], map, "", { demo: true }).out[p.address];
  assert.equal(quiet.wildSpot, null, "an idle shore actor does not reserve a needless opponent tile");
  for (const [species, terrain] of [["marill", "water"], ["treecko", "land"]]) {
    const shell = { kind: "shell", address: "shell", demoTerrain: "water", ko: { species } };
    const s = Field.placeCast([shell], map, "", { demo: true }).out.shell;
    assert.equal(s.terrain, "water");
    assert.equal(s.trainerSpot.terrain, "land");
    assert.equal(s.koSpot.terrain, terrain);
  }
});

test("failed shore attempts release all reservations, and probing reaches every candidate", () => {
  const p = wetAgent({ subs: [{ species: "torchic", status: "working" }] });
  const map = { town: [0, 0, 20, 20], walk: [[3, 13, 0], ...terrainRect(8, 11, 6, 5)],
    surf: [[3, 12, 1], [4, 12, 0], [5, 12, 0]], waterWild: surfPool };
  const result = Field.placeCast([p], map, "", { demo: true });
  assert.equal(result.out[p.address].terrain, "land");
  assert.notEqual(Field.keyOf(result.out[p.address].trainerSpot.x, result.out[p.address].trainerSpot.y),
    Field.keyOf(result.out[p.address].x, result.out[p.address].y));
  for (const tile of ["3,12", "4,12", "5,12", "3,13"]) assert.equal(result.reservedTiles.has(tile), false);
  const fullPeriodMap = { town: [0, 0, 118, 20], walk: [[111, 13, 0]],
    surf: Array.from({ length: 37 }, (_, i) => [3 + i * 3, 12, 1]), waterWild: surfPool };
  for (let i = 0; i < 10; i++) {
    const s = Field.placeCast([wetAgent({ status: "idle" })], fullPeriodMap, `probe${i}`, { demo: true }).out[p.address];
    assert.deepEqual([s.x, s.y, s.terrain], [111, 12, "water"]);
  }
  const gap = { town: [0, 0, 20, 20], walk: [[11, 12, 0]], surf: [[12, 12, 1], [14, 12, 0], [12, 13, 0]], waterWild: surfPool };
  assert.deepEqual(Field.placeCast([wetAgent()], gap, "", { demo: true }).out[p.address].wildSpot, { x: 12, y: 13, terrain: "water" });
  for (const [input, opts] of [[{ ...map, waterWild: null }, {}], [map, { water: false }]]) {
    assert.equal(Field.placeCast([p], input, "", { demo: true, ...opts }).out[p.address].terrain, "land");
  }
});

test("scripted surf skips Fly; shore navigation and swimmer arrivals never use a land walker on water", () => {
  const layers = [];
  const node = new Proxy({}, { get: () => () => node });
  const World = roleWithStubs("world", {
    D: 2, checking: () => false, sceneTransitionMode: () => "fly", ...Ix,
    div: () => node, walkerSize: () => ({ w: 32, h: 64 }),
    walker: (_X, key) => { layers.push(key); return node; }, swimmerKey: () => "swimmer_f",
    waterRipple: (_X, _id, _anim, _scale, _frame, key) => { layers.push(key); return node; },
    surfStack: (_X, _who, face, { look, player }) => {
      assert.equal(player, true); layers.push(`${look.gender}_surf_${look.color}:${face}`); return node;
    },
  });
  const w = new World();
  w.X = { art: { effects: {} } };
  w.ensureAnimTicker = () => {};
  const p = wetAgent(), dock = { x: 14, y: 12, terrain: "water", trainerSpot: { x: 14, y: 12 } };
  w.player = { spaceId: "s", townKey: "town", x: 0, y: 0, mode: "idle" };
  const sync = (key, spot, now, options = {}, walkSet = new Set(), occupied = new Set()) =>
    w.syncPlayer("s", key, false, walkSet, occupied, p, spot, true, now, {}, options);
  const player = sync("legends", dock, 100, { terrain: "water", endFace: "left" });
  assert.equal(player.mode, "idle");
  assert.equal(player.surf, true);
  assert.ok(w.doorFade.until > 100);
  w.renderPlayer(p, player, { gender: "may", color: "blue" }, true);
  assert.deepEqual(layers, ["may_surf_blue:left"]);
  assert.equal(sync("legends", dock, 120, { terrain: "water", hidden: true }), null);
  const shore = { x: 2, y: 1, terrain: "water", trainerSpot: { x: 2, y: 0, terrain: "land" } };
  w.player = { spaceId: "s", townKey: "town", x: 0, y: 0, mode: "idle" };
  const dry = new Set(["0,0", "1,0", "2,0"]);
  const approach = sync("town", shore, 400, {}, dry, new Set(["1,0"]));
  assert.equal(approach.mode, "idle");
  assert.equal(approach.surf, undefined);
  assert.ok(dry.has(Field.keyOf(approach.x, approach.y)));
  const shell = { address: "shell", kind: "shell", trainer: "girl_1" };
  w.townsfolkFlies = [];
  w.syncTownsfolkFlies("s:town", [], {}, true, 0, {});
  const [arrival] = w.syncTownsfolkFlies("s:town", [shell], { shell: shore }, true, 10, {});
  assert.equal(arrival.kind, "in");
  w.renderTownspersonFly(arrival, 200);
  assert.deepEqual(layers.slice(1), ["swimmer_f", "water_surfacing"]);
  assert.equal(w.syncTownsfolkFlies("s:town", [shell], { shell: shore }, true, 489, {}).length, 1);
  assert.equal(w.syncTownsfolkFlies("s:town", [shell], { shell: shore }, true, 490, {}).length, 0);
  w.syncTownsfolkFlies("s:town", [], {}, false, 500, {});
  assert.equal(w.syncTownsfolkFlies("s:town", [shell], { shell: shore }, false, 510, {}).length, 0);
});

test("Surf ball silhouettes and interaction links share the front partner's pixel center", () => {
  for (const scale of [1, 2, 3]) for (const face of ["left", "right", "up", "down"]) {
    const spot = { x: 12, y: 13, terrain: "water", scale, face };
    const box = Ix.fieldSpriteBox(spot, { tile: 32, scale, presentation: "surf", face });
    const ball = Balls.ballSpotOf(spot, { species: "venusaur" });
    assert.equal(ball.scale, scale * 0.75);
    assert.equal(spot.x * 32 + 16 + ball.offsetX, box.center.x);
    assert.equal((spot.y + 1) * 32 + 4 + ball.offsetY - 16 * ball.scale, box.center.y);
    assert.strictEqual(Balls.ballSpotOf(spot, { species: "mudkip" }), spot);
  }
});

test("default demo casts a swimming Mudkip, surfing Venusaur, and a Swimmer shell", () => {
  const source = runtimeSource("model.js").replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  const demoCast = runInNewContext(`${source}\ndemoCast`, { ...Evo, monLabel, createBlockedSeenTracker: () => ({}) });
  const cast = demoCast(emerald);
  for (const [i, species] of [[1, "mudkip"], [2, "venusaur"]]) {
    assert.equal(cast[i].species, species);
    assert.equal(cast[i].demoTerrain, "water");
  }
  assert.equal(cast[5].demoTerrain, "water");
  const manifest = path.join(import.meta.dirname, "../mods/herdrmon/art/emerald/manifest.json");
  if (fs.existsSync(manifest)) {
    const art = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (art.surfVer === 1) {
      const { out } = Field.placeCast(cast, art.towns.petalburg, "", { demo: true });
      assert.equal(Field.fieldPresentation(cast[1], out.demo1), "swim");
      assert.equal(Field.fieldPresentation(cast[2], out.demo2), "surf");
      assert.equal(out.demo5.terrain, "water");
    }
  }
});

test("utility panels normalize legacy state, toggle per space, and prune only explicit live ids", async () => {
  assert.equal(fs.existsSync(panelsModule), true, "panels.js must define testable panel state");
  const P = await import(pathToFileURL(panelsModule));
  assert.deepEqual(P.readPanelState(), { version: 1, spaces: {} });
  assert.deepEqual(P.readPanelState({ a: "files", b: "invalid", c: null }), {
    version: 1,
    spaces: { a: "files", c: null },
  });
  const first = P.setPanelChoice(P.readPanelState(), "a", "changes");
  assert.equal(P.panelChoice(first, "a"), "changes");
  assert.equal(P.panelChoice(P.togglePanelChoice(first, "a", "changes"), "a"), null);
  assert.equal(P.panelChoice(P.togglePanelChoice(first, "a", "git"), "a"), "changes");
  assert.deepEqual(P.readPanelState({ version: 1, spaces: { a: "git", b: "files" } }), {
    version: 1,
    spaces: { b: "files" },
  });
  assert.deepEqual(P.setPanelChoice({ version: 1, spaces: { a: "files", stale: "git" } }, "a", "changes", ["a"]), {
    version: 1,
    spaces: { a: "changes" },
  });
  assert.deepEqual(P.readPanelShortcuts(), { files: false, changes: false });
  const shortcuts = P.setPanelShortcut(null, "files", true);
  assert.deepEqual(shortcuts, { files: true, changes: false });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 1200 }).files, { visible: true, compact: false });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 900 }).files, { visible: false, compact: true });
  assert.deepEqual(P.panelShortcutPresentation(shortcuts, { width: 900, active: "files" }).files, { visible: true, compact: true });
});

test("scene resolver keeps ordinary work in town and handles explicit scenes and grouped interactions", async () => {
  assert.equal(fs.existsSync(scenesModule), true, "scenes.js must define the pure scene resolver");
  const S = await import(pathToFileURL(scenesModule));
  const person = (address, title, labels = {}, name = "Agent", status = "working") => ({
    address, title, tabName: title, labels, name, status, kind: "agent", subs: [],
  });
  assert.equal(S.sceneForPerson(person("a", "run unit tests")), "gym");
  assert.equal(S.sceneForPerson(person("a", "install dependencies")), "mart");
  assert.equal(S.sceneForPerson(person("a", "run unit tests", { "herdrmon.scene": "lab" })), "lab");
  assert.equal(S.sceneForPerson(person("a", "ordinary coding")), "town");
  assert.equal(S.resolveScene([person("a", "ordinary coding", { "herdrmon.scene": "route" })], {
    focusedAddress: "a",
  }).locationKey, "route117");
  assert.equal(S.sceneForPerson(person("a", "finished", {}, "Agent", "done")), "town");
  assert.equal(S.sceneForPerson(person("a", "idle")), "town");
  assert.equal(S.sceneForPerson(person("a", "rest after review")), "house");
  assert.deepEqual(S.sceneSignal(person("a", "ordinary coding", { "herdrmon.activity": "idle" })), {
    id: "house", cue: "rest", source: "activity",
  });
  assert.deepEqual(S.sceneSignal(person("a", "failed", { "herdrmon.scene": "center" })), {
    id: "center", cue: "failure", source: "explicit",
  });
  assert.deepEqual(S.sceneSignal(person("a", "compaction", {
    "herdrmon.scene": "center",
    "herdrmon.activity": "failure",
  })), {
    id: "center", cue: "failure", source: "explicit",
  });
  assert.deepEqual(S.sceneSignal(person("a", "ordinary coding", { "herdrmon.scene": "center" })), {
    id: "center", cue: "recovery", source: "explicit",
  });

  const legends = [
    person("a", "review", { "herdrmon.interaction": "challenge:g1" }),
    person("b", "review", { "herdrmon.interaction": "challenge:g1" }),
    person("c", "judge", { "herdrmon.interaction": "arbitrate:g1" }),
  ];
  assert.equal(S.resolveScene(legends, { focusedAddress: "a" }).id, "legends");
  assert.deepEqual(S.resolveScene(legends, { focusedAddress: "a" }).challengers.map((p) => p.rootAddress), ["a", "b"]);
  const arena = [
    ...legends.slice(0, 2),
    person("d", "critic", { "herdrmon.interaction": "challenge:g1" }),
  ];
  assert.equal(S.resolveScene(arena, { focusedAddress: "a" }).id, "arena");
  assert.equal(S.resolveScene(arena, { focusedAddress: "outside" }).id, "town");
  assert.equal(S.resolveScene([
    ...legends,
    person("d", "judge", { "herdrmon.interaction": "arbitrate:g1" }),
  ], { focusedAddress: "a" }).id, "gym");
  assert.equal(S.resolveScene(arena, { focusedAddress: "c" }).id, "town");
  assert.equal(S.resolveScene([
    person("a", "review", {
      "herdrmon.scene": "lab",
      "herdrmon.interaction": "challenge:g1",
    }),
    ...legends.slice(1),
  ], { focusedAddress: "a" }).id, "lab");

  const fallback = person("parent", "coordinate", {}, "Agent", "working");
  fallback.subs = [
    { address: "s1", name: "challenger", status: "working", labels: {} },
    { address: "s2", name: "opponent", status: "working", labels: {} },
    { address: "s3", name: "judge", status: "working", labels: {} },
  ];
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "legends");
  fallback.subs[2].status = "idle";
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "town");
  fallback.subs = [
    { address: "s1", name: "challenger", status: "working", labels: { "herdrmon.interaction": "challenge:g1" } },
    { address: "s2", name: "opponent", status: "working", labels: { "herdrmon.interaction": "challenge:g2" } },
  ];
  assert.equal(S.resolveScene([fallback], { focusedAddress: "parent" }).id, "town");

  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "petalburg", interior: false },
    { spaceId: "a", mapKey: "route117", interior: false },
  ), "fly");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "petalburg", interior: false },
    { spaceId: "a", mapKey: "gym", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "petalburg", interior: false },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "center", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "center", interior: true },
    { spaceId: "a", mapKey: "house", interior: true },
  ), "door");
  assert.equal(S.sceneTransitionMode(
    { spaceId: "a", mapKey: "gym", interior: true },
    { spaceId: "a", mapKey: "gym", interior: true },
  ), "same");
});

const interactionActor = (address, fields = {}) => ({ address, kind: "agent", status: "working",
  name: "Agent", species: "treecko", subs: [], space: "s", ...fields });
const labeled = (role, group = "g") => ({ "herdrmon.interaction": `${role}:${group}` });
const talkAt = (from, to, at) => ({ kind: "talk", version: 2, from, to, at });

test("referees anchor Arena fleets without expanding Legends' exact real-arbitration cast", async () => {
  const { resolveScene } = await import(pathToFileURL(scenesModule));
  const proposer = interactionActor("sub:p", { kind: "hook", name: "mss_proposer", title: "review", status: "idle",
    labels: labeled("propose") });
  const challenger = interactionActor("sub:c", { kind: "terminal", name: "opponent", status: "done" });
  const chief = interactionActor("root", { subs: [proposer, challenger] });
  const kept = interactionActor("sub:c", { labels: labeled("challenge"), status: "blocked" });
  const index = Ix.buildInteractionIndex([kept, chief]);
  assert.equal(index.actors.size, 3);
  assert.equal(index.actors.get("sub:c").rootAddress, "root");
  assert.equal(index.actors.get("sub:c").person.status, "done");
  assert.deepEqual(index.actors.get("sub:c").person.labels, labeled("challenge"));
  const fleet = resolveScene([chief, kept], { focusedAddress: "root" });
  assert.equal(fleet.id, "arena");
  assert.deepEqual(fleet.sides.left.map((entry) => entry.address), ["sub:p"]);
  assert.deepEqual(fleet.sides.right.map((entry) => entry.address), ["sub:c"]);
  assert.equal(fleet.referee.address, "root");
  assert.equal(fleet.arbitrators.length, 0);
  const official = interactionActor("official", { status: "blocked", labels: labeled("arbitrate") });
  const legends = resolveScene([chief, kept, official], { focusedAddress: "sub:p" });
  assert.equal(legends.id, "legends");
  assert.equal(legends.participants.length, 3);
  assert.equal(legends.referee, null);
  assert.equal(legends.arbitrators[0].address, "official");
  assert.equal(Ix.inferRole({ ...proposer, status: "working" }), "propose");
  assert.equal(Ix.inferRole(proposer), null);
  assert.equal(Ix.inferRole({ status: "working", title: "reviewer and judge" }), null);
  assert.equal(Ix.inferRole({ status: "working", title: `${"x".repeat(160)} judge` }), null);
  assert.equal(Ix.inferRole({ status: "working", name: "general", title: "assigned as judge" }), "arbitrate");
  const idleReview = interactionActor("reviewer", { title: "review this", status: "idle", labels: labeled("challenge") });
  const donePeer = interactionActor("peer", { status: "done", labels: labeled("challenge") });
  assert.equal(resolveScene([idleReview, donePeer], { focusedAddress: idleReview.address }).id, "town");
  assert.equal(resolveScene([idleReview, { ...donePeer, space: "other" }], { focusedAddress: idleReview.address }).id, "gym");
  const explicit = { ...idleReview, labels: { ...idleReview.labels, "herdrmon.scene": "lab" } };
  assert.equal(resolveScene([explicit, donePeer], { focusedAddress: explicit.address }).id, "lab");
});

test("talk graph stages connected fleets, keeps every edge and faces the most recent visible peer", async () => {
  const { resolveScene } = await import(pathToFileURL(scenesModule));
  const cast = [interactionActor("a", { title: "review this" }), ...["b", "c", "d"].map((id) => interactionActor(id))];
  const now = 2_000, edges = [talkAt("a", "b", now), talkAt("a", "c", now), talkAt("b", "d", now - 1)];
  const scene = (talk, focusedAddress = "a", at = now) => resolveScene(cast, { talk, focusedAddress, now: at });
  const arena = scene(edges);
  assert.equal(arena.id, "arena");
  assert.deepEqual(arena.sides.left.map((a) => a.address), ["a", "d"]);
  assert.deepEqual(arena.sides.right.map((a) => a.address), ["b", "c"]);
  assert.deepEqual(arena.links.map(({ a, b }) => [a, b]), [["a", "b"], ["a", "c"], ["b", "d"]]);
  const map = { town: [0, 0, 12, 12], walk: Array.from({ length: 144 }, (_, i) => [i % 12, Math.floor(i / 12)]) };
  map.scene = Choreography.compileSceneGeometry(map, {
    kind: "arena", anchors: { entrance: [5, 11] },
    zones: { focused: { rect: [3, 5, 1, 2] }, opposing: { rect: [9, 4, 1, 4] },
      neutral: { rect: [6, 3, 2, 2] }, player: { rect: [5, 8, 2, 2] } },
  });
  const plan = Choreography.planScene({ resolved: arena, map, focusedPerson: cast[0] });
  const rowOf = (address) => plan.actors.find((a) => a.person.address === address).anchor.y;
  assert.equal(rowOf("a"), rowOf("c"));
  assert.equal(rowOf("d"), rowOf("b"));
  assert.notEqual(rowOf("a"), rowOf("d"));
  assert.deepEqual(plan.links, arena.links);
  assert.equal(scene([...edges, talkAt("b", "c", now)]).id, "arena", "an odd cycle is still a fleet");
  assert.equal(scene(edges, "outside").id, "town");
  assert.equal(scene([edges[0]]).id, "town");
  assert.equal(scene([edges[0]], "a", now + Ix.TALK_TTL_MS).id, "gym");
  const visible = new Map([["a", { x: 5, y: 1 }], ["b", { x: 5, y: 2 }], ["c", { x: 2, y: 1 }]]);
  const ix = Ix.buildInteractionIndex(cast, { talk: edges, now });
  const tied = Ix.interactionFacing(ix, visible, { now });
  assert.deepEqual([...tied.facing], [["a", "right"], ["b", "left"], ["c", "right"]]);
  assert.deepEqual([...tied.interactingVisible], ["a", "b", "c"]);
  assert.equal(tied.links.length, 2);
  const newer = Ix.buildInteractionIndex(cast, { talk: [...edges, talkAt("c", "a", now + 1)], now: now + 1 });
  assert.equal(Ix.interactionFacing(newer, visible, { now: now + 1 }).facing.get("a"), "left");
  visible.delete("b");
  assert.equal(Ix.interactionFacing(ix, visible, { now }).facing.get("a"), "left", "a hidden newer peer is never used");
});

test("native Windows receipt scanning needs Node but not POSIX mkdir or find", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hm hook store "));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const installed = path.join(home, "mods", "herdrmon");
  fs.mkdirSync(installed, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "../mods/herdrmon/hook-files.cjs"), path.join(installed, "hook-files.cjs"));
  const Store = roleWithStubs("subagents", { ...Ix, appHome: () => home, checking: () => false,
    window: () => ({ platform: "windows" }), readTextFile: (p) => fs.promises.readFile(p, "utf8"),
    exec: async (cmd, argv) => {
      assert.equal(cmd, "node");
      return { code: 0, stdout: execFileSync(process.execPath, Array.from(argv), { encoding: "utf8" }) };
    } });
  const store = new Store({ now: () => 110 });
  assert.equal(await store.ensureDir(), true);
  const dir = path.join(store.talkDir(), "t1");
  fs.mkdirSync(path.join(dir, "nested"), { recursive: true });
  const receipt = talkAt("t1", "t2", 100);
  fs.writeFileSync(path.join(dir, "ok.json"), JSON.stringify(receipt));
  fs.writeFileSync(path.join(dir, "nested", "ignore.json"), JSON.stringify(receipt));
  store.tokens.add({});
  await store.scanTalk();
  assert.deepEqual(Array.from(store.talkRecords.values(), (v) => v.to), ["t2"]);
});

test("talk store watches isolated folders and expires once, without a file event or animation tick", async () => {
  const dir = "/app/herdrmon-talk/t1", file = `${dir}/a.json`, next = `${dir}/b.json`, future = `${dir}/future.json`;
  const rows = new Map([[file, talkAt("t1", "remote/t7", 100)], [next, talkAt("t1", "p2", 200)], [future, talkAt("t1", "p2", 300)]]);
  const terms = [{ address: "t1", state: "live" }, { address: "remote/t7", name: "remote-agent", state: "live" },
    { address: "t2", name: "twice", state: "live" }, { address: "t3", name: "twice", state: "live" },
    { address: "dead", state: "dead" }];
  const panes = [{ pane: "p2", terminal: "t2" }];
  const watches = new Map(), timers = [];
  let now = 210, notifications = 0, checking = false, filesystem = 0;
  const ctx = { notify() { notifications++; }, spawn: (fn) => { void fn(ctx); }, timer: {
    after(delay, fn) {
      const task = { at: now + delay, fn, cancelled: false, fired: false, cancel() { this.cancelled = true; } };
      timers.push(task);
      return task;
    },
  } };
  const Store = roleWithStubs("subagents", { ...Ix, appHome: () => "/app", checking: () => checking, window: () => ({ platform: "macos" }),
    exec: async (cmd, [path]) => { filesystem++; return { code: 0,
      stdout: cmd === "find" && path.endsWith("herdrmon-talk") ? [...rows.keys()].join("\n") : "" }; },
    readTextFile: async (file) => { filesystem++; return JSON.stringify(rows.get(file)); },
    terminals: () => terms, panes: () => panes,
    watchFolder: (directory) => {
      filesystem++;
      let resolve;
      const pending = new Promise((r) => { resolve = r; });
      pending.cancel = () => resolve([]);
      watches.set(directory, resolve);
      return pending;
    },
  });
  const fire = (at) => {
    now = at;
    for (const task of [...timers]) if (!task.cancelled && !task.fired && task.at <= at) { task.fired = true; task.fn(ctx); }
  };
  const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
  const store = new Store({ now: () => now });
  const close = store.subscribe(ctx);
  fire(211);
  await flush();
  assert.deepEqual([...watches.keys()].sort(), ["/app/herdrmon-subagents", "/app/herdrmon-talk"]);
  assert.deepEqual(Array.from(store.talk(), ({ to }) => to), ["remote/t7", "t2"]);
  assert.equal(store.ver, 1);
  const noticesBefore = notifications;
  assert.deepEqual(timers.filter((t) => !t.cancelled && !t.fired).map((t) => t.at), [30_100]);
  fire(30_099);
  assert.equal(store.talk().length, 2);
  fire(30_100);
  assert.equal(store.ver, 2);
  assert.equal(notifications, noticesBefore + 1);
  assert.deepEqual(Array.from(store.talk(), ({ to }) => to), ["t2"]);
  assert.deepEqual(timers.filter((t) => !t.cancelled && !t.fired).map((t) => t.at), [30_200]);
  rows.clear();
  watches.get("/app/herdrmon-talk")([next]);
  await flush();
  assert.equal(store.ver, 3, "file deletion also invalidates the store");
  assert.deepEqual(Array.from(store.talk()), []);
  assert.deepEqual(timers.filter((t) => !t.cancelled && !t.fired), []);
  close();
  const reads = filesystem;
  checking = true;
  new Store().subscribe(ctx)();
  await flush();
  assert.equal(filesystem, reads);
  assert.deepEqual(Ix.resolveTalkRecords(["remote-agent", "twice", "p2", "dead", "t1"].map((to) => talkAt("t1", to, 0)),
    terms, panes, 0).map(({ to }) => to), ["remote/t7", "t2"]);
});

test("World uses placed identities for icon and ball facing, trainer routing, links and one-shot alerts", () => {
  const f = dialogueWorldFixture({ live: true, interactionsLive: true });
  f.X.art.effects.exclamation = { file: "alert", fw: 16, fh: 16 };
  const s = interactionActor("sub", { kind: "hook", parent: "t1", subagentId: "job", ball: "poke" });
  const overflow = Array.from({ length: 8 }, (_, i) => interactionActor(`overflow${i}`, {
    kind: "terminal", parent: "t1", subagentId: `overflow${i}`, status: "idle",
  }));
  const a = interactionActor("t1", { ball: "poke", subs: [s, ...overflow], spot: {
    x: 8, y: 9, trainerSpot: { x: 7, y: 9 }, battleTrainerSpot: { x: 10, y: 9 }, encounterActive: true,
    wildSpot: { x: 10, y: 10 }, subSpots: [{ x: 11, y: 9 }], subWildSpots: [{ x: 12, y: 9 }],
  } });
  const b = interactionActor("t2", { status: "blocked", ball: "poke", spot: { x: 8, y: 6, trainerSpot: { x: 9, y: 6 } } });
  f.setPeople(a, b);
  f.setTalk(talkAt("t1", "t2", 100));
  const fights = [];
  f.world.renderWildAttack = (who) => { fights.push(who.address); return []; };
  f.render(100);
  assert.equal(f.icons.get("hm-t1-pi"), "left", "vertical tie breaks in a horizontal direction");
  assert.equal(f.icons.get("hm-t2-pi"), "right");
  assert.equal(f.drawnPlayers[0].x, 7, "player is routed to the normal trainer tile");
  assert.deepEqual(fights, ["sub"], "only the visible interacting endpoint loses its wild encounter");
  assert.ok(f.nodes.has("hm-ix-link-0"));
  assert.ok(f.nodes.has("hm-ix-cue-t1"));
  assert.ok(!f.nodes.has("hm-ix-cue-t2"), "the blocked actor already draws an exclamation");
  assert.ok(f.nodes.has("hm-t2-emote"));
  const cueTimer = f.after.find(({ ms }) => ms === 1_200);
  f.render(1_299);
  assert.ok(f.nodes.has("hm-ix-cue-t1"));
  cueTimer.fn(f.cx);
  f.render(1_300);
  assert.ok(!f.nodes.has("hm-ix-cue-t1"));
  f.setAnim(true);
  f.render(1_301);
  assert.equal(f.world.ballState.prev.get("mon:t1").spot.face, "left");
  f.setAnim(false);
  f.setTalk(talkAt("t1", "overflow7", 100));
  fights.length = 0;
  f.render(1_302);
  assert.equal(f.icons.get("hm-t1-pi"), "right");
  assert.equal(f.drawnPlayers[0].x, 10);
  assert.deepEqual(fights, ["t1", "sub"], "an unplaced ninth child cannot suppress the encounter");
  assert.ok(!f.nodes.has("hm-ix-link-0"));
  f.setTalk(talkAt("t1", "t2", 1_303));
  f.render(1_303);
  assert.ok(f.nodes.has("hm-ix-cue-t1"), "leaving and re-entering cues again");
  f.render(1_303 + Ix.TALK_TTL_MS);
  assert.equal(f.icons.get("hm-t1-pi"), "right", "a talk pair reverts at its TTL with motion off");
  assert.ok(!f.nodes.has("hm-ix-link-0"));
  f.setTalk();
  f.setPeople({ ...a, labels: labeled("challenge") }, { ...b, labels: labeled("challenge") });
  f.render(32_000);
  assert.equal(f.icons.get("hm-t1-pi"), "left", "a declared challenger pair also faces on the town map");
  assert.ok(f.nodes.has("hm-ix-link-0"));
});

test("World Arena places the sides and referee and opens subagent actions by canonical identity", async () => {
  const f = dialogueWorldFixture({ live: true, interactionsLive: true });
  const map = { town: [0, 0, 16, 12], w: 16, h: 12, file: "arena.png",
    walk: Array.from({ length: 16 * 12 }, (_, i) => [i % 16, Math.floor(i / 16)]) };
  map.scene = Choreography.compileSceneGeometry(map, {
    kind: "arena", choreography: true, allowEncounters: false, anchors: { entrance: [8, 11] },
    zones: { focused: { rect: [3, 5, 2, 2] }, opposing: { rect: [12, 4, 2, 4] },
      neutral: { rect: [7, 3, 2, 2] }, player: { rect: [7, 8, 2, 2] } },
  });
  f.X.locations.push({ key: "arena", interior: true });
  f.X.art.locations.arena = map;
  const sub = (address, role) => interactionActor(address, { kind: "hook", parent: "t1", subagentId: address, labels: labeled(role) });
  const proposer = sub("job-a", "propose"), challenger = sub("job-b", "challenge");
  const parent = interactionActor("t1", { subs: [proposer, challenger] });
  f.setPeople(parent);
  f.render(1_000);
  f.after.find(({ ms }) => ms === 300).fn(f.cx);
  f.render(1_300);
  assert.ok(f.nodes.has("referee-t1"));
  const a = f.nodes.get("propose-job-a"), b = f.nodes.get("challenge-job-b");
  assert.equal(a.styles.top[0], b.styles.top[0], "sides use a shared row despite different zone origins");
  assert.equal(f.icons.get("propose-job-a-icon"), "right");
  assert.equal(f.icons.get("challenge-job-b-icon"), "left");
  assert.ok(f.nodes.has("hm-ix-link-0"));
  b.on_click(null, f.cx);
  f.render(1_301);
  assert.ok(f.nodes.has("hm-sub-bubble-job-b"));
  f.nodes.get("hm-subb-inspect").on_click(null, f.cx);
  f.nodes.get("hm-subb-pane").on_click(null, f.cx);
  f.nodes.get("hm-subb-reply").on_click(null, f.cx);
  await f.nodes.get("hm-subb-stop").on_click(null, f.cx);
  assert.deepEqual(f.commands.slice(-4), [["inspect", "job-b"], ["open", "job-b"], ["reply", "job-b"], ["stop", "job-b"]]);
  // The visual positions, not tile midpoints, feed the link dots.
  const actors = f.world.interactionActors([], {}, { actors: [
    { person: proposer, type: "pokemon", anchor: { x: 3, y: 4 }, scale: 1, visualOffset: [5, -4], pixelOffsetX: 3 },
    { person: challenger, type: "pokemon", anchor: { x: 8, y: 4 }, scale: 1, pixelOffsetY: 6 },
  ] });
  const [dot] = f.world.renderInteractionLinks([{ a: proposer.address, b: challenger.address }], actors);
  const [expected] = Ix.linkDots({ x: 120, y: 144 }, { x: 272, y: 154 });
  assert.deepEqual([dot.data.styles.left[0], dot.data.styles.top[0]], [expected.x - 2, expected.y - 2]);
});

test("demo scene fixtures exercise every production scene without aliasing the town cast", async () => {
  const [S, D] = await Promise.all([
    import(pathToFileURL(scenesModule)),
    import(pathToFileURL(demoScenesModule)),
  ]);
  const base = [
    {
      kind: "agent",
      address: "demo0",
      space: "demo",
      focused: true,
      status: "working",
      title: "fix login",
      tabName: "fix login",
      labels: {},
      subs: [
        { address: "demo0-0", parent: "demo0", status: "working", labels: {} },
        { address: "demo0-1", parent: "demo0", status: "working", labels: {} },
        { address: "demo0-2", parent: "demo0", status: "idle", labels: {} },
      ],
    },
    ...["demo1", "demo2", "demo3"].map((address) => ({
      kind: "agent", address, space: "demo", focused: false, status: "idle",
      title: "ordinary coding", tabName: "ordinary coding", labels: {}, subs: [],
    })),
  ];

  for (const id of D.DEMO_SCENE_IDS) {
    const fixture = D.demoSceneCast(base, id);
    assert.notStrictEqual(fixture, base);
    const resolved = S.resolveScene(fixture, { focusedAddress: "demo0" });
    assert.equal(resolved.id, id);
    if (id === "arena") {
      assert.equal(resolved.challengers.some(({ rootAddress }) => rootAddress !== resolved.focusedRoot), true);
    }
  }
  assert.strictEqual(D.demoSceneCast(base, "unknown"), base);
  assert.equal(base[0].labels["herdrmon.scene"], undefined);
  assert.equal(base[1].labels["herdrmon.interaction"], undefined);
  assert.equal(base[0].subs[0].status, "working");
  assert.equal(base[0].subs[2].status, "idle");
  assert.notEqual(D.demoCacheKey("emerald", "gym"), D.demoCacheKey("emerald", "center"));
  assert.equal(D.demoCacheKey("emerald", "unknown"), "emerald:town");
  const modelSource = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "model.js"), "utf8");
  assert.match(modelSource, /const key = demoCacheKey\(X\.key, demoScene\)/);
  assert.match(modelSource, /_demoCastCache\[key\]/);
});

test("shared placement keeps entities unique and uses additional real-map pasture pages when dense", async () => {
  assert.equal(fs.existsSync(fieldModule), true, "field.js must define shared pure placement");
  const F = await import(pathToFileURL(fieldModule));
  const walk = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) walk.push([x, y, y === 3 ? 1 : 0]);
  const map = { town: [0, 0, 10, 8], walk };
  const people = Array.from({ length: 5 }, (_, i) => ({
    kind: "agent", address: `a${i}`, status: i % 2 ? "working" : "idle", subs: [],
  }));
  const placed = F.placeCast(people, map, "fixture", { strict: true });
  assert.equal(Object.keys(placed.out).length, people.length);
  assert.equal(placed.overflow.length, 0);
  assert.ok(placed.reservedTiles.size >= people.length);
  for (const key of placed.reservedTiles) assert.equal(placed.walkSet.has(key), true);
  assert.deepEqual(F.bfsPath(placed.walkSet, 0, 0, 3, 0)?.at(-1), [3, 0]);
  const crew = [{ kind: "agent", address: "lead", status: "working", subs: Array.from({ length: 4 }, (_, i) => ({ address: `sub${i}` })) }];
  const crewPage = F.placePastures(crew, map, "crew")[0];
  assert.equal(crewPage.out.lead.subSpots.length, crew[0].subs.length);
  assert.equal(new Set(crewPage.out.lead.subSpots.map(({ x, y }) => `${x},${y}`)).size, crew[0].subs.length);

  const denseMap = { town: [0, 0, 5, 5], walk: Array.from({ length: 25 }, (_, i) => [i % 5, Math.floor(i / 5), 0]) };
  const dense = Array.from({ length: 12 }, (_, i) => ({ kind: "agent", address: `dense${i}`, status: "idle", subs: [] }));
  const pages = F.placePastures(dense, denseMap, "dense");
  assert.ok(pages.length > 1);
  assert.deepEqual(pages.flatMap((page) => Object.keys(page.out)).sort(), dense.map((p) => p.address).sort());
  for (const page of pages) {
    assert.equal(new Set(page.reservedTiles).size, page.reservedTiles.size);
    for (const key of page.reservedTiles) assert.equal(page.walkSet.has(key), true);
  }

  const subBattle = [{
    kind: "agent",
    address: "idle-parent",
    status: "idle",
    subs: [
      { address: "working-a", status: "working" },
      { address: "waiting", status: "idle" },
      { address: "working-b", status: "working" },
    ],
  }];
  const battle = F.placeCast(subBattle, map, "sub-battle", { strict: true });
  const battleSpot = battle.out["idle-parent"];
  const targets = battleSpot.subWildSpots.filter(Boolean);
  assert.equal(targets.length, 2);
  assert.equal(battleSpot.subWildSpots[1], null);
  assert.equal(new Set(targets.map(({ x, y }) => `${x},${y}`)).size, targets.length);
  for (const target of targets) {
    const key = `${target.x},${target.y}`;
    assert.equal(battle.walkSet.has(key), true);
    assert.equal(battle.entityTiles.has(key), true);
    assert.equal(battleSpot.subSpots.some((spot) => spot.x === target.x && spot.y === target.y), false);
  }
  const fullBattle = F.placeCast([{
    ...subBattle[0],
    address: "working-parent",
    status: "working",
  }], map, "full-battle", { strict: true });
  const fullSpot = fullBattle.out["working-parent"];
  const allTargets = [fullSpot.wildSpot, ...fullSpot.subWildSpots.filter(Boolean)];
  assert.equal(allTargets.length, 3);
  assert.equal(new Set(allTargets.map(({ x, y }) => `${x},${y}`)).size, allTargets.length);
  const tinyActive = F.placeCast(subBattle, {
    town: [0, 0, 2, 2],
    walk: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]],
  }, "too-dense");
  assert.deepEqual(Object.keys(tinyActive.out), []);
  assert.deepEqual(tinyActive.overflow.map((p) => p.address), ["idle-parent"]);
});

test("scene choreography plans verified, unique actors and deterministic static frames", async () => {
  assert.equal(fs.existsSync(sceneChoreographyModule), true, "scene-choreography.js must define pure scene plans");
  const C = await import(pathToFileURL(sceneChoreographyModule));
  const S = await import(pathToFileURL(scenesModule));
  const gridMap = (w = 24, h = 14) => ({
    town: [10, 20, w, h],
    walk: Array.from({ length: w * h }, (_, i) => [10 + (i % w), 20 + Math.floor(i / w), 0]),
  });
  const focused = {
    kind: "agent", address: "a", space: "s1", status: "idle", focused: true,
    species: "treecko", subs: [
      { address: "a-1", status: "idle", species: "ralts" },
      { address: "a-2", status: "idle", species: "aron" },
      { address: "a-3", status: "working", species: "wingull" },
    ],
  };
  const compile = (spec, map = gridMap()) => {
    map.scene = C.compileSceneGeometry(map, spec);
    return map;
  };
  assert.throws(() => compile({
    kind: "overlap",
    anchors: { left: [5, 5], right: [6, 5] },
    footprints: { left: [2, 2], right: [2, 2] },
  }), /footprints overlap/);
  const allBasesWalk = (plan, map) => {
    const walk = new Set(map.walk.map(([x, y]) => `${x},${y}`));
    for (const actor of plan.actors) {
      assert.equal(actor.terrain
        ? C.isTerrainTile(map, actor.terrain, actor.anchor)
        : walk.has(`${actor.anchor.x},${actor.anchor.y}`), true, actor.id);
    }
    assert.equal(plan.player.terrain
      ? C.isTerrainTile(map, plan.player.terrain, plan.player.anchor)
      : walk.has(`${plan.player.anchor.x},${plan.player.anchor.y}`), true, "player");
    if (plan.entrance) assert.equal(walk.has(`${plan.entrance.x},${plan.entrance.y}`), true, "entrance");
    for (const effect of plan.effects) assert.equal(walk.has(`${effect.base.x},${effect.base.y}`), true, effect.id);
  };
  const noFootprintOverlap = (plan) => {
    for (let i = 0; i < plan.footprints.length; i++) {
      for (let j = i + 1; j < plan.footprints.length; j++) {
        if (plan.footprints[i].phase && plan.footprints[j].phase
          && plan.footprints[i].phase !== plan.footprints[j].phase) continue;
        assert.equal(C.boundsOverlap(plan.footprints[i].bounds, plan.footprints[j].bounds), false,
          `${plan.footprints[i].id} overlaps ${plan.footprints[j].id}`);
      }
    }
  };

  const gymMap = compile({
    kind: "gym", allowEncounters: false,
    anchors: { leader: [5, 2], player: [5, 3], partner: [4, 3], entrance: [5, 12] },
    unique: ["leader", "player", "partner", "entrance"],
  });
  const gym = C.planScene({
    resolved: { id: "gym", cue: "verification" },
    map: gymMap,
    focusedPerson: focused,
    townInfo: { leader: "roxanne" },
  });
  assert.deepEqual(gym.actors.map(({ id }) => id), ["focused-partner", "gym-leader", "sub-a-1", "sub-a-2", "sub-a-3"]);
  assert.equal(gym.actors.find((actor) => actor.id === "focused-partner").face, "right");
  assert.equal(gym.actors.find((actor) => actor.id === "gym-leader").face, "down");
  assert.equal(gym.player.face, "up");
  assert.deepEqual(gym.entrance, gymMap.scene.anchors.entrance);
  assert.equal(gym.allowEncounters, false);
  allBasesWalk(gym, gymMap);
  noFootprintOverlap(gym);

  // Tate and Liza: both leaders face the player, drawn one tile up on their platform.
  const pairMap = compile({
    kind: "gym", allowEncounters: false,
    anchors: { leader: [5, 2], coLeader: [6, 2], player: [5, 3], partner: [4, 3], entrance: [5, 12] },
    unique: ["leader", "coLeader", "player", "partner", "entrance"],
    visualOffsets: { leader: [0, -64], coLeader: [0, -64] },
  });
  const pair = C.planScene({ resolved: { id: "gym", cue: "verification" }, map: pairMap, focusedPerson: focused,
    townInfo: { leader: "tate", coLeader: "liza" } });
  const coLeader = pair.actors.find((actor) => actor.id === "gym-co-leader");
  assert.equal(pair.actors.find((actor) => actor.id === "gym-leader").sprite, "tate");
  assert.equal(coLeader.sprite, "liza");
  assert.deepEqual(coLeader.visualOffset, [0, -64]);
  assert.equal(pair.actors.some((actor) => actor.id.startsWith("sub-") && actor.anchor.x === 6 && actor.anchor.y === 2), false);
  allBasesWalk(pair, pairMap);
  noFootprintOverlap(pair);
  // Without a co-leader name (any other Gym), the anchor stays empty.
  assert.equal(C.planScene({ resolved: { id: "gym" }, map: pairMap, focusedPerson: focused, townInfo: { leader: "tate" } })
    .actors.some((actor) => actor.id === "gym-co-leader"), false);

  const centerMap = compile({
    kind: "center", allowEncounters: false,
    anchors: { nurse: [7, 4], partner: [6, 5], player: [8, 5], machineBase: [7, 4], entrance: [7, 12] },
    unique: ["nurse", "partner", "player", "entrance"],
    effects: {
      machineBalls: {
        base: "machineBase",
        offsets: [[-3, -1.5], [-2.2, -1.5], [-1.4, -1.5], [-0.6, -1.5], [0.2, -1.5], [1, -1.5]],
      },
    },
  });
  for (const [cue, expected] of [["recovery", 6], ["compaction", 2], ["failure", 6]]) {
    const center = C.planScene({ resolved: { id: "center", cue }, map: centerMap, focusedPerson: focused });
    const frame = C.sceneFrame(center, 5, false);
    assert.equal(frame.effects.filter((effect) => effect.kind === "pokeball_glow" && effect.active).length, expected);
    assert.equal(frame.effects.filter((effect) => effect.group === "failure" && effect.active).length, cue === "failure" ? 2 : 0);
    assert.equal(frame.motionActive, false);
    assert.equal(center.allowEncounters, false);
    allBasesWalk(center, centerMap);
    noFootprintOverlap(center);
  }

  const houseMap = compile({
    kind: "house", allowEncounters: false,
    anchors: { player: [2, 10], entrance: [4, 12] },
    zones: {
      rest: { rect: [2, 2, 2, 5], min: 4 },
      roam: { rect: [6, 2, 10, 8], min: 24 },
    },
  });
  const house = C.planScene({ resolved: { id: "house", cue: "rest" }, map: houseMap, focusedPerson: focused });
  assert.equal(house.actors.length, 1 + focused.subs.length);
  assert.equal(house.actors[0].mode, "rest");
  assert.equal(house.actors.find((actor) => actor.id === "sub-a-3").path.length, 1);
  const moving = house.actors.filter((actor) => actor.path.length > 1);
  assert.ok(moving.length >= 1);
  const pathKeys = moving.flatMap((actor) => actor.path.map(({ x, y }) => `${x},${y}`));
  assert.equal(new Set(pathKeys).size, pathKeys.length);
  assert.equal(C.sceneFrame(house, 0, false).motionActive, false);
  assert.equal(C.sceneFrame(house, 1, true).motionActive, true);
  allBasesWalk(house, houseMap);

  const arenaPeople = [
    { ...focused, labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "b", space: "s2", species: "mudkip", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "c", space: "s3", species: "torchic", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:g" } },
    { ...focused, address: "d", space: "s4", species: "ralts", focused: false, subs: [], labels: { "herdrmon.interaction": "arbitrate:g" } },
  ];
  const arenaResolved = S.resolveScene(arenaPeople, { focusedAddress: "a" });
  const arenaMap = compile({
    kind: "arena", allowEncounters: false,
    anchors: { entrance: [12, 12] },
    zones: {
      focused: { rect: [2, 2, 5, 10], min: 16 },
      opposing: { rect: [15, 2, 5, 10], min: 16 },
      neutral: { rect: [10, 2, 2, 10], min: 8 },
      player: { rect: [0, 2, 1, 10], min: 4 },
    },
  });
  const arena = C.planScene({ resolved: arenaResolved, map: arenaMap, focusedPerson: arenaPeople[0] });
  assert.equal(arena.actors.length, arenaResolved.participants.length);
  assert.equal(arena.actors.filter((actor) => actor.role === "challenge").length, 3);
  assert.equal(arena.actors.filter((actor) => actor.role === "arbitrate").length, 1);
  assert.equal(arena.player.id, "scene-player");
  assert.equal(new Set(arena.actors.map((actor) => actor.person.address)).size, arena.actors.length);
  assert.equal(arena.allowEncounters, false);
  allBasesWalk(arena, arenaMap);
  noFootprintOverlap(arena);

  const legendsPeople = [
    { ...focused, labels: { "herdrmon.interaction": "challenge:l" } },
    { ...focused, address: "b", space: "s2", focused: false, subs: [], labels: { "herdrmon.interaction": "challenge:l" } },
    { ...focused, address: "judge", space: "s3", focused: false, subs: [], labels: { "herdrmon.interaction": "arbitrate:l" } },
  ];
  const legendsGrid = gridMap();
  legendsGrid.ground = [[13, 30]];
  legendsGrid.water = [[20, 25], [28, 30]];
  const legendsMap = compile({
    kind: "legends", allowEncounters: false,
    terrainAnchors: {
      groudon: { terrain: "ground", at: [3, 10] },
      observer: { terrain: "water", at: [10, 5] },
      rayquaza: { terrain: "air", at: [10, 10] },
      kyogre: { terrain: "water", at: [18, 10] },
    },
    unique: ["groudon", "rayquaza", "kyogre", "observer"],
    footprints: {
      groudon: [2, 2], rayquaza: [4, 4], kyogre: [2, 2],
    },
    visualOffsets: { kyogre: [0, 32] },
  }, legendsGrid);
  const legends = C.planScene({
    resolved: S.resolveScene(legendsPeople, { focusedAddress: "a" }),
    map: legendsMap,
    focusedPerson: legendsPeople[0],
  });
  assert.deepEqual(legends.actors.map(({ sprite }) => sprite), ["groudon", "rayquaza", "kyogre"]);
  assert.deepEqual(legends.actors.map(({ person }) => person.address), ["a", "judge", "b"]);
  assert.deepEqual(legends.actors.find((actor) => actor.sprite === "kyogre").visualOffset, [0, 32]);
  assert.equal(legends.player.id, "scene-player");
  const duelFrame = C.sceneFrame(legends, 0, false);
  assert.equal(duelFrame.actors.find((actor) => actor.sprite === "rayquaza").hidden, true);
  assert.equal(duelFrame.actors.find((actor) => actor.sprite === "rayquaza").pixelOffsetY, -8);
  assert.equal(duelFrame.playerHidden, false);
  assert.equal(duelFrame.weather, "rain");
  const duelist = (stage, sprite) => stage.actors.find((actor) => actor.sprite === sprite);
  assert.deepEqual([duelist(duelFrame, "groudon").face, duelist(duelFrame, "kyogre").face], ["right", "left"]);
  for (const [sprite, phase, offset] of [["groudon", 4, 8], ["kyogre", 9, -8]]) {
    assert.equal(duelist(legends, sprite).animate, true);
    assert.equal(duelist(C.sceneFrame(legends, phase, true), sprite).pixelOffsetX, offset);
    assert.equal(duelist(C.sceneFrame(legends, phase, false), sprite).pixelOffsetX, 0);
  }
  const rayFrame = C.sceneFrame(legends, 12, true);
  assert.equal(rayFrame.actors.find((actor) => actor.sprite === "rayquaza").hidden, false);
  assert.equal(rayFrame.actors.find((actor) => actor.sprite === "groudon").hidden, true);
  assert.equal(rayFrame.playerHidden, true);
  assert.equal(rayFrame.weather, null);
  assert.deepEqual(legends.actors.map(({ terrain }) => terrain ?? null), ["ground", "air", "water"]);
  assert.equal(legends.player.terrain, "water");
  assert.equal(legends.suppressWeather, true);
  allBasesWalk(legends, legendsMap);
  noFootprintOverlap(legends);

  const denseArenaMap = compile({
    kind: "arena", allowEncounters: false,
    anchors: { entrance: [9, 1] },
    zones: {
      focused: { rect: [1, 1, 1, 1], min: 1 },
      opposing: { rect: [3, 1, 1, 1], min: 1 },
      neutral: { rect: [5, 1, 1, 1], min: 1 },
      player: { rect: [7, 1, 1, 1], min: 1 },
    },
  });
  const dense = [0, 1].map((page) => C.planScene({ resolved: arenaResolved, map: denseArenaMap, focusedPerson: arenaPeople[0], page }));
  for (const [i, plan] of dense.entries()) {
    assert.equal(plan.id, "arena");
    assert.equal(plan.page, i);
    assert.equal(plan.pages, 2);
    assert.ok(plan.offPage.length > 0);
    assert.equal(plan.actors.find((a) => a.role === "arbitrate").side, "neutral");
    allBasesWalk(plan, denseArenaMap);
    noFootprintOverlap(plan);
  }
  assert.deepEqual(new Set(dense.flatMap((plan) => plan.actors.map((a) => a.person.address))), new Set(["a", "b", "c", "d"]));
});

test("Sanctuary model filters, groups, and navigates spatially without changing the full herd", async () => {
  assert.equal(fs.existsSync(sanctuaryModelModule), true, "sanctuary-model.js must define pure Sanctuary behavior");
  const M = await import(pathToFileURL(sanctuaryModelModule));
  const herd = [
    { address: "a", status: "blocked", space: "s1", town: "LITTLEROOT" },
    { address: "b", status: "working", space: "s1", town: "LITTLEROOT" },
    { address: "c", status: "idle", space: "s2", town: "OLDALE" },
  ];
  assert.deepEqual(M.filterSanctuary(herd, "blocked").map((p) => p.address), ["a"]);
  assert.deepEqual(M.filterSanctuary(herd, "working").map((p) => p.address), ["b"]);
  assert.deepEqual(M.filterSanctuary(herd, "all"), herd);
  assert.deepEqual(M.groupSanctuary(herd, "space").map((g) => [g.label, g.people.length]), [["s1", 2], ["s2", 1]]);
  assert.deepEqual(M.groupSanctuary(herd, "town").map((g) => g.label), ["LITTLEROOT", "OLDALE"]);
  const spots = { a: { x: 1, y: 1 }, b: { x: 5, y: 1 }, c: { x: 1, y: 5 } };
  assert.equal(M.spatialNeighbor("a", "right", herd, spots), "b");
  assert.equal(M.spatialNeighbor("a", "down", herd, spots), "c");
});

test("game colorways keep legacy sprite keys while exposing version names and distinct chrome", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.COLORWAY_KEYS, ["green", "red", "blue"]);
  assert.deepEqual(A.COLORWAY_KEYS.map((key) => A.colorway(key).label), ["Emerald", "Ruby", "Sapphire"]);
  assert.equal(A.colorway("unknown").key, "green");
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).chrome)).size, 3);
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).bright)).size, 3);
  assert.equal(A.needsCompactColorPicker(14), false);
  assert.equal(A.needsCompactColorPicker(15), true);
  assert.equal(A.needsCompactColorPicker(20), true);
  const modDir = path.join(import.meta.dirname, "..", "mods", "herdrmon");
  const modSources = fs.readdirSync(modDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(modDir, name), "utf8"));
  const optionsSource = fs.readFileSync(path.join(modDir, "options.js"), "utf8");
  assert.equal(modSources.some((source) => /\bP\.emerald(?:Lo)?\b/.test(source)), false);
  assert.match(fs.readFileSync(path.join(modDir, "bar.js"), "utf8"), /\.bg\(P\.versionLo\)/);
  assert.match(optionsSource, /"Game color"/);
  assert.match(optionsSource, /needsCompactColorPicker\(uiSize\(\)\)/);
  assert.match(optionsSource, /"hm-opt-tc-current"/);
  assert.match(optionsSource, /X\.art\.walkers\[`\$\{key\}_\$\{trainerColor\}`\]/);
});

test("typography defaults use Silkscreen pixel headings and JetBrains Mono UI text with stable design sizes", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.FONT_DEFAULTS.region, { family: "Silkscreen", size: 15 });
  assert.deepEqual(A.FONT_DEFAULTS.pixel, { family: "Silkscreen", size: 13 });
  assert.deepEqual(A.FONT_DEFAULTS.ui, { family: "JetBrains Mono", size: 10 });
  assert.equal(A.scaleFontSize(16, A.FONT_DEFAULTS.pixel.size, A.FONT_DESIGN_SIZES.pixel), 13);
  assert.equal(A.scaleFontSize(12, A.FONT_DEFAULTS.ui.size, A.FONT_DESIGN_SIZES.ui), 10);
  const layout = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(layout.ui_font, "JetBrains Mono");
  assert.equal(layout.background, "#303030");
  assert.equal(layout.children.find((child) => child.id === "party")?.background, "#303030");
});

test("Herdrmon has a canonical layout identity and preserves the Emerald compatibility source", () => {
  const root = path.join(import.meta.dirname, "..");
  const canonical = JSON.parse(fs.readFileSync(path.join(root, "layouts", "herdrmon.json"), "utf8"));
  const legacy = JSON.parse(fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(canonical.preview, "layouts/herdrmon.svg");
  assert.deepEqual({ ...canonical, preview: undefined }, { ...legacy, preview: undefined });
  assert.equal(fs.existsSync(path.join(root, "layouts", "herdrmon.svg")), true);
  const canonicalPreview = fs.readFileSync(path.join(root, "layouts", "herdrmon.svg"), "utf8");
  const legacyPreview = fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.svg"), "utf8");
  assert.doesNotMatch(canonicalPreview, /SAVE|journal|panel knobs/i);
  assert.equal(legacyPreview, canonicalPreview);
  const keyScopes = JSON.parse(fs.readFileSync(path.join(root, "KEYS.json"), "utf8"));
  assert.deepEqual(keyScopes["layout:herdrmon"], keyScopes["layout:Herdrmon-Emerald"]);
});

test("Bag file items: a TM tinted by type, and the language or tool logo on the corner", async () => {
  const F = await import(pathToFileURL(path.join(import.meta.dirname, "..", "mods", "herdrmon", "file-icons.js")));
  assert.equal(F.fileItem("src", true), "tm_case");
  assert.equal(F.fileItem("session.ts", false), "tm_electric");
  assert.equal(F.fileItem("NOTES", false), "tm_normal");
  assert.deepEqual(F.fileBadge("src", true), { glyph: "folder" });
  assert.deepEqual(F.fileBadge("LICENSE", false), { glyph: "file" });
  assert.deepEqual(F.fileBadge("notes.weird", false), { glyph: "file" });
  assert.deepEqual(F.fileBadge("session.ts", false), { brand: "typescript", hex: "#3178C6", ink: "#ffffff" });
  assert.equal(F.fileBadge("README.md", false).brand, "markdown");
  assert.equal(F.fileBadge("Button.JSX", false).brand, "react");
  // Whole names and tool configs win over extensions.
  assert.equal(F.fileBadge("package.json", false).brand, "npm");
  assert.equal(F.fileBadge("Cargo.toml", false).brand, "rust");
  assert.equal(F.fileBadge("Dockerfile", false).brand, "docker");
  assert.equal(F.fileBadge(".gitignore", false).brand, "git");
  assert.equal(F.fileBadge("vite.config.ts", false).brand, "vite");
  assert.equal(F.fileBadge(".prettierrc.json", false).brand, "prettier");
  // Readable glyphs: dark on light brands.
  assert.equal(F.fileBadge("app.js", false).ink, "#202020");
  assert.equal(F.fileBadge("main.c", false).ink, "#202020");
  assert.equal(F.fileBadge("main.rs", false).ink, "#ffffff");
  const brands = path.join(import.meta.dirname, "..", "mods", "herdrmon", "icons", "brands");
  for (const slug of Object.keys(F.BRANDS)) assert.ok(fs.existsSync(path.join(brands, `${slug}.svg`)), `missing logo ${slug}`);
  assert.match(fs.readFileSync(path.join(brands, "README.md"), "utf8"), /Simple Icons.*v16\.36\.0[\s\S]*CC0 1\.0/);
});

test("Files & Changes style picks Herdr's panels or the Bag blocks, and the Bag role is wired", async () => {
  const P = await import(pathToFileURL(panelsModule));
  assert.deepEqual(P.PANEL_STYLES.map(({ key }) => key), ["classic", "bag-list", "bag"]);
  for (const raw of [undefined, null, "", "Bag", 3]) assert.equal(P.readPanelStyle(raw), "bag", "the Bag is the default");
  assert.equal(P.panelChildId("files", "classic"), "utility-files");
  assert.equal(P.panelChildId("changes", "classic"), "utility-changes");
  assert.equal(P.panelChildId("changes", undefined), "utility-bag-changes");
  assert.equal(P.panelChildId("files", "bag-list"), "utility-bag-files");
  assert.equal(P.panelChildId("changes", "bag"), "utility-bag-changes");
  assert.equal(P.panelChildId("nope", "bag"), null);
  const src = (name) => fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", name), "utf8");
  assert.match(src("bar.js"), /child: panelChildId\(choice, shared\(PANEL_STYLE_KEY\)\)/);
  assert.doesNotMatch(src("bar.js"), /PANEL_IDS\[choice\]/);
  assert.match(src("options.js"), /hm-opt-panel-style-\$\{style\.key\}/);
  const options = src("options.js");
  assert.ok(options.indexOf('"hm-opt-panel-shortcuts"') < options.indexOf('"hm-opt-panel-style"'), "the style sits right below Top-bar panels");
  assert.match(options, /\.\.\.\(panelShortcuts\.files \|\| panelShortcuts\.changes \? \[\s*separator\(\),\s*row\("hm-opt-panel-style"/,
    "hidden until a top-bar panel is enabled");
  assert.match(src("main.js"), /bag: Bag \}/);
  const bag = src("bag.js");
  assert.match(bag, /Apache\s*(?:\/\/\s*)?License 2\.0, see LICENSE-herdr-mods\.txt/, "derived from Herdr's files/changes mods: keep the notice");
  assert.ok(fs.existsSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "LICENSE-herdr-mods.txt")));
  assert.match(bag, /export const CHANGE_ITEMS = Object\.freeze\(\{ M: "potion", A: "poke_ball", D: "escape_rope", U: "full_heal" \}\)/);
  assert.match(bag, /if \(checking\(\)\) return;/, "check runs build no inputs or timers");
});

test("Files / Changes fullscreen shares the height half and half with the terminals, then restores the layout", () => {
  const kit = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "kit.js"), "utf8");
  const body = kit.match(/export function setPanelFull\(on\) \{[\s\S]*?\n\}\n/)[0].replace(/^export /, "");
  const make = (shown, px = 512) => {
    const store = new Map(), commands = [];
    const env = {
      PANEL_FULL_KEY: "herdrmon.panelFull", shared: (k) => store.get(k), setShared: (k, v) => store.set(k, v),
      blockShown: (id) => shown[id] !== false, layout: () => ({}), findLayoutNode: () => ({ size: { px } }),
      run: (name, args) => { commands.push([name, args]); if (name === "layout.hide") shown[args.id] = false; if (name === "layout.show") shown[args.id] = true; },
    };
    // Values made inside the VM have its own prototypes: compare them as plain JSON.
    return { setPanelFull: runInNewContext(`${body}; setPanelFull`, env), store, shown,
      get commands() { return JSON.parse(JSON.stringify(commands)); } };
  };
  const f = make({ arena: true, world: true, "utility-panel": true });
  f.setPanelFull(true);
  assert.deepEqual(JSON.parse(JSON.stringify(f.store.get("herdrmon.panelFull"))), { world: true, px: 512 });
  assert.deepEqual(f.commands, [["layout.hide", { id: "world" }], ["layout.resize", { id: "utility-panel", weight: 1 }],
    ["layout.resize", { id: "arena", weight: 1 }]]);
  assert.equal(f.shown.arena, true, "the terminal panes stay beside the panel");
  f.setPanelFull(true);
  assert.equal(f.commands.length, 3, "already full: no second snapshot");
  f.setPanelFull(false);
  assert.equal(f.store.get("herdrmon.panelFull"), null);
  assert.deepEqual(f.commands.slice(3), [["layout.resize", { id: "utility-panel", px: 512 }], ["layout.show", { id: "world" }]]);
  const max = make({ arena: true, world: false, "utility-panel": true }, NaN);
  max.setPanelFull(true);
  max.setPanelFull(false);
  assert.equal(max.shown.world, false, "a hidden overworld (Max panes) stays hidden");
  assert.deepEqual(max.commands.at(-1), ["layout.resize", { id: "utility-panel", px: 368 }]);
  const closed = make({ "utility-panel": false });
  closed.setPanelFull(true);
  assert.deepEqual(closed.commands, [], "nothing to enlarge without an open panel");
  assert.match(kit, /export function setPaneMode\(mode\) \{\n  setPanelFull\(false\);/);
  const keys = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "KEYS.json"), "utf8"));
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-enter"], "herdrmon.panel_full");
});

test("canonical and legacy layouts expose the hidden utility stack and matching panel keys", () => {
  const root = path.join(import.meta.dirname, "..");
  const canonical = JSON.parse(fs.readFileSync(path.join(root, "layouts", "herdrmon.json"), "utf8"));
  const legacy = JSON.parse(fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "utf8"));
  const node = (rootNode, id) => rootNode.id === id
    ? rootNode
    : (rootNode.children ?? []).map((child) => node(child, id)).find(Boolean);
  const panel = node(canonical, "utility-panel");
  assert.equal(panel.hidden, true);
  assert.equal(panel.min, 280);
  assert.equal(panel.max, 900);
  const stack = node(canonical, "utility-stack");
  assert.deepEqual(stack.children.map((child) => child.id), ["utility-files", "utility-changes", "utility-bag-files", "utility-bag-changes"]);
  assert.equal(node(canonical, "utility-files").content.mod, "files");
  assert.equal(node(canonical, "utility-changes").content.mod, "changes");
  for (const pocket of ["files", "changes"]) {
    assert.deepEqual(node(canonical, `utility-bag-${pocket}`).content, { mod: "herdrmon", props: { role: "bag", pocket, edition: "emerald" } });
  }
  assert.deepEqual({ ...canonical, preview: undefined }, { ...legacy, preview: undefined });

  const keys = JSON.parse(fs.readFileSync(path.join(root, "KEYS.json"), "utf8"));
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-1"], "herdrmon.files");
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-2"], "herdrmon.changes");
  assert.equal(keys["layout:herdrmon"]["ctrl-shift-3"], undefined);
  assert.deepEqual(keys["layout:herdrmon"], keys["layout:Herdrmon-Emerald"]);
});

test("Emerald declares its scene maps, one per Hoenn Gym, and derives exact sparse paths from upstream metadata", async () => {
  const root = path.join(import.meta.dirname, "..");
  const runtime = await import(pathToFileURL(path.join(root, "mods", "herdrmon", "editions", "emerald.js")));
  const tooling = await import(pathToFileURL(path.join(root, "tools", "editions", "emerald.mjs")));
  const locations = runtime.default.locations;
  const gyms = ["gym", "gym_petalburg", "gym_dewford", "gym_mauville", "gym_lavaridge", "gym_fortree", "gym_mossdeep", "gym_sootopolis"];
  const arenas = ["arena", "arena_dome", "arena_factory", "arena_tower"];
  for (const key of arenas) {
    const zones = locations.find((location) => location.key === key).scene.zones;
    assert.deepEqual(Object.keys(zones).sort(), ["focused", "neutral", "opposing", "player"], key);
  }
  assert.deepEqual(locations.map((location) => location.key), ["route117", ...gyms, "center", "house", "lab", "mart", ...arenas, "legends"]);
  assert.deepEqual(locations.filter((location) => location.interior).map((location) => location.key), [...gyms, "center", "house", "lab", "mart", ...arenas]);
  assert.deepEqual(locations.filter((location) => location.compact).map((location) => location.key), [...gyms, "center", "house", "lab", "mart", ...arenas, "legends"]);
  // Every town with a leader owns its Gym, and that Gym's leader is the town's.
  for (const town of runtime.default.towns.filter((t) => t.leader)) {
    const gym = locations.find((location) => location.scene?.kind === "gym" && location.town === town.key);
    assert.equal(gym?.leader, town.leader, town.key);
  }
  for (const key of gyms) {
    const gym = locations.find((location) => location.key === key);
    assert.ok(gym.leader && gym.scene.choreography, key);
    assert.deepEqual(Object.keys(gym.scene.anchors).filter((name) => name !== "coLeader"), ["leader", "player", "partner", "entrance"], key);
    assert.ok(tooling.default.walkers[gym.leader], `${key} leader walker`);
  }
  assert.ok(tooling.default.walkers.liza, "Mossdeep's co-leader walker");
  const legendsLocation = locations.find((location) => location.key === "legends");
  assert.deepEqual(legendsLocation.scene.terrainAnchors.groudon, { terrain: "ground", at: [28, 44] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.observer, { terrain: "water", at: [31, 40] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.rayquaza, { terrain: "air", at: [31, 41] });
  assert.deepEqual(legendsLocation.scene.terrainAnchors.kyogre, { terrain: "water", at: [34, 42] });
  assert.deepEqual(legendsLocation.scene.visualOffsets.kyogre, [0, 64]);
  const layouts = [...runtime.default.towns, ...locations].map((entry, i) => ({
    id: entry.layout,
    blockdata_filepath: `data/layouts/Exact_${i}/map.bin`,
    border_filepath: `data/layouts/Exact_${i}/border.bin`,
  }));
  const paths = tooling.sparseMapPaths(layouts, runtime.default);
  for (let i = 0; i < layouts.length; i++) assert.ok(paths.includes(`/data/layouts/Exact_${i}/`));
  assert.ok(tooling.default.decomp.paths.includes("/data/tilesets/primary/building/"));
  const manifest = {
    towns: Object.fromEntries(runtime.default.towns.map(({ key }) => [key, { walk: [[1, 1, 0]] }])),
    locations: Object.fromEntries(locations.map(({ key }) => [key, { walk: [[1, 1, 0]] }])),
  };
  assert.equal(tooling.assertRequiredMapWalks(manifest, runtime.default), true);
  manifest.locations.gym.walk = [];
  assert.throws(() => tooling.assertRequiredMapWalks(manifest, runtime.default), /locations\.gym/);

  const strictEdition = {
    towns: [],
    locations: [{
      key: "fixture",
      scene: {
        kind: "fixture",
        anchors: { actor: [0, 0] },
        terrainAnchors: { swimmer: { terrain: "water", at: [1, 0] } },
        zones: { cast: { min: 1 } },
        effects: { glow: { base: "actor" } },
      },
    }],
  };
  const strictManifest = {
    sceneVer: 5,
    towns: {},
    locations: {
      fixture: {
        walk: [[1, 1, 0]],
        water: [[2, 1]],
        scene: {
          kind: "fixture",
          anchors: { actor: { x: 1, y: 1 } },
          terrainAnchors: { swimmer: { x: 2, y: 1, terrain: "water" } },
          zones: { cast: [{ x: 1, y: 1 }] },
          effects: { glow: { base: { x: 1, y: 1 } } },
        },
      },
    },
  };
  assert.equal(tooling.assertRequiredMapWalks(strictManifest, strictEdition), true);
  strictManifest.locations.fixture.water = [];
  assert.throws(() => tooling.assertRequiredMapWalks(strictManifest, strictEdition), /not water/);
  strictManifest.locations.fixture.water = [[2, 1]];
  delete strictManifest.locations.fixture.scene.anchors.actor;
  assert.throws(() => tooling.assertRequiredMapWalks(strictManifest, strictEdition), /anchor missing/);
});

test("Sanctuary background work and screenshot fixtures have explicit privacy guards", () => {
  const root = path.join(import.meta.dirname, "..");
  const sanctuary = fs.readFileSync(path.join(root, "mods", "herdrmon", "sanctuary.js"), "utf8");
  assert.match(sanctuary, /surfaceVisible\(\)/);
  assert.match(sanctuary, /this\.demo \|\| checking\(\)/);
  assert.match(sanctuary, /"--lines", "160"/);
  const screenshots = fs.readFileSync(path.join(root, "tools", "screenshots.sh"), "utf8");
  assert.match(screenshots, /FIXTURE_DIR=\$\(mktemp -d/);
  assert.match(screenshots, /git -C "\$FIXTURE_DIR" init/);
  assert.match(screenshots, /config core\.hooksPath \/dev\/null/);
  assert.match(screenshots, /space\.new .*\$FIXTURE_DIR/);
  assert.doesNotMatch(screenshots, /space\.new .*\$REPO/);
  assert.match(screenshots, /p\.demoScene = scene/);
  assert.match(screenshots, /p\.demoCapture = true/);
  assert.match(screenshots, /herdrmon\.capture_rayquaza:/);
  assert.doesNotMatch(screenshots, /herdr-app do herdrmon\.(?:rayquaza|frame)\b/);
  assert.match(screenshots, /docs\/scenes\.gif/);
  assert.match(screenshots, /LAYOUT_BACKUP_DIR/);
  assert.match(screenshots, /session\.sh/);
  assert.doesNotMatch(screenshots, /hc send "\$term" 'clear/);
  assert.doesNotMatch(screenshots, /hc label/);
});

test("Herdrmon settings and keys expose concise, meaningful groups", async () => {
  const root = path.join(import.meta.dirname, "..");
  assert.equal(fs.existsSync(settingsModelModule), true, "settings-model.js must define testable settings navigation");
  const model = await import(pathToFileURL(settingsModelModule));
  assert.deepEqual(model.OPTION_SECTIONS.map(({ id }) => id), ["look", "work", "sound", "tools"]);
  assert.deepEqual(model.OPTION_SECTIONS.map(({ label }) => label), ["LOOK", "WORK", "SOUND", "TOOLS"]);
  assert.equal(new Set(model.OPTION_SECTIONS.map(({ species }) => species)).size, model.OPTION_SECTIONS.length);
  assert.deepEqual(model.KEY_GROUPS.map(({ id }) => id), ["navigation", "world", "music", "settings"]);
  assert.equal(model.KEY_GROUPS.every(({ entries }) => entries.length >= 5), true);
  assert.deepEqual(model.EMULATOR_KEY_GROUPS.map(({ id }) => id), ["movement", "actions", "system"]);

  const optionsSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "options.js"), "utf8");
  const keysSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "keys.js"), "utf8");
  const barSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "bar.js"), "utf8");
  const partySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "party.js"), "utf8");
  assert.match(optionsSource, /"HERDRMON SETTINGS"/);
  assert.match(optionsSource, /OPTION_SECTIONS/);
  assert.match(keysSource, /KEY_GROUPS/);
  assert.match(keysSource, /EMULATOR_KEY_GROUPS/);
  assert.match(barSource, /role: "keys"[\s\S]*kind: "dialog"[\s\S]*width: 900[\s\S]*height: 640/);
  assert.match(optionsSource, /"Top-bar panels"/);
  assert.match(optionsSource, /"Rayquaza after work"/);
  assert.match(barSource, /planBarTabs\(/);
  assert.match(barSource, /hm-tabs[\s\S]*overflow_hidden\(\)/);
  assert.match(barSource, /hm-tabs-row[\s\S]*hm-tabs-more[\s\S]*hm-tab-new/);
  assert.doesNotMatch(barSource, /hm-panel-git|c === "git"/);
  assert.match(optionsSource, /text_color\(active \? P\.line : P\.paper\)/);
  assert.match(partySource, /actionBtn\("hm-sp-fly"/);
  assert.match(partySource, /actionBtn\("hm-sp-new"/);
  assert.match(partySource, /actionBtn[\s\S]*text_color\(P\.line\)/);
});

test("parseRevParse detects main checkout vs linked worktree", () => {
  const main = S.parseRevParse("/Users/a/repo\n/Users/a/repo/.git\nmain\n");
  assert.deepEqual(main, { top: "/Users/a/repo", common: "/Users/a/repo/.git", name: "repo", linked: false, branch: "main" });

  const wt = S.parseRevParse("/Users/a/.herdr/worktrees/feat-x\n/Users/a/repo/.git\nfeat/x\n");
  assert.deepEqual(wt, { top: "/Users/a/.herdr/worktrees/feat-x", common: "/Users/a/repo/.git", name: "repo", linked: true, branch: "feat/x" });
});

test("parseStatus and gitState expose detailed, non-color-only Git status", () => {
  const out = [
    "# branch.head feat/fly",
    "# branch.upstream origin/feat/fly",
    "# branch.ab +2 -3",
    "1 M. N... 100644 100644 100644 a b staged.js",
    "1 .M N... 100644 100644 100644 a b modified.js",
    "2 R. N... 100644 100644 100644 a b R100 renamed.js\told.js",
    "u UU N... 100644 100644 100644 100644 a b c conflict.js",
    "? untracked.txt",
  ].join("\n");
  assert.deepEqual(S.parseStatus(out), {
    branch: "feat/fly",
    upstream: "origin/feat/fly",
    ahead: 2,
    behind: 3,
    dirty: 5,
    staged: 2,
    modified: 1,
    untracked: 1,
    conflicts: 1,
    clean: false,
  });
  const status = S.gitState({ ...S.parseStatus(out), top: "/repo", checkedAt: 900 }, { now: 1000 });
  assert.equal(status.kind, "conflict");
  assert.match(status.text, /^!1/);
  assert.match(status.detail, /Conflicts 1 · Staged 2 · Modified 1 · Untracked 1/);
  assert.equal(S.gitState(null, { known: false }), null);
  assert.equal(S.gitState(null, { known: true }), null);
  assert.equal(S.gitState({ top: "/repo", branch: "main", dirty: 0, ahead: 0, behind: 0, checkedAt: 0 }), null);
  const stale = S.gitState({ top: "/repo", branch: "feat/x", dirty: 2, ahead: 1, behind: 0, checkedAt: 100 }, { now: 120_000 });
  assert.equal(stale.kind, "dirty");
  assert.equal(stale.text, "●2 ↑1");
  assert.equal(stale.stale, true);
  assert.match(stale.detail, /refreshing…/);
  assert.equal(S.gitState({ dirty: 0, ahead: 0, behind: 0, checkedAt: 1 }, { now: 2 }).text, "✓");
});

test("git cache hints are rev-validated and failed probes use bounded retry windows", () => {
  const cachedRepo = { top: "/repo", branch: "feat/cache", checkedAt: 100 };
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 0,
    statusCheckedAt: 100,
    now: 1000,
  }), { revDue: true, statusDue: false }, "cached aliases must be rev-validated once per process");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: null,
    revCheckedAt: 1000,
    now: 61_001,
  }), { revDue: true, statusDue: false }, "cached non-repositories must be retried");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 900,
    statusCheckedAt: 100,
    statusRetryAt: 2000,
    now: 1500,
    allowStaleStatus: true,
  }), { revDue: false, statusDue: false }, "status failures must respect retry backoff");
  assert.deepEqual(S.gitProbeDue({
    hasRecord: true,
    record: cachedRepo,
    revCheckedAt: 900,
    statusCheckedAt: 100,
    now: 61_001,
    allowStaleStatus: true,
  }), { revDue: false, statusDue: true }, "visible stale status must refresh");
});

test("nestSpaces groups linked worktrees under main checkout and uses ghost when 2+ without main", () => {
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const rows = [
    { i: 0, w: { id: "s1", name: "repo", active: false, status: "idle", tabs: [] }, g: { repo, name: "repo", linked: false } },
    { i: 1, w: { id: "s2", name: "other", active: false, status: null, tabs: [] }, g: null },
    { i: 2, w: { id: "s3", name: "feat-x", active: true, status: "working", tabs: [] }, g: { repo, name: "repo", linked: true } },
  ];
  const nested = S.nestSpaces(rows);
  assert.deepEqual(nested.map((r) => [r.w.id, r.tree]), [["s1", null], ["s3", "└─"], ["s2", null]]);

  const collapsed = S.collapseRows(nested, new Set([S.memberKey(nested[0])]));
  assert.equal(collapsed.length, 2);
  assert.equal(collapsed[0].shut, true);
  assert.equal(collapsed[0].hidden, 1);
  assert.equal(collapsed[0].hiddenStatus, "working");
  assert.equal(collapsed[0].holdsActive, true);

  const orphanTwo = S.nestSpaces([rows[2], { ...rows[2], i: 3, w: { ...rows[2].w, id: "s4", name: "feat-y", active: false } }]);
  assert.equal(orphanTwo[0].ghost, true);
  assert.equal(orphanTwo[1].tree, "├─");
  assert.equal(orphanTwo[2].tree, "└─");
});

test("placeText omits trunk branches and duplicate names", () => {
  assert.equal(S.placeText({ name: "herdrmon", repo: "herdrmon", branch: "main", tree: null }).tail, "");
  assert.equal(S.placeText({ name: "feat-fly", repo: "herdrmon", branch: "feat/fly", tree: "└─" }).tail, "feat/fly");
  assert.equal(S.placeText({ name: "work", repo: "herdrmon", branch: "feat/fly", tree: null }).tail, "herdrmon · feat/fly");
});

test("parsePr and gymBadge map PR states to Gym badges", () => {
  const passing = S.parsePr({ number: 12, title: "Fly picker", state: "OPEN", isDraft: false, url: "https://github.com/o/r/pull/12", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }], reviewDecision: "APPROVED" });
  assert.equal(S.gymBadge(passing).text, "✓#12");
  assert.equal(S.gymBadge(passing).tone, "pass");
  const merged = S.parsePr({ number: 9, state: "MERGED", url: "https://github.com/o/r/pull/9" });
  assert.equal(S.gymBadge(merged).text, "★#9");
  assert.equal(S.gymBadge(merged).tone, "merged");
  const closed = S.parsePr({ number: 7, state: "CLOSED", url: "https://github.com/o/r/pull/7" });
  assert.equal(S.gymBadge(closed).text, "#7");
  assert.equal(S.gymBadge(closed).tone, "closed");
  const draft = S.parsePr({ number: 16, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/16", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
  assert.equal(S.gymBadge(draft).text, "#16");
  assert.equal(S.gymBadge(draft).tone, "draft");
  const draftFail = S.parsePr({ number: 17, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/17", statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] });
  assert.equal(S.gymBadge(draftFail).text, "✕#17");
  assert.equal(S.gymBadge(draftFail).tone, "draft");
});

test("assignTowns keeps existing towns stable, inherits repo town for worktrees, and frees closed towns", () => {
  const townList = [{ key: "littleroot", name: "LITTLEROOT" }, { key: "oldale", name: "OLDALE" }, { key: "petalburg", name: "PETALBURG" }];
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const sp = [
    { id: "a", name: "a" },
    { id: "b", name: "b" },
    { id: "wt", name: "wt" },
  ];
  const gitOf = (s) => (s.id === "a" ? { repo, linked: false } : s.id === "wt" ? { repo, linked: true } : null);
  const first = S.assignTowns(townList, sp, {}, gitOf);
  assert.equal(first.towns.a.key, "littleroot");
  assert.equal(first.towns.b.key, "oldale");
  assert.equal(first.towns.wt.key, "littleroot");
  assert.equal(first.towns.wt.linked, true);

  // Close 'b', keep 'a' and 'wt', add 'c' -> 'c' reuses freed 'oldale', 'a' stays 'littleroot'.
  const next = S.assignTowns(townList, [sp[0], sp[2], { id: "c", name: "c" }], first.known, gitOf, { prune: true });
  assert.equal(next.towns.a.key, "littleroot");
  assert.equal(next.towns.c.key, "oldale");
});

test("filterBlocks keeps parent if child worktree matches", () => {
  const blocks = [
    [{ w: { id: "s1", name: "repo" }, g: { name: "repo", branch: "main" } }, { w: { id: "s2", name: "fix-auth" }, g: { name: "repo", branch: "fix/auth" }, route: "Route 104" }],
  ];
  const hit = S.filterBlocks(blocks, "auth", () => ({ name: "PETALBURG" }), () => null);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].length, 2);
  assert.equal(hit[0][1].w.id, "s2");
});

test("sortBlocks keeps pinned first and sorts by manual, recent, name, and status", () => {
  const blocks = [
    [{ i: 0, w: { id: "a", name: "zebra", status: "idle", tabs: [{ changed_at: 100 }] } }],
    [
      { i: 1, w: { id: "b", name: "alpha", status: "working", tabs: [{ changed_at: 300 }] } },
      { i: 2, tree: "├─", w: { id: "b2", name: "wt-zeta", status: "idle", tabs: [{ changed_at: 50 }] } },
      { i: 3, tree: "└─", w: { id: "b1", name: "wt-alpha", status: "blocked", tabs: [{ changed_at: 400 }] } },
    ],
    [{ i: 4, w: { id: "c", name: "mid", status: "blocked", tabs: [{ changed_at: 200 }] } }],
  ];

  // Manual with pinned 'a' -> 'a' moves first, others stay in index order
  const manual = S.sortBlocks(blocks, { sort: "manual", pinned: ["a"] });
  assert.deepEqual(manual.map((b) => b[0].w.id), ["a", "b", "c"]);

  // Name -> pinned 'a' first, then 'b' ("alpha") before 'c' ("mid"), and kids sorted alphabetically with updated tree glyphs
  const byName = S.sortBlocks(blocks, { sort: "name", pinned: ["a"] });
  assert.deepEqual(byName.map((b) => b[0].w.id), ["a", "b", "c"]);
  assert.deepEqual(byName[1].slice(1).map((k) => [k.w.id, k.tree]), [["b1", "├─"], ["b2", "└─"]]);

  // Recent -> activeId wins, then recent/changed_at descending
  const byRecent = S.sortBlocks(blocks, { sort: "recent", recent: { c: 1000 }, activeId: "a" });
  assert.deepEqual(byRecent.map((b) => b[0].w.id), ["a", "c", "b"]);

  // Status -> blocked blocks ('b' has blocked kid 'b1', 'c' is blocked) ahead of idle 'a'
  const byStatus = S.sortBlocks(blocks, { sort: "status", recent: { c: 500 } });
  assert.deepEqual(byStatus.map((b) => b[0].w.id), ["c", "b", "a"]);
});

test("sortBlocks keeps Pokemons sanctuary space above pinned and unpinned spaces", () => {
  const blocks = [
    [{ i: 0, w: { id: "s1", name: "alpha", named: true, machine: null, status: "blocked", tabs: [] } }],
    [{ i: 1, w: { id: "s2", name: "zeta", named: true, machine: null, status: "idle", tabs: [] } }],
    [{ i: 2, w: { id: "pk", name: "Pokemons", named: true, machine: null, status: "idle", tabs: [] } }],
  ];
  assert.equal(S.isSanctuarySpace(blocks[2][0]), true);
  assert.equal(S.sanctuarySpace(blocks.map((b) => b[0].w))?.id, "pk");
  for (const sort of ["manual", "recent", "name", "status"]) {
    const out = S.sortBlocks(blocks, { sort, pinned: ["s2"] });
    assert.deepEqual(out.map((b) => b[0].w.id), ["pk", "s2", "s1"]);
  }
});

test("isShiny is deterministic, respects odds bounds, and hits roughly 1/N", () => {
  assert.equal(SHINY_ODDS, 128);
  assert.equal(isShiny("agent-1", 0), false);
  assert.equal(isShiny("agent-1", -5), false);
  assert.equal(isShiny("agent-1", 1), true);
  assert.equal(isShiny("agent-xyz", 128), isShiny("agent-xyz", 128));

  let hits = 0;
  for (let i = 0; i < 6400; i++) if (isShiny(`sample-${i}`, 128)) hits++;
  assert.ok(hits >= 25 && hits <= 85, `expected ~50 shinies out of 6400, got ${hits}`);
});

test("parseTimestamp and parseTracksFile handle YouTube chapter formats", () => {
  assert.equal(parseTimestamp("0:00"), 0);
  assert.equal(parseTimestamp("2:15"), 135);
  assert.equal(parseTimestamp("1:02:03"), 3723);
  assert.equal(parseTimestamp("0:75"), null);

  const parsed = parseTracksFile([
    "# comment",
    "0:00 Title Screen",
    "2. 2:15 - Littleroot Town",
    "[4:30] Route 101",
    "Petalburg City 1:05:10",
  ].join("\n"));
  assert.deepEqual(parsed, [
    [0, "Title Screen"],
    [135, "Littleroot Town"],
    [270, "Route 101"],
    [3910, "Petalburg City"],
  ]);
});

test("matchTrackFiles uses strict numbers first, then exact/unambiguous fuzzy names, and reports unmatched", () => {
  const tracklist = [
    [0, "Title Screen"],
    [50, "Littleroot Town"],
    [100, "Route 101"],
    [150, "Petalburg City"],
    [200, "Wild Battle"],
  ];
  const files = [
    "/music/001 Intro Override.mp3",
    "/music/Littleroot Town.flac",
    "/music/Route 101.m4a",
    "/music/Battle Wild.wav",
    "/music/bonus_mystery_track.mp3",
  ];
  const res = matchTrackFiles(files, tracklist);
  assert.deepEqual(res.matched.map((m) => [m.n, m.how, m.base]), [
    [1, "number", "001 Intro Override.mp3"],
    [2, "exact", "Littleroot Town.flac"],
    [3, "exact", "Route 101.m4a"],
    [5, "fuzzy", "Battle Wild.wav"],
  ]);
  assert.deepEqual(res.unmatchedTracks.map((t) => t.n), [4]);
  assert.deepEqual(res.unmatchedFiles, ["bonus_mystery_track.mp3"]);
  assert.equal(parseAfinfoDuration("estimated duration: 142.385442 sec"), 142.385442);
});

test("lintWiki passes on the repository wiki with zero broken links or orphans", () => {
  const res = lintWiki();
  assert.equal(res.ok, true, res.errors.join("; "));
  assert.ok(res.pages.length >= 8);
});

test("transformWikiPage rewrites wiki and repo-relative links without touching code spans", () => {
  const src = "See [Roles](architecture-and-roles.md), [Home](index.md#pages), [Agents](../../AGENTS.md), and `[x](keep.md)`.";
  const out = transformWikiPage(src);
  assert.equal(
    out,
    "See [Roles](architecture-and-roles), [Home](Home#pages), [Agents](https://github.com/rbobillot/herdrmon/blob/main/AGENTS.md), and `[x](keep.md)`.",
  );
});

test("probeHeaderDuration reads WAV, AIFF, and FLAC headers without external tools", () => {
  // Minimal 2-second 44100 Hz 16-bit mono PCM WAV header
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + 176400, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(176400, 40);
  assert.equal(probeHeaderDuration(wav, ".wav"), 2);

  // Minimal 3-second 44100 Hz AIFF header
  const aiff = Buffer.alloc(38);
  aiff.write("FORM", 0, "ascii");
  aiff.writeUInt32BE(30, 4);
  aiff.write("AIFF", 8, "ascii");
  aiff.write("COMM", 12, "ascii");
  aiff.writeUInt32BE(18, 16);
  aiff.writeUInt16BE(1, 20);
  aiff.writeUInt32BE(44100 * 3, 22);
  aiff.writeUInt16BE(16, 26);
  // 44100 as 80-bit IEEE 754 extended BE: exp=0x400E, mantissa=0xAC44000000000000
  aiff.writeUInt16BE(0x400e, 28);
  aiff.writeUInt32BE(0xac440000, 30);
  aiff.writeUInt32BE(0, 34);
  assert.equal(probeHeaderDuration(aiff, ".aiff"), 3);

  // Minimal 4-second 44100 Hz FLAC STREAMINFO block
  const flac = Buffer.alloc(42);
  flac.write("fLaC", 0, "ascii");
  flac[4] = 0x80; // last metadata block, type 0 (STREAMINFO)
  flac[5] = 0; flac[6] = 0; flac[7] = 34;
  // bytes 8+10..8+17: 20-bit sampleRate (44100 = 0x0AC44), 3-bit ch, 5-bit bps, 36-bit totalSamples (176400 = 0x2B110)
  flac[18] = 0x0a; flac[19] = 0xc4; flac[20] = 0x40;
  flac.writeUInt32BE(44100 * 4, 21);
  assert.equal(probeHeaderDuration(flac, ".flac"), 4);
});

test("MOVES_BY_TYPE covers every Pokédex type with 1-3 attack animations", () => {
  const allTypes = new Set(Object.values(TYPES).flat());
  assert.equal(allTypes.size, 17);
  for (const t of allTypes) {
    const moves = MOVES_BY_TYPE[t];
    assert.ok(Array.isArray(moves) && moves.length >= 1 && moves.length <= 3, `expected 1-3 moves for ${t}`);
    for (const m of moves) {
      assert.ok(m.name && Array.isArray(m.layers) && m.layers.length >= 1, `invalid move ${m?.name} in ${t}`);
    }
  }
  const fire = pickAttack("charmander", false, "t1");
  assert.equal(fire.type, "fire");
  const custom = pickAttack("my-sprite", true, "t2");
  assert.equal(custom.type, "normal");
});

test("play.sh ranges slices and plays multiple consecutive tracks without clobbering source path", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-play-test-"));
  try {
    const src = path.join(tmpDir, "soundtrack.mp3");
    fs.writeFileSync(src, Buffer.from("AAAAABBBBBBBCCCCC"));
    const log = path.join(tmpDir, "played.log");
    const binDir = path.join(tmpDir, "bin");
    fs.mkdirSync(binDir);
    const mockAfplay = path.join(binDir, "afplay");
    fs.writeFileSync(mockAfplay, `#!/bin/sh\necho "$2:$(cat "$3")" >> "${log}"\n`, { mode: 0o755 });

    execFileSync("sh", ["mods/herdrmon/play.sh", "ranges", src, "0.5", "0", "5", "5", "12", "12", "17"], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
    });

    const played = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.deepEqual(played, ["0.5:AAAAA", "0.5:BBBBBBB", "0.5:CCCCC"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("extractLastAgentMessage parses Claude Code, Cursor Agent, and blocked prompts cleanly", () => {
  const claude = [
    "❯ let's just open an issue",
    "",
    "  Ran 1 shell command",
    "",
    "⏺ I opened the issue: [Issue #1](https://github.com/rbobillot/herdrmon/issues/1)",
    "",
    "  It records the CPU measurement and the plan.",
    "",
    "✻ Baked for 15s · done 1:24 AM",
    "",
    "※ recap: Old summary that should not override the real answer.",
    "  ⎿  Read mods/herdrmon/bar.js (88 lines)",
    "⏺ Compacted while idle, before the prompt cache expired · turn off in settings.json",
    "────────────────────────────────────────────────────────",
    "❯ simulate it",
    "────────────────────────────────────────────────────────",
    "  ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n");
  const claudeOut = extractLastAgentMessage(claude, { status: "done" });
  assert.equal(claudeOut, "I opened the issue: Issue #1\nIt records the CPU measurement and the plan.");

  const claudeBlocked = [
    "⏺ Ready to apply the patch.",
    "",
    "Do you want to proceed with editing world.js?",
    "❯ 1. Yes",
    "  2. No",
  ].join("\n");
  assert.equal(extractLastAgentMessage(claudeBlocked, { status: "blocked" }), "Do you want to proceed with editing world.js?");

  const cursor = [
    "  $ hc ls --json",
    "    {\"terminals\": []}",
    "",
    "  Finished Update body and wait for tests",
    "",
    "  On the current head (fa3adf3a):",
    "  • Flyway applied all 22 migrations.",
    "  • Spans still arrive in stg Datadog.",
    "",
    "  My offer from the last message still stands: want me to post a note?",
    "",
    "  Explored available MCP tools cursor · AwaitShell",
    "  Waited for shell",
    " ⢁⠊ Running  85.3k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
    "  Gemini 4 Hydrogen · 25.1% · 2 files edited   Run Everything",
    "  ~/Perso/herdrmon · main",
  ].join("\n");
  const cursorOut = extractLastAgentMessage(cursor, { status: "working" });
  assert.equal(
    cursorOut,
    "On the current head (fa3adf3a):\n• Flyway applied all 22 migrations.\n• Spans still arrive in stg Datadog.\nMy offer from the last message still stands: want me to post a note?",
  );

  const truncated = formatSpeechSnippet("Alpha beta gamma delta epsilon zeta eta theta iota kappa", 30);
  assert.ok(truncated.length <= 30 && truncated.endsWith("…"));

  const workingToolOnly = [
    "  $ node --test tools/spaces.test.mjs",
    "    ✔ all passed",
    " ⠘⠤ Running  76.78k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
  ].join("\n");
  assert.equal(extractLastAgentMessage(workingToolOnly, { status: "working" }), "Running: node --test tools/spaces.test.mjs");
});

test("extractShellCommandResult tracks running output, exit codes, and prompt stripping", () => {
  const before = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯",
  ].join("\n");

  const running = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ sleep 2 && ls; echo \"[exit:$?]\"",
    "partial output",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, running, "sleep 2 && ls", { tagged: true, busy: true }),
    { finished: false, exitCode: null, output: "partial output" },
  );

  const ok = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, ok, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "hi" },
  );

  const fail = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ ls /nope; echo \"[exit:$?]\"",
    "ls: /nope: No such file or directory",
    "[exit:2]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, fail, "ls /nope", { tagged: true, busy: false }),
    { finished: true, exitCode: 2, output: "ls: /nope: No such file or directory" },
  );

  const repeatedBefore = [
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  const repeatedAfter = [
    repeatedBefore,
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi2",
    "[exit:1]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(repeatedBefore, repeatedAfter, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 1, output: "hi2" },
  );

  assert.deepEqual(
    extractShellCommandResult(before, [before, "~/herdrmon ❯ pwd", "/tmp", "~/herdrmon ❯"].join("\n"), "pwd", { tagged: false, busy: false }),
    { finished: true, exitCode: null, output: "/tmp" },
  );

  // Output containing the command string itself must not truncate earlier output lines.
  const echoSelfAfter = [
    before,
    "~/herdrmon ❯ test -d .; echo \"[exit:$?]\"",
    "before line",
    "test -d . mentioned in output",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, echoSelfAfter, "test -d .", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "before line\ntest -d . mentioned in output" },
  );
});

test("network policy is opt-in and fetch is direct, portable, and non-interactive", () => {
  assert.equal(networkEnabled(undefined), false);
  assert.equal(networkEnabled(false), false);
  assert.equal(networkEnabled(true), true);
  const args = gitFetchArgs();
  assert.equal(args.at(-2), "fetch");
  assert.equal(args.at(-1), "--quiet");
  assert.ok(args.includes("credential.interactive=never"));
  assert.ok(args.includes("core.askPass=herdrmon-no-interactive-askpass"));
  assert.ok(args.includes("core.sshCommand=ssh -o BatchMode=yes"));
  assert.equal(args.some((arg) => arg === "env" || arg.includes("direnv")), false);
  assert.equal(args.some((arg) => arg === "credential.helper="), false);
});

test("direct fetch policy keeps configured helpers and runs without a shell wrapper", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-fetch-test-"));
  try {
    const remote = path.join(root, "remote.git");
    const work = path.join(root, "work");
    execFileSync("git", ["init", "--bare", "--quiet", remote]);
    execFileSync("git", ["init", "--quiet", work]);
    execFileSync("git", ["-C", work, "remote", "add", "origin", remote]);
    execFileSync("git", gitFetchArgs(), { cwd: work });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("git cache retention preserves live keys and caps stale address churn", () => {
  const gitSource = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "git.js"), "utf8");
  assert.match(gitSource, /herdrmon\.git\.v2/);
  assert.match(gitSource, /LEGACY_CACHE_KEY = "herdrmon\.git\.v1"/);
  assert.match(gitSource, /aliases[\s\S]*prs[\s\S]*saveCache/);
  assert.match(gitSource, /prKeyFor\(g\)/);
  assert.match(gitSource, /if \(rev\.ok && this\.recordFor\(k\)\) this\.pendingStat\.add\(k\)/);
  const keys = Array.from({ length: 1000 }, (_, i) => `where-${i}`);
  const live = keys.slice(-12);
  const kept = retainedCacheKeys(keys, live);
  assert.equal(kept.size, GIT_CACHE_LIMIT);
  for (const key of live) assert.equal(kept.has(key), true);
  assert.equal(kept.has("where-0"), false);
  assert.equal(kept.has("where-999"), true);

  const allLive = keys.slice(-250);
  const keptLive = retainedCacheKeys(keys, allLive);
  assert.equal(keptLive.size, allLive.length);
  for (const key of allLive) assert.equal(keptLive.has(key), true);
});

test("resolveSpaceClick toggles an already-focused parent with worktrees on single click without double-toggling", () => {
  const first = S.resolveSpaceClick({
    id: "sp1",
    collapsible: true,
    shut: false,
    isFocused: true,
    clickCount: 1,
    nowMs: 1000,
    lastSingleToggle: null,
  });
  assert.deepEqual(first, { action: "toggle", recordSingleToggle: true });

  const doubleFollowUp = S.resolveSpaceClick({
    id: "sp1",
    collapsible: true,
    shut: true,
    isFocused: true,
    clickCount: 2,
    nowMs: 1180,
    lastSingleToggle: { id: "sp1", at: 1000 },
  });
  assert.deepEqual(doubleFollowUp, { action: "none", recordSingleToggle: false });

  const unfocusedFirst = S.resolveSpaceClick({
    id: "sp2",
    collapsible: true,
    shut: false,
    isFocused: false,
    clickCount: 1,
    nowMs: 1500,
    lastSingleToggle: { id: "sp1", at: 1000 },
  });
  assert.deepEqual(unfocusedFirst, { action: "select", recordSingleToggle: false });

  const unfocusedSecond = S.resolveSpaceClick({
    id: "sp2",
    collapsible: true,
    shut: false,
    isFocused: true,
    clickCount: 2,
    nowMs: 1650,
    lastSingleToggle: null,
  });
  assert.deepEqual(unfocusedSecond, { action: "toggle", recordSingleToggle: false });

  assert.deepEqual(
    S.resolveSpaceClick({ id: "sp3", collapsible: false, shut: false, isFocused: true, clickCount: 1 }),
    { action: "select", recordSingleToggle: false },
  );
  assert.deepEqual(
    S.resolveSpaceClick({ id: "g1", ghost: true, shut: true, isFocused: false, clickCount: 1 }),
    { action: "toggle", recordSingleToggle: false },
  );
});

test("overlay toggle closes open dialogs, keeps mouse_down_out popups closed, and re-opens on next click", async () => {
  const { createOverlayTracker } = await import(pathToFileURL(overlayToggleModule));
  let clock = 1000;
  let seq = 0;
  const openIds = [];
  const closedIds = [];
  let tracker;
  tracker = createOverlayTracker({
    now: () => clock,
    openOverlay: () => {
      const id = `ov-${++seq}`;
      openIds.push(id);
      tracker.register("options", id);
      return id;
    },
    closeOverlay: (id) => {
      closedIds.push(id);
      tracker.unregister("options", id);
    },
  });

  // First click opens Options.
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(tracker.isOpen("options"), true);

  // Popup case: mouse_down_out closes ov-1 just before trigger on_mouse_down runs, even if mouse_up is 700ms later.
  clock += 500;
  tracker.unregister("options", "ov-1");
  clock += 2;
  assert.equal(tracker.arm("options"), true);
  clock += 700;
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), false);
  assert.equal(openIds.length, 1);

  // Immediate next click re-opens Options cleanly.
  clock += 80;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 2);

  // Dialog case: still open at mouse_down -> arm closes ov-2, on_click stays closed, next click re-opens.
  clock += 300;
  assert.equal(tracker.arm("options"), true);
  assert.deepEqual(closedIds, ["ov-2"]);
  assert.equal(tracker.isOpen("options"), false);
  clock += 50;
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), false);
  clock += 50;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 3);

  // Clicking outside and waiting >100ms before clicking the trigger opens normally.
  clock += 200;
  tracker.unregister("options", "ov-3");
  clock += 150;
  assert.equal(tracker.arm("options"), false);
  assert.equal(tracker.toggle("options", () => ({ role: "options" })), true);
  assert.equal(openIds.length, 4);
});

test("planBarTabs switches to active-tab dropdown mode before tabs overflow and keeps + adjacent", async () => {
  const P = await import(pathToFileURL(panelsModule));
  const tabs = [
    { id: "t1", name: "alpha-task", active: false },
    { id: "t2", name: "beta-review", active: true },
    { id: "t3", name: "gamma-build", active: false },
    { id: "t4", name: "delta-tests", active: false },
    { id: "t5", name: "epsilon-docs", active: false },
  ];
  const titles = tabs.map((t) => t.name);
  const dots = tabs.map(() => "#58d080");

  // Generous width fits all tabs without dropdown.
  const wide = P.planBarTabs({ tabs, availW: 900, fontPx: 10, titles, dots });
  assert.equal(wide.dropdown, false);
  assert.equal(wide.visible.length, 5);
  assert.equal(wide.clipLen, 20);

  // Tighter width switches cleanly to dropdown mode: ONLY the active tab + dropdown + '+'.
  const narrow = P.planBarTabs({ tabs, availW: 480, fontPx: 10, titles, dots });
  assert.equal(narrow.dropdown, true);
  assert.deepEqual(narrow.visible.map((t) => t.id), ["t2"]);
  assert.equal(narrow.compactMore, false);

  // Very tight width compacts the dropdown button to count while keeping active tab clipped inside budget.
  const tight = P.planBarTabs({ tabs, availW: 210, fontPx: 10, titles, dots });
  assert.equal(tight.dropdown, true);
  assert.deepEqual(tight.visible.map((t) => t.id), ["t2"]);
  assert.equal(tight.compactMore, true);

  // Single tab never triggers dropdown mode.
  const single = P.planBarTabs({ tabs: [tabs[1]], availW: 260, fontPx: 10, titles: [titles[1]], dots: [dots[1]] });
  assert.equal(single.dropdown, false);
  assert.equal(single.visible.length, 1);

  // resolveTabDrop & resolveTabSlotDrop compute 1-based tab.move index, edge, and gap slot.
  assert.deepEqual(P.resolveTabDrop(tabs, "t1", "t3"), { id: "t1", index: 3, edge: "after", slot: 3 });
  assert.deepEqual(P.resolveTabDrop(tabs, "t4", "t2"), { id: "t4", index: 2, edge: "before", slot: 1 });
  assert.equal(P.resolveTabDrop(tabs, "t2", "t2"), null);
  assert.equal(P.resolveTabDrop(tabs, "missing", "t2"), null);

  assert.deepEqual(P.resolveTabSlotDrop(tabs, "t1", 3), { id: "t1", index: 3, slot: 3 });
  assert.deepEqual(P.resolveTabSlotDrop(tabs, "t4", 1), { id: "t4", index: 2, slot: 1 });
  assert.equal(P.resolveTabSlotDrop(tabs, "t2", 1), null);
  assert.equal(P.resolveTabSlotDrop(tabs, "t2", 2), null);
});

test("blocked-seen tracker clears blocked alerts on focus/refocus and updates space status without hiding background blocks", async () => {
  const { createBlockedSeenTracker } = await import(pathToFileURL(blockedSeenModule));
  const tracker = createBlockedSeenTracker();

  // Background agent is blocked: stays blocked for both agent and space.
  const bgAgents = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: true, seq: 2, since: 900 },
  ];
  const spaceList = [
    { id: "s1", status: "blocked" },
    { id: "s2", status: "working" },
  ];
  tracker.sync(bgAgents);
  assert.equal(tracker.effectiveAgentStatus(bgAgents[0]), "blocked");
  assert.deepEqual(
    tracker.effectiveSpaces(spaceList, bgAgents).map((s) => s.status),
    ["blocked", "working"],
  );

  // Focusing the blocked agent (or Ctrl-C while already focused) acknowledges that seq -> idle.
  const focusedBlocked = [
    { address: "t1", space: "s1", status: "blocked", focused: true, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: false, seq: 2, since: 900 },
  ];
  tracker.sync(focusedBlocked);
  assert.equal(tracker.effectiveAgentStatus(focusedBlocked[0]), "idle");
  assert.deepEqual(
    tracker.effectiveSpaces(spaceList, focusedBlocked).map((s) => s.status),
    ["idle", "working"],
  );

  // Switching away to another pane and refocusing keeps that seq acknowledged.
  const switchedAway = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 5, since: 1000 },
    { address: "t2", space: "s2", status: "working", focused: true, seq: 2, since: 900 },
  ];
  tracker.sync(switchedAway);
  assert.equal(tracker.effectiveAgentStatus(switchedAway[0]), "idle");
  assert.equal(tracker.effectiveSpaces(spaceList, switchedAway)[0].status, "idle");

  // A new blocked seq while unfocused alerts again.
  const newBlock = [
    { address: "t1", space: "s1", status: "blocked", focused: false, seq: 6, since: 2000 },
  ];
  tracker.sync(newBlock);
  assert.equal(tracker.effectiveAgentStatus(newBlock[0]), "blocked");
  assert.equal(tracker.effectiveSpaces([{ id: "s1", status: "blocked" }], newBlock)[0].status, "blocked");

  // Transitioning out of blocked resets tracking.
  tracker.sync([{ address: "t1", space: "s1", status: "working", focused: true, seq: 7, since: 3000 }]);
  tracker.sync([{ address: "t1", space: "s1", status: "blocked", focused: false, seq: 8, since: 4000 }]);
  assert.equal(tracker.effectiveAgentStatus({ address: "t1", space: "s1", status: "blocked", focused: false, seq: 8, since: 4000 }), "blocked");
});

test("Fly groups spaces under their town and a town click lands on an open space before a ghost", () => {
  const row = (id, extra = {}) => ({ w: { id, name: id, tabs: [1] }, ...extra });
  const petal = { key: "petalburg", name: "Petalburg City" }, rust = { key: "rustboro", name: "Rustboro City" };
  const town = { main: petal, w1: petal, w2: petal, solo: rust, wa: rust };
  const ghost = { ghost: true, first: "wa", w: { id: "ghost:repo", name: "repo", tabs: [] } };
  const blocks = [[row("main"), row("w1", { tree: "├─" }), row("w2", { tree: "└─" })], [row("solo")],
    [ghost, row("wa", { tree: "└─" })]];
  const groups = S.flyTownGroups(blocks, (id) => town[id]);
  assert.deepEqual(groups.map((g) => [g.town.key, g.rows.map((r) => r.w.id)]),
    [["petalburg", ["main", "w1", "w2"]], ["rustboro", ["solo", "ghost:repo", "wa"]]]);
  assert.equal(groups[0].target.w.id, "main", "the main checkout, not a worktree");
  assert.equal(S.flyTownGroups(blocks, (id) => town[id], { activeId: "w2" })[0].target.w.id, "w2", "the shown space first");
  assert.equal(S.townTarget([ghost, row("wa", { tree: "└─" })]).w.id, "wa", "an open worktree beats opening a ghost");
  assert.equal(S.townTarget([ghost]).ghost, true, "nothing open: the ghost, which Fly opens with a terminal");
  assert.equal(S.townTarget([]), null);
});

test("Fly map: town clicks fly, spaces fold out indented, and empty spaces get a terminal", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "fly.js"), "utf8");
  assert.match(source, /hm-fly-pin-\$\{t\.key\}[\s\S]*on_click\(\(\) => this\.flyTo\(group\.target\)\)/);
  assert.match(source, /this\.open = new Set\(\)/);
  assert.match(source, /hm-fly-row-\$\{w\.id\}`\)\.ml\(/);
  assert.match(source, /run\("space\.new", \{ folder: r\.w\.folder/);
  assert.match(source, /run\("tab\.new", \{ space: r\.w\.id, folder: r\.w\.folder, focus: true \}\)/);
  assert.doesNotMatch(source, /townFilter/);
});

test("Issue #87: Sootopolis Fly destination preserves ambient clear state and live Legends cardinality", async () => {
  const SC = await import(pathToFileURL(scenesModule));
  const root = path.join(import.meta.dirname, "..");

  // 1. Sootopolis is exposed as a first-class Fly destination regardless of spaces/agents.
  assert.equal(S.HOENN_MAP.destinations.sootopolis.locationKey, "legends");
  assert.equal(S.flyDestinations().length, 1);
  assert.equal(S.flyDestinations({ query: "sootopolis" }).length, 1);
  assert.equal(S.flyDestinations({ query: "petalburg" }).length, 0);
  assert.equal(S.flyDestinations({ townFilter: "sootopolis" }).length, 1);
  assert.equal(S.flyDestinations({ townFilter: "petalburg" }).length, 0);

  // 2. Ambient Fly visit with no valid interaction group uses clear weather and no staged legendaries.
  const plainCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, title: "implement feature", labels: {} },
  ];
  const ambient = SC.resolveWorldView({
    regionCast: plainCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(ambient.id, "sootopolis");
  assert.equal(ambient.locationKey, "legends");
  assert.equal(ambient.ambientSootopolis, true);
  assert.deepEqual(ambient.challengers, []);
  assert.deepEqual(ambient.arbitrators, []);
  const ambientWeather = SC.resolveWorldWeather({ kind: "drought", working: 3, blocked: 0, text: "Harsh sun" }, { ambientSootopolis: true });
  assert.equal(ambientWeather.kind, "clear");
  assert.equal(ambientWeather.allowed, false);

  // 3. Invalid cardinality (1 challenger + 1 arbitrator) never manufactures Legends choreography.
  const partialCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a2", space: "s2", status: "working", focused: false, labels: { "herdrmon.interaction": "arbitrate:x" } },
  ];
  const partialAmbient = SC.resolveWorldView({
    regionCast: partialCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(partialAmbient.ambientSootopolis, true);
  assert.equal(partialAmbient.id, "sootopolis");
  assert.equal(SC.resolveScene(partialCast, { focusedAddress: "a1" }).id, "town");

  // 4. Valid 2 challengers + 1 arbitrator preserves live Legends choreography even if flyDestination is set.
  const legendsCast = [
    { kind: "agent", address: "a1", space: "s1", status: "working", focused: true, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a2", space: "s2", status: "working", focused: false, labels: { "herdrmon.interaction": "challenge:x" } },
    { kind: "agent", address: "a3", space: "s3", status: "working", focused: false, labels: { "herdrmon.interaction": "arbitrate:x" } },
  ];
  const liveLegends = SC.resolveWorldView({
    regionCast: legendsCast,
    focusedAddress: "a1",
    spaceId: "s1",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(liveLegends.id, "legends");
  assert.equal(liveLegends.source, "interaction");
  assert.equal(liveLegends.ambientSootopolis, false);

  // 5. Switching to a different space does not carry over another space's Fly destination,
  // and flying between town and Sootopolis uses the normal trainer Fly transition.
  const otherSpace = SC.resolveWorldView({
    regionCast: plainCast,
    focusedAddress: "a1",
    spaceId: "s2",
    flyDestination: { kind: "sootopolis", spaceId: "s1" },
  });
  assert.equal(otherSpace.id, "town");
  assert.equal(otherSpace.ambientSootopolis, false);
  assert.equal(
    SC.sceneTransitionMode({ spaceId: "s1", mapKey: "petalburg", interior: false }, { spaceId: "s1", mapKey: "legends", interior: false }),
    "fly",
  );
  assert.equal(
    SC.sceneTransitionMode({ spaceId: "s1", mapKey: "legends", interior: false }, { spaceId: "s1", mapKey: "petalburg", interior: false }),
    "fly",
  );

  // 6. Fly UI & Party clear flyDestination when navigating back to a normal space.
  const flySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "fly.js"), "utf8");
  const partySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "party.js"), "utf8");
  assert.match(flySource, /hm-fly-pin-sootopolis/);
  assert.match(flySource, /hm-fly-row-\$\{dest\.key\}/);
  assert.match(flySource, /setShared\("herdrmon\.flyDestination", null\)/);
  assert.match(partySource, /setShared\("herdrmon\.flyDestination", null\)/);
});

test("Issue #87: Sootopolis settings demo runs deterministically, respects reduced motion, and isolates live state", async () => {
  const D = await import(pathToFileURL(demoScenesModule));
  const C = await import(pathToFileURL(sceneChoreographyModule));
  const S = await import(pathToFileURL(scenesModule));
  const root = path.join(import.meta.dirname, "..");

  // Animated timeline: duel (0..5039ms) -> Rayquaza clears sky (5040..7559ms) -> finished (>= 7560ms).
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 0, animated: true }), { active: true, phase: "duel", tick: 0, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 4600, animated: true }), { active: true, phase: "duel", tick: 10, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 5040, animated: true }), { active: true, phase: "ray", tick: 12, forceRay: true, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 7000, animated: true }), { active: true, phase: "ray", tick: 15, forceRay: true, finished: false });
  assert.equal(D.sootopolisDemoStage({ elapsedMs: 7560, animated: true }).finished, true);

  // Reduced-motion timeline: static duel -> static Rayquaza -> finished without loops/hops.
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 0, animated: false }), { active: true, phase: "duel", tick: 0, forceRay: false, finished: false });
  assert.deepEqual(D.sootopolisDemoStage({ elapsedMs: 2400, animated: false }), { active: true, phase: "ray", tick: 12, forceRay: true, finished: false });
  assert.equal(D.sootopolisDemoStage({ elapsedMs: 4800, animated: false }).finished, true);

  // Verify reduced-motion Rayquaza keyframe reveals Rayquaza and clears weather with motionActive=false.
  const legendsCast = [
    { kind: "agent", address: "a", space: "s1", status: "working", focused: true, species: "charmander", subs: [], labels: { "herdrmon.interaction": "challenge:demo" } },
    { kind: "agent", address: "b", space: "s2", status: "working", focused: false, species: "mudkip", subs: [], labels: { "herdrmon.interaction": "challenge:demo" } },
    { kind: "agent", address: "c", space: "s3", status: "working", focused: false, species: "bulbasaur", subs: [], labels: { "herdrmon.interaction": "arbitrate:demo" } },
  ];
  const legendsMap = {
    town: [0, 0, 40, 40],
    walk: [[1, 1]],
    ground: [[3, 10]],
    water: [[10, 5], [18, 10]],
    scene: {
      kind: "legends",
      choreography: true,
      allowEncounters: false,
      terrainAnchors: {
        groudon: { terrain: "ground", at: [3, 10] },
        observer: { terrain: "water", at: [10, 5] },
        rayquaza: { terrain: "air", at: [10, 10] },
        kyogre: { terrain: "water", at: [18, 10] },
      },
      unique: ["groudon", "rayquaza", "kyogre", "observer"],
      footprints: { groudon: [2, 2], rayquaza: [4, 4], kyogre: [2, 2] },
    },
  };
  const compiled = C.compileSceneGeometry(legendsMap, legendsMap.scene);
  const plan = C.planScene({ resolved: S.resolveScene(legendsCast, { focusedAddress: "a" }), map: { ...legendsMap, scene: compiled }, geometry: compiled, focusedPerson: legendsCast[0] });
  const staticRay = C.sceneFrame(plan, 12, false, { forceRay: true });
  assert.equal(staticRay.actors.find((a) => a.sprite === "rayquaza").hidden, false);
  assert.equal(staticRay.actors.find((a) => a.sprite === "groudon").hidden, true);
  assert.equal(staticRay.weather, null);
  assert.equal(staticRay.motionActive, false);

  // Settings UI exposes Play Sootopolis demo; World ignores stale startup tokens and isolates demo state.
  const optionsSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "options.js"), "utf8");
  const worldSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "world.js"), "utf8");
  assert.match(optionsSource, /hm-opt-sootopolis-demo[\s\S]*Play Sootopolis demo/);
  assert.match(worldSource, /ignoredDemoToken/);
  assert.match(worldSource, /sootopolisDemoGen/);
  assert.match(worldSource, /hm-sootopolis-demo-replay[\s\S]*hm-sootopolis-demo-exit/);
  assert.doesNotMatch(worldSource, /hc\(\["label"/);
});

test("PC Boxes fill 6 × 5 Boxes per group with Emerald's wallpapers, markings and edge-scrolling", () => {
  const M = PcModel;
  assert.equal(M.normalizeGlobalView("pc"), "pc");
  assert.equal(M.normalizeGlobalView("boxes"), "sanctuary");
  assert.deepEqual(M.GLOBAL_VIEWS.map(({ key }) => key), ["sanctuary", "pc"]);
  const agent = (i, extra = {}) => ({ address: `a${i}`, status: "working", townKey: "lavaridge", ...extra });
  const many = Array.from({ length: 31 }, (_, i) => agent(i, i === 3 ? { status: "blocked" } : {}));
  const ungrouped = M.pcBoxes([{ key: "all", label: "ALL POKéMON", people: many }], "none");
  assert.deepEqual(ungrouped.map(({ name, wallpaper, count, needs }) => [name, wallpaper, count, needs]),
    [["BOX 1", "forest", 30, 1], ["BOX 2", "city", 1, 0]]);
  assert.equal(ungrouped[0].slots.length, M.BOX_SLOTS);
  assert.equal(ungrouped[1].slots[1], null);
  const byTown = M.pcBoxes([{ key: "LAVARIDGE TOWN", label: "LAVARIDGE TOWN", people: many.slice(0, 2) },
    { key: "HOENN", label: "Hoenn", people: [agent(9, { townKey: null })] }], "town");
  assert.deepEqual(byTown.map(({ name, wallpaper }) => [name, wallpaper]), [["LAVARIDGE TOWN", "volcano"], ["HOENN", "city"]]);
  assert.equal(M.pcBoxes([], "none")[0].name, "BOX 1", "an empty PC still shows Box 1");
  assert.equal(M.DEFAULT_WALLPAPERS.length, 16);
  assert.deepEqual(M.pcMarks({ status: "blocked", shiny: true }).map(({ on }) => on), [false, true, false, true]);
  assert.deepEqual(M.pcMarks({ status: "error" }).map(({ on }) => on), [false, true, false, false]);
  assert.deepEqual(M.pcMove(0, "left", 3), { slot: 5, box: -1 });
  assert.deepEqual(M.pcMove(5, "right", 3), { slot: 0, box: 1 });
  assert.deepEqual(M.pcMove(11, "right", 1), { slot: 11, box: 0 }, "one Box: the hand stops at the edge");
  assert.deepEqual(M.pcMove(2, "up"), { slot: 2, box: 0 });
  assert.deepEqual(M.pcMove(26, "down"), { slot: 26, box: 0 });
  assert.deepEqual(M.pcMove(8, "down"), { slot: 14, box: 0 });
  assert.deepEqual(M.pcFind(ungrouped, "a30"), { box: 1, slot: 0 });
  assert.equal(M.pcFind(ungrouped, "nobody"), null);
});

test("PC renders the hand on the selected agent, and its menu replies to or opens that agent", () => {
  const nodes = new Map();
  const div = () => {
    const el = new Proxy({}, { get: (target, method) => {
      if (method in target) return target[method];
      if (method === "id") return (id) => { nodes.set(id, target); return el; };
      if (method === "when") return (ok, fn) => ok ? fn(el) : el;
      if (method === "child" || method === "children") return (...args) => { (target.kids ??= []).push(...args.flat()); return el; };
      return (...args) => { (target.styles ??= {})[method] = args; return el; };
    } });
    return el;
  };
  const code = runtimeSource("pc.js").replace(/^import [\s\S]*?;\n/gm, "").replace(/^export (?:default )?/gm, "");
  const closed = [];
  const { renderPC, pcKey } = runInNewContext(`${code}\n({ renderPC, pcKey })`, {
    ...PcModel, ...SanctuaryModel, div, image: div, P: {}, animOn: () => false, uiFont: () => "", uiSz: (n) => n,
    txt: (value) => div().child(value), copyText: (_id, value) => div().child(value), front: () => div(), icon: (_x, species) => div().child(species),
    closeOverlay: (id) => closed.push(id),
  });
  const people = Array.from({ length: 8 }, (_, i) => ({ address: `t${i}`, kind: "agent", status: i === 7 ? "blocked" : "working",
    species: "treecko", tabName: `job ${i}`, townKey: "rustboro" }));
  const acted = [];
  const view = { X: { dir: "", art: { pc: { wallpapers: { forest: { file: "pc/forest.png" } }, hand: { file: "pc/hand.png", frames: 4 } } } },
    demo: true, selected: "t7", speech: { t7: { text: "Which migration?" } }, surfaceVisible: () => true,
    select(address) { this.selected = address; }, cycleState() {},
    openReply: (person) => acted.push(["reply", person.address]),
    focusPerson: (person, opts) => acted.push(["open", person.address, opts.reopen]) };
  const cx = { notify() {}, stop_propagation() {} };
  const render = () => { nodes.clear(); return renderPC(view, { groups: [{ key: "all", label: "ALL", people }], grouping: "none",
    filtered: people, fullHerd: people, vw: 960, vh: 640 }); };
  const first = render();
  assert.equal(first.info, "BOX 1/1 · 8/8");
  assert.equal(view.pcSlot, 7, "the hand starts on the selected agent");
  assert.equal(JSON.stringify(view.speechTargets), JSON.stringify([{ address: "t7", status: "blocked" }]), "only the agent under the hand is read");
  assert.ok(nodes.has("hm-pc-hand") && nodes.has("hm-pc-slot-29") && nodes.has("hm-pc-preview"));
  assert.ok(!nodes.has("hm-pc-prev"), "no Box arrows with a single Box");
  pcKey(view, { key: "left" }, cx, {});
  assert.equal(view.selected, "t6");
  render();
  assert.equal(view.pcSlot, 6, "a moved hand stays put on the next render");
  pcKey(view, { key: "enter" }, cx, {});
  render();
  assert.ok(nodes.has("hm-pc-menu-reply") && nodes.has("hm-pc-menu-open-panes") && nodes.has("hm-pc-menu-cancel"));
  pcKey(view, { key: "down" }, cx, {});
  pcKey(view, { key: "enter" }, cx, {});
  assert.deepEqual(acted, [["open", "t6", true]]);
  assert.equal(view.pcMenu, null);
  pcKey(view, { key: "r" }, cx, {});
  assert.deepEqual(acted.at(-1), ["reply", "t6"]);
  pcKey(view, { key: "j" }, cx, {});
  render();
  assert.ok(nodes.has("hm-pc-menu-box-0"));
  pcKey(view, { key: "escape" }, cx, { overlay: "dialog" });
  assert.equal(view.pcMenu, null, "Esc closes the menu before the dialog");
  assert.deepEqual(closed, []);
  pcKey(view, { key: "escape" }, cx, { overlay: "dialog" });
  assert.deepEqual(closed, ["dialog"]);
});

test("the Global view setting switches the Sanctuary role to the PC and back", () => {
  const f = sanctuarySkyFixture();
  f.state.people = [{ address: "a", kind: "agent", status: "working", species: "treecko", space: "s" }];
  f.render();
  assert.ok(!f.nodes.has("hm-pc-jump"));
  f.sharedState.set(PcModel.GLOBAL_VIEW_KEY, "pc");
  f.render();
  assert.equal(f.view.view, "pc");
  assert.ok(f.nodes.has("hm-pc-jump") && f.nodes.has("hm-sanc-filter"));
  const realShared = f.sharedState;
  f.view.switchView({ notify() {} });
  assert.equal(realShared.get(PcModel.GLOBAL_VIEW_KEY), "sanctuary", "the header switch swaps back to the meadow");
  f.render();
  assert.ok(f.nodes.has("hm-view-switch") && !f.nodes.has("hm-pc-jump"));
  f.view.handleKey({ key: "v" }, { notify() {}, stop_propagation() {} }, "all", "none");
  assert.equal(realShared.get(PcModel.GLOBAL_VIEW_KEY), "pc", "V switches from the meadow to the PC");
  const demo = f.make({ demo: true });
  demo.view = "sanctuary";
  demo.switchView({ notify() {} });
  assert.equal(demo.demoView, "pc");
  assert.equal(realShared.get(PcModel.GLOBAL_VIEW_KEY), "pc", "a demo switch stays local");
  const options = runtimeSource("options.js");
  assert.match(options, /row\("hm-opt-global-view", "Global view"/);
  assert.match(runtimeSource("bar.js"), /Open the PC Boxes/);
});

test("Gym and Arena scenes pick a baked map: the town's own Gym, else a stable one per terminal or group", () => {
  const at = (kind) => (key, town) => ({ key, town, scene: { kind } });
  const gym = at("gym"), arena = at("arena");
  const locations = [gym("gym", "rustboro"), gym("gym_petalburg", "petalburg"), gym("gym_dewford", "dewford"),
    arena("arena"), arena("arena_dome"), arena("arena_factory"), { key: "center", scene: { kind: "center" } }];
  const pick = (kind, opts) => sceneLocationFor(locations, kind, opts)?.key ?? null;
  assert.equal(pick("gym", { town: "rustboro", seed: "t1" }), "gym");
  assert.equal(pick("gym", { town: "petalburg", seed: "t9" }), "gym_petalburg");
  const seeds = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  const gyms = new Set(seeds.map((seed) => pick("gym", { town: "littleroot", seed })));
  assert.ok(gyms.size > 1, "different terminals visit different Gyms");
  for (const key of gyms) assert.match(key, /^gym/);
  const arenas = new Set(seeds.map((seed) => pick("arena", { town: "rustboro", seed })));
  assert.ok(arenas.size > 1, "different groups battle in different rooms");
  for (const key of arenas) assert.match(key, /^arena/);
  assert.equal(pick("gym", { town: "littleroot", seed: "same" }), pick("gym", { town: "littleroot", seed: "same" }));
  // An older bake with only Rustboro Gym and the Battle Arena keeps working.
  const old = (key) => key === "gym" || key === "arena";
  assert.equal(pick("gym", { town: "petalburg", seed: "t1", available: old }), "gym");
  assert.equal(pick("arena", { seed: "x", available: old }), "arena");
  assert.equal(pick("gym", { available: () => false }), null);
  assert.equal(sceneLocationFor([], "gym"), null);
});
