import assert from "node:assert/strict";
import test from "node:test";
import { BRANCH_EVOLUTIONS, EVOLUTIONS, POKEDEX } from "../mods/herdrmon/editions/pokedex.js";
import * as E from "../mods/herdrmon/evolution.js";
import { evolutionAnchor, fieldPresentation, placeCast, placePastures } from "../mods/herdrmon/field.js";

const torchic = { partnerKey: "claude", line: ["torchic", 16, "combusken", 36, "blaziken"] };
const mudkip = { partnerKey: "codex", line: ["mudkip", 16, "marshtomp", 36, "swampert"] };
const first = E.detectEvolution(torchic, 15, 16, 1000);
const stamp = (entry, partner, elapsed, level = 16, address = "a") =>
  ({ address, evoDisplay: E.evolutionDisplay(entry, partner, level, entry.at + elapsed) });

test("Surf positions and presentation stay pinned to the evolution token until reveal or cancellation", () => {
  const map = { town: [0, 0, 20, 20],
    walk: Array.from({ length: 60 }, (_, i) => [2 + i % 10, 10 + Math.floor(i / 10), 0]),
    surf: Array.from({ length: 30 }, (_, i) => [12 + i % 5, 10 + Math.floor(i / 5), Number(i % 5 === 0)]),
    waterWild: { slots: [{ species: "marill", rate: 100 }] },
  };
  for (const [from, to, start, end] of [["azurill", "marill", "surf", "swim"], ["surskit", "masquerain", "swim", "surf"]]) {
    const p = { kind: "agent", address: "surfer", status: "working", species: from, demoTerrain: "water",
      partnerKey: from, line: [from, 16, to] };
    const onField = placeCast([p], map, "before", { demo: true }).out.surfer;
    assert.equal(fieldPresentation(p, onField), start);
    const entry = E.detectEvolution(p, 15, 16, 1000);
    const personAt = (t) => {
      const evoDisplay = E.evolutionDisplay(entry, p, 16, entry.at + t);
      return { ...p, species: to, evoDisplay, visualSpecies: E.evolutionVisualSpecies(evoDisplay) };
    };
    const morph = personAt(E.EVO_MORPH_AT);
    const pinned = evolutionAnchor(morph, onField, null);
    assert.deepEqual([pinned.x, pinned.y, pinned.terrain, pinned.presentation], [onField.x, onField.y, "water", start]);
    const world = placeCast([morph], map, "changed", { pinned: new Map([[p.address, pinned]]) }).out.surfer;
    assert.equal(world.wildSpot, null, "the morphing parent's encounter is frozen");
    assert.equal(fieldPresentation({ ...morph, visualSpecies: to }, world), start, "no swap during flash or morph");
    const reveal = personAt(E.EVO_REVEAL_AT), next = evolutionAnchor(reveal, world, pinned);
    assert.equal(next.token, pinned.token);
    assert.equal(next.presentation, end);
    assert.deepEqual([next.x, next.y], [world.x, world.y]);
    const plains = [{ address: "neighbor", kind: "agent", species: "treecko" }];
    const pages = placePastures([reveal, ...plains], map, "pasture", {
      pinned: new Map([[p.address, next]]), pinPages: new Map([[p.address, 1]]),
    });
    assert.equal(pages[0].out.surfer, undefined, "a later pasture's pin is not drawn on page one");
    const sanctuary = pages[1].out.surfer;
    assert.deepEqual([sanctuary.x, sanctuary.y, sanctuary.terrain, sanctuary.presentation], [pinned.x, pinned.y, "water", end]);
    const cancelled = E.cancelEvolution(entry, entry.at + E.EVO_MORPH_AT);
    const old = E.everstoneFor(cancelled.everstone, { ...p, species: to }, 16);
    const after = { ...p, species: old.species, evoDisplay: null };
    const spot = placeCast([after], map, "after", { demo: true }).out.surfer;
    assert.equal(fieldPresentation(after, spot), start);
  }
});

test("species detection handles exact levels, later stages, fixed species, uploads and signed partner identity", () => {
  assert.equal(E.speciesAt([], 30), "kecleon");
  assert.equal(E.speciesAt(torchic.line, 15), "torchic");
  assert.equal(E.speciesAt(torchic.line, 16), "combusken");
  assert.equal(E.speciesAt(torchic.line, 36), "blaziken");
  assert.equal(E.detectEvolution(torchic, 14, 15, 1000), null);
  assert.equal(E.detectEvolution(torchic, 15, 14, 1000), null);
  assert.equal(E.detectEvolution({ ...torchic, line: ["torchic"] }, 15, 16, 1000), null);
  assert.equal(E.detectEvolution({ ...torchic, customFile: "custom.png" }, 15, 16, 1000), null);
  assert.equal(E.detectEvolution({ ...torchic, evolveStopped: true }, 15, 16, 1000), null);
  assert.deepEqual(first, { from: "torchic", to: "combusken", fromLevel: 15, partnerKey: "claude",
    lineKey: E.evolutionLineKey(torchic.line), at: 1000 + E.EVO_LEAD_MS });
  assert.equal(E.detectEvolution(torchic, 35, 36, 1000).from, "combusken");
  for (const entry of [{ ...first, from: "mudkip" }, { ...first, to: "blaziken" }, { ...first, fromLevel: 16 },
    { ...first, partnerKey: "codex" }, { ...first, lineKey: E.evolutionLineKey(mudkip.line) }]) {
    assert.equal(stamp(entry, torchic, 0).evoDisplay, null);
  }
  assert.equal(stamp(first, torchic, 0, 17).evoDisplay.phase, "intro", "another level in the same form keeps the clock");
  assert.equal(stamp(first, torchic, 0, 36).evoDisplay, null, "same line but different current form is stale");
  assert.equal(stamp(first, { ...torchic, customFile: "custom.png" }, 0).evoDisplay, null);
  assert.equal(stamp(first, torchic, -E.EVO_LEAD_MS - 1).evoDisplay, null);
});

test("phase boundaries, old/new visuals and frame deadlines share the one clock", () => {
  assert.deepEqual([
    -1, 0, E.EVO_WHITEN_AT, E.EVO_MORPH_AT, E.EVO_FLASH_AT, 4519, 4520, 5019, 5020, 6499, 6500,
  ].map(E.evolutionPhase), [
    "lead", "intro", "whiten", "morph", "flash", "flash", "reveal", "reveal", "reveal", "reveal", "done",
  ]);
  assert.equal(E.EVO_FLASH_AT, 4300);
  for (const elapsed of [-1, 0, E.EVO_WHITEN_AT, E.EVO_MORPH_AT, E.EVO_FLASH_AT]) {
    assert.equal(E.evolutionVisualSpecies(stamp(first, torchic, elapsed).evoDisplay), "torchic");
  }
  const reveal = stamp(first, torchic, E.EVO_REVEAL_AT).evoDisplay;
  assert.equal(E.evolutionVisualSpecies(reveal), "combusken");
  assert.equal(E.evolutionIsStationary(reveal), true);
  assert.equal(stamp(first, torchic, E.EVO_TOTAL_MS).evoDisplay, null);
  assert.equal(E.evolutionDeadline(first, first.at - 1), first.at);
  assert.equal(E.evolutionDeadline(first, first.at + 4299), first.at + E.EVO_FLASH_AT);
  assert.equal(E.evolutionDeadline(first, first.at + 4519), first.at + E.EVO_REVEAL_AT);
  assert.equal(E.evolutionDeadline(first, first.at + 5019), first.at + E.EVO_BURST_END);
  assert.equal(E.evolutionDeadline(first, first.at + 6499), first.at + E.EVO_TOTAL_MS);
  assert.equal(E.evolutionDeadline(first, first.at + 6500), null);
  assert.equal(E.evolutionDeadline(first, first.at - 1, true), first.at + E.EVO_FLASH_AT);
  assert.equal(E.evolutionDeadline(first, first.at + E.EVO_FLASH_AT, true), first.at + E.EVO_REVEAL_AT);
  assert.equal(E.evolutionDeadline(first, first.at + E.EVO_REVEAL_AT, true), first.at + E.EVO_TOTAL_MS);
});

test("the 26 alternating holds accelerate, with six deterministic spirals and a fading reveal burst", () => {
  assert.deepEqual(E.EVO_HOLDS, [...Array(3).fill(260), ...Array(3).fill(180), ...Array(4).fill(110),
    ...Array(6).fill(60), ...Array(10).fill(40)]);
  let at = E.EVO_MORPH_AT;
  for (const [i, hold] of E.EVO_HOLDS.entries()) {
    for (const ms of [at, at + hold - 1]) {
      const frame = E.evolutionFrame(ms);
      assert.equal(frame.sprite, i % 2 ? "to" : "from");
      assert.equal(frame.white, 1);
      assert.equal(frame.particles.length, 6);
      assert.ok(frame.nextAt > ms && frame.nextAt <= at + hold);
    }
    at += hold;
  }
  assert.equal(at, E.EVO_FLASH_AT);
  const spiral = (ms) => E.evolutionFrame(ms).particles;
  const p = spiral(E.EVO_WHITEN_AT + 400);
  assert.deepEqual(p, spiral(E.EVO_WHITEN_AT + 400));
  assert.equal(p.length, 6);
  assert.notDeepEqual(p, spiral(E.EVO_WHITEN_AT + 440));
  for (const { dx, dy, size, opacity } of p) assert.ok(Math.abs(dx) <= 15 && Math.abs(dy) <= 16 && size > 0 && opacity > 0 && opacity <= 1);
  assert.ok(E.evolutionFrame(E.EVO_FLASH_AT + 150).flash > E.evolutionFrame(E.EVO_FLASH_AT).flash);
  assert.equal(spiral(4520).length, 6);
  assert.ok(spiral(4700)[0].opacity < spiral(4520)[0].opacity);
  assert.equal(spiral(5020).length, 0);
});

test("cancel is allowed only from intro through flash, and the terminal stone survives later levels", () => {
  assert.equal(E.cancelEvolution(first, first.at - 1), null);
  assert.equal(E.cancelEvolution(first, first.at + E.EVO_REVEAL_AT), null);
  const now = first.at + E.EVO_FLASH_AT, stopped = E.cancelEvolution(first, now);
  assert.deepEqual(stopped.everstone, { species: "torchic", partnerKey: "claude", lineKey: first.lineKey, evolve: false, at: now });
  assert.equal(stopped.evolution.cancelledAt, now);
  assert.equal(E.cancelEvolution(stopped.evolution, now + 1), null);
  assert.equal(stamp(stopped.evolution, torchic, E.EVO_FLASH_AT).evoDisplay.phase, "cancelled");
  assert.equal(E.evolutionNotice([stamp(stopped.evolution, torchic, E.EVO_FLASH_AT)], now).text, "Huh? TORCHIC stopped evolving!");
  assert.equal(E.evolutionDeadline(stopped.evolution, now), now + 2200);
  assert.equal(stamp(stopped.evolution, torchic, E.EVO_FLASH_AT + 2200).evoDisplay, null);
  const store = E.everstoneEntries(E.evolutionState({ a: stopped.everstone, bad: { ...stopped.everstone, evolve: true } }));
  assert.deepEqual(Object.keys(store), ["a"]);
  const atLevel = (lv) => ({ ...torchic, species: E.speciesAt(torchic.line, lv) });
  assert.strictEqual(E.everstoneFor(store.a, atLevel(40), 40), stopped.everstone);
  assert.equal(E.everstoneFor(store.b, atLevel(16), 16), null);
  assert.equal(E.everstoneFor(store.a, { ...atLevel(16), partnerKey: "other" }, 16), null);
  assert.equal(E.everstoneFor(store.a, { ...atLevel(16), line: ["torchic", 17, "combusken"] }, 16), null);
  assert.deepEqual(E.evolutionEntries({ version: 2, entries: { a: first } }), {});
  assert.deepEqual(E.evolutionEntries(E.evolutionState({ ok: first, bad: { ...first, at: "later" } })), { ok: first });
  assert.equal(E.evolutionState({}), null);
});

test("same-tick evolutions start together and each reveal has its own window and wake", () => {
  const second = E.detectEvolution(mudkip, 15, 16, 1000);
  assert.equal(second.at, first.at);
  const at = first.at;
  const people = (elapsed) => [stamp(second, mudkip, elapsed, 16, "b"), stamp(first, torchic, elapsed, 16, "a")];
  assert.equal(E.evolutionNotice(people(-1), at - 1), null);
  assert.equal(E.evolutionNotice(people(0), at).text, "What? TORCHIC and MUDKIP are evolving!");
  const reveal = E.evolutionNotice(people(4520), at + 4520);
  assert.equal(reveal.text, "Congratulations! Your TORCHIC evolved into COMBUSKEN!");
  assert.equal(reveal.until, at + 5510);
  assert.equal(E.evoNextDelay(people(5020), at + 5020), 490);
  assert.equal(E.evolutionNotice(people(5510), at + 5510).text, "Congratulations! Your MUDKIP evolved into MARSHTOMP!");
  assert.equal(E.evoNextDelay(people(6499), at + 6499), 1);
  assert.equal(E.evoNextDelay(people(6500), at + 6500), null);
  assert.equal(E.evolutionWake(people(10), at + 10, true).wakeToken, E.evolutionWake(people(20).reverse(), at + 20, true).wakeToken);
});

test("Random partners start a line, stay fixed per terminal and vary across terminals", () => {
  const evolutions = {
    wurmple: ["wurmple", 7, "silcoon", 10, "beautifly"],
    silcoon: ["silcoon", 10, "beautifly"],
    charmander: ["charmander", 16, "charmeleon", 36, "charizard"],
    charmeleon: ["charmeleon", 36, "charizard"],
  };
  const species = ["wurmple", "silcoon", "beautifly", "charmander", "charmeleon", "charizard", "kecleon"];
  const bases = E.firstStages(evolutions, species);
  assert.deepEqual(bases, ["wurmple", "charmander", "kecleon"]);

  const line = E.randomLine(evolutions, bases, "t7");
  assert.deepEqual(E.randomLine(evolutions, bases, "t7"), line);
  assert.ok(bases.includes(line[0]));
  const firsts = new Set(Array.from({ length: 40 }, (_, i) => E.randomLine(evolutions, bases, `t${i}`)[0]));
  assert.ok(firsts.size > 1);
  assert.deepEqual(E.randomLine(evolutions, ["kecleon"], "t7"), ["kecleon"]);
  assert.equal(E.randomLine(evolutions, bases, ""), null);
  assert.equal(E.randomLine(evolutions, [], "t7"), null);
});

test("The Random pool has no evolved Pokémon, including branches the evolution lines leave out", () => {
  const pool = new Set(E.firstStages(EVOLUTIONS, POKEDEX));
  for (const evolved of BRANCH_EVOLUTIONS) {
    assert.ok(POKEDEX.includes(evolved), evolved);
    assert.ok(!pool.has(evolved), evolved);
  }
  for (const first of ["eevee", "oddish", "poliwag", "slowpoke", "tyrogue", "wurmple", "nincada", "clamperl", "kecleon"]) assert.ok(pool.has(first), first);
  assert.equal(pool.size, 202);
});
