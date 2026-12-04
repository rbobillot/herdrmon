import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fieldStory } from "./field-demo.mjs";

test("the release chapter shows field transitions, not turn or focus transitions", () => {
  const frames = fieldStory();
  assert.deepEqual(frames, fieldStory(), "the offline fixture is repeatable");
  assert.deepEqual([...new Set(frames.map(f => f.beat))], [0, 1, 2, 3, 4, 5]);
  assert.ok(frames.every(({ cast: [agent] }) => agent.visible && !agent.fx));
  const at = (beat) => frames.filter(f => f.beat === beat);
  for (const [beat, kind, visible] of [[0, "in", true], [3, "out", false], [4, "in", true], [5, "out", false]]) {
    const shots = at(beat), child = shots.at(-1).cast[1], effects = shots.flatMap(f => f.cast[1]?.fx ?? []);
    assert.ok(effects.length > 1 && effects.every(fx => fx.kind === kind));
    assert.ok(effects.some(fx => fx.ball === "closed") && effects.some(fx => fx.ball === "open"));
    assert.ok(effects.some(fx => kind === "in" ? fx.flash > 0 : fx.beam > 0));
    assert.equal(child.visible, visible);
    assert.equal(child.fx, undefined);
  }
  const arrived = at(0).at(-1).cast, switched = at(1)[0].cast, resting = at(2)[0].cast;
  assert.deepEqual([arrived[0].focused, switched[1].focused], [true, true]);
  assert.deepEqual(resting.map(a => a.status), ["done", "idle"]);
  for (const pair of [switched, resting]) {
    assert.ok(pair.every(a => a.visible && !a.fx));
    assert.deepEqual(pair.map(a => [a.x, a.y]), arrived.map(a => [a.x, a.y]));
  }
});

test("the published walkthrough opens with the field chapter exactly once, then resumes the tour", t => {
  if (spawnSync("magick", ["-version"]).error?.code === "ENOENT") return t.skip("ImageMagick 7 not installed");
  const frames = file => execFileSync("magick", ["identify", "-ping", "-quiet", "-format", "%W %H %T |%[comment]\\n",
    path.join(import.meta.dirname, "../docs", file)], { encoding: "utf8" }).trimEnd().split("\n");
  const chapter = frames("field-presence.gif"), full = frames("demo.gif");
  assert.deepEqual(full.slice(0, chapter.length), chapter);
  const tour = full.slice(chapter.length);
  assert.ok(tour.length > 0 && tour.every(frame => !frame.includes("herdrmon:field-presence")));
  const page = tour[0].split(" ").slice(0, 2).join(" ");
  assert.deepEqual(chapter, fieldStory().map(({ delay }) => `${page} ${delay} |herdrmon:field-presence`));
});
