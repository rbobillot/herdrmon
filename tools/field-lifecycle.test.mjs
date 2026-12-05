import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as Balls from "../mods/herdrmon/balls.js";
import * as Field from "../mods/herdrmon/field.js";
import * as Ix from "../mods/herdrmon/interactions.js";
import * as Scenes from "../mods/herdrmon/scenes.js";
import * as Stage from "../mods/herdrmon/scene-choreography.js";
import * as Evo from "../mods/herdrmon/evolution.js";
import * as Dialogue from "../mods/herdrmon/dialogue.js";
import * as Pasture from "../mods/herdrmon/sanctuary-model.js";
import * as PcModel from "../mods/herdrmon/pc-model.js";

const source = (name) => readFileSync(new URL(`../mods/herdrmon/${name}.js`, import.meta.url), "utf8");
const role = (name, globals) => runInNewContext(source(name)
  .replace(/^import [\s\S]*?;\n/gm, "").replace("export default class", "(class").replace(/^export /gm, "") + ")", { ...globals });
const person = (address, extra = {}) => ({ address, kind: "agent", status: "working", species: "treecko",
  name: address, space: "s", subs: [], ball: "great", ...extra });
const send = (from, to, at = 100) => ({ kind: "talk", version: 2, from, to, at });
function map(spec) {
  const map = { town: [0, 0, 12, 12], walk: Array.from({ length: 144 }, (_, i) => [i % 12, Math.floor(i / 12)]),
    w: 12, h: 12, file: "map.png" };
  if (spec) map.scene = Stage.compileSceneGeometry(map, { choreography: true, ...spec });
  return map;
}
const arena = () => map({ kind: "arena", anchors: { entrance: [5, 11] },
  zones: { focused: { rect: [2, 4, 1, 2] }, opposing: { rect: [9, 4, 1, 2] },
    player: { rect: [0, 4, 1, 2] }, neutral: { rect: [6, 4, 1, 2] } } });

// Keep the returned GPUI tree: constructing a node that never reaches the map is
// not evidence of a sprite, clickable hit target, link, ball frame or visible control.
function div() {
  const data = { kids: [], props: {} };
  const node = new Proxy(data, { get(target, key) {
    if (key in target) return target[key];
    if (key === "when") return (ok, fn) => ok ? fn(node) : node;
    if (key === "child" || key === "children") return (...args) => { data.kids.push(...args.flat(Infinity)); return node; };
    return (...args) => { data.props[key] = args.at(-1); return node; };
  } });
  return node;
}
function flatten(node) {
  return !node?.kids ? [] : [node, ...node.kids.flatMap(flatten)];
}
const noop = () => {};
function fieldFixture({ demo = false, check = false } = {}) {
  const sharedState = new Map(), after = [];
  const state = { now: 100, anim: true, cast: [], focus: "a", edges: [], ready: true };
  const X = { dir: ".", towns: [{ key: "town" }], locations: [{ key: "arena", name: "Arena", interior: true },
    { key: "gym", name: "Gym", interior: true }], frameN: () => 1,
  art: { towns: { town: map() }, locations: { arena: arena(), gym: map({ kind: "gym",
    anchors: { entrance: [6, 11], leader: [6, 4], player: [5, 7], partner: [6, 7] } }) },
  mons: { treecko: { iconWhite: "white.png" } }, walkers: {}, effects: { exclamation: { fw: 8 } },
  balls: Object.fromEntries(Object.keys(Balls.BALL_WEIGHTS).map((ball) => [ball, `${ball}.png`])),
  ballFrame: { w: 16, h: 16, closed: 0, half: 1, open: 2 } } };
  const cx = { notify: noop, stop_propagation: noop, spawn: noop, focus_handle: () => ({}),
    timer: { after: (ms, fn) => { after.push({ ms, fn }); return { cancel: noop }; }, every: noop } };
  const spots = (people) => ({ out: Object.fromEntries(people.map((p, i) => [p.address, {
    x: p.x ?? 2 + i * 3, y: p.y ?? 7, trainerSpot: { x: 2 + i * 3, y: 8 },
    subSpots: p.subs.map((_, j) => ({ x: 2 + j * 2, y: 5 })) }])), walkSet: new Set(), entityTiles: new Set() });
  const globals = {
    ...Balls, ...Field, ...Ix, ...Stage, ...Scenes, ...Evo, ...Dialogue, ...Pasture, ...PcModel,
    renderPC: () => ({ info: "", body: null }), pcKey: () => {}, D: 2, P: {}, STATE: { working: {} },
    div, image: (file) => div().child(file), txt: (value) => div().child(value), effect: (_x, _key, id) => div().id(id),
    cell: (_x, file, _w, _h, _n, col, id) => div().id(id).child(`${file}:${col}`),
    icon: (_x, species, _hop, id, _scale, _shiny, face) => div().id(id).child(`${species}:${face}`),
    partnerIcon: (_x, p, _hop, id, _scale, face) => div().id(id).child(`${p.species}:${face}`),
    fieldPartner: (_x, p, _spot, face, { id }) => div().id(id).child(`${p.species}:${face}`),
    walker: (_x, _sprite, _face, _anim, id) => div().id(id), walkerSize: () => ({ w: 32, h: 48 }),
    koStars: () => [], shouldHop: () => false, shinySparkle: () => null, swimmerKey: () => null,
    shortSubId: (s) => s.address, isHookSubagent: (s) => s.kind === "hook", subagentSourceLabel: () => "Hook",
    upper: (v) => String(v ?? "").toUpperCase(), clip: (s) => s, uiFont: () => "", uiSz: (n) => n,
    frameT: () => 16, textWindow: (_x, _n, content) => div().child(content),
    shared: (k) => sharedState.get(k), setShared: (k, v) => { assert.equal(demo || check, false); sharedState.set(k, v); },
    checking: () => check, animOn: () => state.anim, animPref: () => state.anim, blockShown: () => true,
    window: () => ({ visible: true }), focused: () => ({ space: "s", terminal: state.focus }), settings: () => ({}),
    props: () => ({}), spaces: () => [{ id: "s", active: true }], terminals: () => [], panes: () => [],
    machines: () => [{ name: "remote", layout: state.ready ? "ready" : "loading" }], setAgentOrder: noop,
    gitStore: { subscribe: noop, snapshot: noop }, subagentsStore: { subscribe: noop, talk: () => state.edges },
    sanctuaryTabShown: () => true, sanctuarySpace: () => null, syncEvolutionWake: noop,
    cast: () => state.cast, placeCast: spots, placePastures: (people) => [spots(people)], weather: () => ({ kind: "clear" }),
    demoSpaces: () => ({ all: [] }), towns: () => ({ s: X.towns[0] }), demoTown: () => X.towns[0],
    ROLLS_KEY: "rolls", readRolls: noop, shinyOdds: () => 0, colorway: () => ({ key: "green" }),
    normalizeDemoScene: noop, SOOTOPOLIS_DEMO_KEY: "sootopolis", Date: { now: () => state.now },
  };
  const kit = source("kit");
  globals.renderBallFx = runInNewContext(kit.slice(kit.indexOf("export function silhouette"), kit.indexOf("/** Render declarative type attack"))
    .replace(/^export /gm, "") + "\nrenderBallFx", globals);
  const make = (name) => {
    const Type = role(name, globals), view = new Type();
    view.init({ demo }, X, cx);
    // Choreography, interaction facing, field lifecycle and the actor renderers are real.
    // No clock-driven traveler, weather, speech reads or side effects from other features.
    for (const fn of ["observe", "syncPlayer", "syncGreetings", "syncDialogue", "syncShellStatus", "syncEvolutionDemo",
      "showRngReport", "syncSootopolisDemo", "observeSky", "evolutionBox", "ensureAnimTicker", "ensureTicker",
      "trainerPosition", "pollSpeech"]) view[fn] = noop;
    view.syncTownsfolkFlies = () => [];
    view.renderSceneEffects = () => [];
    return view;
  };
  let nodes = [];
  return { state, sharedState, cx, make, render(view, at = state.now) {
    state.now = at;
    nodes = flatten(view.render(cx));
  }, id: (id) => nodes.find((n) => n.props.id === id), paint: (color) => nodes.some((n) => n.props.bg === color),
  has: (id) => nodes.some((n) => n.props.id === id), scene(view, at) {
    state.now = at;
    const job = after.filter((t) => t.ms === 300).at(-1);
    assert.ok(job, "a scene transition was scheduled");
    job.fn(cx);
    nodes = flatten(view.render(cx));
  } };
}

test("turns keep their partners on the field; background, return and exit animate once at the drawn spot", () => {
  const f = fieldFixture(), world = f.make("world");
  const sub = person("child", { kind: "terminal", subagentId: "child" });
  const hook = person("a:hook", { kind: "hook", subagentId: "hook" });
  const root = person("a", { subs: [sub, hook], labels: { "herdrmon.interaction": "challenge:g" } });
  const peer = person("b", { labels: { "herdrmon.interaction": "challenge:g" } });
  f.state.cast = [root, peer];
  f.render(world);
  assert.ok(f.has("hm-a-p") && f.has("hm-a-s0") && f.has("hm-ix-link-0"));
  f.state.cast = [{ ...root, rawStatus: "blocked", status: "idle" }, peer];
  f.render(world, 101);
  assert.ok(f.has("hm-a-p"), "acknowledging a blocked prompt is not completion");
  f.state.cast = [root, peer];
  f.render(world, 102);
  world.selectedSub = { parent: "a", address: "a:hook" };
  const done = { ...root, status: "idle", subs: [{ ...sub, status: "done" }, { ...hook, status: "blocked", finishedAt: 103 }] };
  f.state.cast = [done, peer];
  f.render(world, 103);
  assert.ok(f.has("hm-a-p") && f.has("hm-a-s0") && f.has("hm-ix-link-0"));
  assert.ok(!f.has("hm-ball-mon:a-sheet") && f.has("hm-ball-sub:a:a:hook-sheet") && !f.has("hm-sub-bubble-hook"));
  f.state.cast = [{ ...done, tabSettled: true, x: 9 }, peer];
  f.render(world, 104);
  assert.ok(f.paint("#F83018") && f.has("hm-ball-mon:a-sheet"));
  assert.equal(world.ballState.fx.get("mon:a").spot.x, 2, "recall is at the previous sprite, not the reallocated tile");
  assert.ok(!f.has("hm-a-p") && !f.has("hm-a-s1") && !f.has("hm-sub-bubble-hook") && !f.has("hm-a-emote"));
  assert.ok(f.has("hm-a-s0") && f.has("hm-b-p") && !f.has("hm-ix-link-0"));
  assert.equal(f.id("hm-ball-mon:a-sheet").kids[0], "great.png:2");
  f.state.cast = [{ ...root, subs: [sub] }, peer];
  f.render(world, 105);
  assert.ok(!f.has("hm-a-p") && f.has("hm-ball-mon:a-sheet") && f.has("hm-a-s0"));
  assert.equal(world.ballState.fx.get("mon:a").kind, "in");
  assert.equal(world.ballState.prev.get("mon:a").gen, 1);
  assert.equal(world.ballState.fx.get("sub:a:a:hook").at, 103, "hook TTL removal does not reset its recall");
  f.render(world, 606);
  assert.ok(f.has("hm-a-p") && !f.has("hm-ball-mon:a-sheet"));
  f.state.cast = [{ ...root, subs: [] }, peer];
  f.render(world, 608);
  assert.ok(f.has("hm-ball-sub:a:child-sheet") && !f.has("hm-a-s0"), "an exited terminal child is recalled");
});

test("World, Gym and Sanctuary keep open partners across task turns and respect explicit backgrounding", () => {
  const f = fieldFixture(), world = f.make("world"), sanctuary = f.make("sanctuary");
  const sub = person("kid", { kind: "terminal", subagentId: "kid" }), root = person("a", { subs: [sub] });
  const idle = person("b", { status: "idle" });
  f.state.anim = false;
  f.state.cast = [root, idle];
  f.render(world);
  f.state.cast = [{ ...root, status: "idle" }, idle];
  f.render(world, 101);
  assert.ok(f.has("hm-a-p") && !f.has("hm-ball-mon:a-sheet") && f.has("hm-a-s0") && f.has("hm-b-p"));
  f.state.anim = true;
  f.render(sanctuary, 102);
  assert.ok(f.has("hm-sanc-a-mon") && !f.has("hm-sanc-ball-mon:a-sheet"));
  assert.ok(f.has("hm-sanc-a-sub-0") && f.has("hm-sanc-b-mon"));
  f.sharedState.set("herdrmon.sanctuaryFilter", "working");
  f.render(sanctuary, 103);
  f.sharedState.delete("herdrmon.sanctuaryFilter");
  f.render(sanctuary, 104);
  assert.ok(f.has("hm-sanc-a-mon") && !f.has("hm-sanc-ball-mon:a-sheet"));
  f.state.cast = [{ ...root, status: "idle", labels: { "herdrmon.scene": "gym" } }, idle];
  const next = f.make("world");
  f.render(next, 200);
  f.scene(next, 500);
  assert.ok(f.has("gym-leader") && f.has("sub-kid") && f.has("focused-partner"));
  f.state.cast = [{ ...f.state.cast[0], status: "working" }, idle];
  f.render(next, 501);
  assert.ok(!f.has("hm-ball-mon:a-sheet") && f.has("focused-partner") && f.has("sub-kid"));
  f.render(next, 1002);
  assert.ok(f.has("focused-partner") && !f.has("hm-ball-mon:a-sheet"));
  f.render(sanctuary, 1002);
  f.state.cast = [{ ...f.state.cast[0], status: "done" }, idle];
  f.render(sanctuary, 1003);
  assert.ok(f.has("hm-sanc-a-mon") && !f.has("hm-sanc-ball-mon:a-sheet"));
  f.state.cast = [{ ...f.state.cast[0], tabSettled: true }, idle];
  f.render(sanctuary, 1004);
  assert.ok(f.paint("#F83018") && f.has("hm-sanc-ball-mon:a-sheet") && !f.has("hm-sanc-a-mon"));
});

test("static demo resolves done without FX, and check never subscribes or writes field history", () => {
  for (const name of ["world", "sanctuary"]) {
    const f = fieldFixture({ demo: true }), view = f.make(name);
    f.state.cast = [person("a", { status: "done", subs: [person("kid", { kind: "hook" })] })];
    f.render(view);
    assert.ok(!f.paint("#F83018") && f.has(name === "world" ? "hm-a-p" : "hm-sanc-a-mon"));
    assert.ok(f.has(name === "world" ? "hm-a-s0" : "hm-sanc-a-sub-0"));
    assert.equal(f.sharedState.size, 0);
    const check = fieldFixture({ check: true }), checkView = check.make(name);
    check.render(checkView);
    assert.equal(check.sharedState.size, 0);
    assert.equal(checkView.ballState.field.size, 0);
  }
});

test("reconnection baselines a backgrounded remote actor; foregrounding advances one generation", () => {
  const f = fieldFixture(), world = f.make("world");
  const remote = person("remote/worker");
  f.state.cast = [remote];
  f.render(world);
  f.state.cast = [{ ...remote, status: "done", tabSettled: true }];
  f.render(world, 101);
  assert.ok(f.has("hm-ball-mon:remote/worker-sheet") && !f.has("hm-remote/worker-p"));
  f.state.ready = false;
  f.state.cast = [];
  f.render(world, 120);
  assert.ok(!f.has("hm-ball-mon:remote/worker-sheet"));
  f.state.ready = true;
  f.state.cast = [{ ...remote, status: "idle", tabSettled: true }];
  f.render(world, 130);
  assert.ok(!f.has("hm-ball-mon:remote/worker-sheet") && !f.has("hm-remote/worker-p"));
  f.state.cast = [remote];
  f.render(world, 200);
  const ball = f.id("hm-ball-mon:remote/worker-sheet").kids[0];
  assert.equal(world.ballState.prev.get("mon:remote/worker").gen, 1);
  f.render(world, 220);
  assert.equal(f.id("hm-ball-mon:remote/worker-sheet").kids[0], ball);
  f.render(world, 705);
  assert.ok(!f.has("hm-ball-mon:remote/worker-sheet") && f.has("hm-remote/worker-p"));
});

test("a stale Sanctuary hook snapshot cannot revive a finished child or replay its completion over a restart", () => {
  const f = fieldFixture(), world = f.make("world"), sanctuary = f.make("sanctuary");
  const child = person("a:job", { kind: "hook", startedAt: 50, updatedAt: 60 });
  const show = (sub) => { f.state.cast = [person("a", { subs: [sub] })]; };
  show(child);
  f.render(world);
  f.render(sanctuary);
  const done = { ...child, status: "done", updatedAt: 101, finishedAt: 101 };
  show(done);
  f.render(world, 101);
  show(child);
  f.render(sanctuary, 102);
  assert.ok(!f.has("hm-sanc-a-sub-0") && !f.has("hm-sanc-ball-sub:a:a:job-flash"));
  const key = "sub:a:a:job";
  assert.equal(sanctuary.ballState.field.get(key).gen, 0);
  show({ ...child, updatedAt: 201 });
  f.render(sanctuary, 201);
  assert.equal(sanctuary.ballState.fx.get(key).kind, "in");
  show(done);
  f.render(world, 202);
  assert.equal(world.ballState.field.get(key).status, "present");
  assert.equal(world.ballState.fx.get(key).kind, "in");
  assert.equal(world.ballState.field.get(key).gen, 1);
});

test("background is independent of task activity, tab focus and a hook's reporting delay", () => {
  const f = fieldFixture(), w = f.make("world"), s = f.make("sanctuary");
  const hook = person("a:h", { kind: "hook", status: "working", updatedAt: 50 });
  const show = (child) => { f.state.cast = [person("a", { subs: [child] }), person("b")]; };
  const id = "sub:a:a:h";
  show(hook);
  f.render(w);
  f.render(s);
  f.state.focus = "b";
  f.render(w, 105);
  assert.ok(f.has("hm-a-p") && f.has("hm-a-s0") && !w.ballState.fx.size);
  show({ ...hook, background: true, updatedAt: 110 });
  f.render(w, 110);
  assert.equal(w.ballState.fx.get(id).kind, "out");
  show(hook);
  f.render(s, 111);
  assert.ok(!f.has("hm-sanc-a-sub-0"));
  show({ ...hook, background: true, updatedAt: 112, finishedAt: 112, status: "done" });
  f.render(w, 112);
  assert.equal(w.ballState.fx.get(id).at, 110, "finishing in the background is not a second recall");
  show({ ...hook, updatedAt: 113 });
  f.render(w, 113);
  assert.equal(w.ballState.fx.get(id).kind, "in");
});

test("a terminal child is visible without a pane from birth; explicitly parking a kept child recalls it", () => {
  const f = fieldFixture(), w = f.make("world");
  const child = person("kid", { kind: "terminal", pane: null, status: "idle" });
  const id = "sub:a:kid";
  const show = (sub) => { f.state.cast = [person("a", { subs: [sub] })]; };
  show(child);
  f.render(w);
  assert.ok(f.has("hm-a-s0"));
  show({ ...child, pane: "p1", status: "done" });
  f.render(w, 101);
  assert.ok(f.has("hm-a-s0") && !w.ballState.fx.size);
  show(child);
  f.render(w, 102);
  assert.equal(w.ballState.fx.get(id).kind, "out");
  f.render(w, 605);
  assert.ok(!f.has("hm-a-s0") && !w.ballState.fx.size);
  show({ ...child, pane: "p2" });
  f.render(w, 606);
  assert.equal(w.ballState.fx.get(id).kind, "in");
  f.render(w, 1110);
  show({ ...child, pane: "p2", exited: true });
  f.render(w, 1111);
  assert.equal(w.ballState.fx.get(id).kind, "out");
  f.state.cast = [person("a")];
  f.render(w, 1112);
  assert.equal(w.ballState.fx.get(id).at, 1111);
});

test("same-column partners visibly stagger toward one another; expiring the newer edge restores normal placement", () => {
  const f = fieldFixture(), world = f.make("world");
  f.state.anim = false;
  f.state.cast = [person("a", { x: 4, y: 3 }), person("b", { x: 4, y: 5 })];
  f.state.edges = [send("a", "b")];
  f.render(world);
  assert.ok(f.id("hm-a-p").props.left < f.id("hm-b-p").props.left);
  assert.deepEqual([f.id("hm-a-pi").kids[0], f.id("hm-b-pi").kids[0]], ["treecko:right", "treecko:left"]);
  f.render(world, 100 + Ix.TALK_TTL_MS);
  assert.equal(f.id("hm-a-p").props.left, f.id("hm-b-p").props.left);
  assert.ok(!f.has("hm-ix-link-0"));
});

test("triangle, skewed and reordered components stage all real links; declared Legends wins", () => {
  const cast = ["a", "b", "c", "d"].map((id) => person(id));
  const stage = (talk, actors = cast) => {
    const resolved = Scenes.resolveScene(actors, { talk, focusedAddress: "a", now: 150 });
    assert.equal(resolved.id, "arena");
    return Stage.planScene({ resolved, map: arena(), focusedPerson: actors[0] });
  };
  for (const edges of [[send("a", "b"), send("b", "c"), send("c", "a", 120)],
    [send("a", "d"), send("a", "c"), send("a", "b")]]) {
    const plan = stage(edges), shuffled = stage([...edges].reverse(), [...cast].reverse());
    const staging = (plan) => plan.actors.map(({ person, anchor, side }) => [person.address, anchor.x, anchor.y, side]);
    assert.deepEqual(staging(plan), staging(shuffled));
    assert.ok(plan.actors.find((p) => p.person.address === "a" && p.side === "focused"));
    assert.equal(plan.actors.length, new Set(edges.flatMap(({ from, to }) => [from, to])).size);
    assert.deepEqual(plan.links.map(({ a, b }) => [a, b]), edges.map(({ from, to }) => [from, to].sort()).sort());
    assert.equal(plan.pages, 1);
    assert.ok(plan.links.some(({ a, b }) =>
      plan.actors.find((p) => p.person.address === a).side === plan.actors.find((p) => p.person.address === b).side));
  }
  const roles = cast.map((p, i) => ({ ...p, labels: i > 2 ? {} : { "herdrmon.interaction": `${["propose", "challenge", "arbitrate"][i]}:g` } }));
  assert.equal(Scenes.resolveScene(roles, { talk: [send("a", "d"), send("c", "d")], focusedAddress: "a", now: 151 }).id, "legends");
});

test("oversized declared fleets preserve roles and put the focused member on the initial page", () => {
  const actors = [..."abcdefg"].map((id) => person(id, { labels: { "herdrmon.interaction": `${id === "a" ? "challenge" : "propose"}:g` } }));
  const focus = actors.at(-1), resolved = Scenes.resolveScene(actors, { focusedAddress: focus.address });
  const seen = new Set();
  for (let page = 0; page < 3; page++) {
    const plan = Stage.planScene({ resolved, map: arena(), focusedPerson: focus, page });
    assert.equal(plan.pages, 3);
    if (!page) assert.ok(plan.actors.some((a) => a.person.address === focus.address));
    for (const actor of plan.actors) {
      seen.add(actor.person.address);
      assert.equal(actor.side, actor.role === "propose" ? "focused" : "opposing");
    }
  }
  assert.equal(seen.size, actors.length);
});

test("Arena pagination works without motion, marks real crossing edges, and expires straight back to the prior map", () => {
  const f = fieldFixture(), world = f.make("world");
  f.state.anim = false;
  f.state.cast = [..."abcdefg"].map((v) => person(v));
  f.state.edges = [..."bcdefg"].map((v) => send("a", v));
  f.render(world);
  f.scene(world, 400);
  const seen = new Set();
  for (let page = 0; page < 2; page++) {
    assert.ok(f.has("hm-arena-pages") && f.has("hm-arena-next") && f.has("hm-arena-prev"));
    for (const p of f.state.cast) if (f.has(`talk-${p.address}`)) seen.add(p.address);
    const text = flatten(f.id("hm-arena-pages")).find((n) => n.props.tooltip);
    assert.ok(text.kids[0].includes(`${page + 1}/2`) && text.props.tooltip.includes("a ↔ "));
    assert.ok(f.has("hm-ix-link-0"), "later pages retain an actual peer, even on a star");
    f.id("hm-arena-next").props.on_click({}, f.cx);
    f.render(world, 401 + page);
  }
  assert.deepEqual([...seen].sort(), [..."abcdefg"]);
  f.render(world, 100 + Ix.TALK_TTL_MS);
  assert.equal(world.sceneResolved.id, "town");
  assert.ok(!f.has("hm-arena-pages") && !f.has("hm-ix-link-0") && f.has("hm-a-p"));
});
