// Offline release footage. With a local Emerald bake and ImageMagick 7:
//   node tools/field-demo.mjs [output-dir] [source-walkthrough.gif]
// Reuses the published walkthrough by default; replaces its marked opener on reruns.
// No Herdr connection, terminal data, shared preferences or wall clock.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ballActorsOf, ballFxFrame, ballIsHidden, createBallState, trackBallActors } from "../mods/herdrmon/balls.js";
import { walkerFrames } from "../mods/herdrmon/walker-frames.js";

const root = path.resolve(import.meta.dirname, ".."), docs = path.join(root, "docs");
const art = path.join(root, "mods/herdrmon/art/emerald"), fonts = path.join(root, "mods/herdrmon/fonts");
const marker = "herdrmon:field-presence";
const beats = [
  ["SPAWN", "A child joins the field.", "A new child terminal sends Mudkip out beside its agent."],
  ["FOCUS", "Focus moves to the child.", "Both sessions are open. Neither Pokémon is recalled."],
  ["BETWEEN TURNS", "The turn ends. Both stay.", "The agent is done and the child is idle, still side by side."],
  ["BACKGROUND", "Park just the child.", "Sending its terminal to the background recalls Mudkip."],
  ["RETURN", "Bring the child back.", "Restoring its pane sends Mudkip out again."],
  ["EXIT", "Close the child session.", "Mudkip is recalled on exit. The open agent stays."],
];

export function fieldStory() {
  const parent = { kind: "agent", address: "agent", species: "charmander", ball: "poke", status: "working", pane: "main", focused: true };
  const child = { kind: "terminal", address: "child", species: "mudkip", ball: "great", status: "working", pane: "side" };
  const spots = { agent: { x: 31, y: 15, face: "right", subSpots: [{ x: 35, y: 15, face: "left" }] } };
  const frames = [];
  let state = createBallState(), now = 0;
  const frame = (beat, delay) => {
    const actors = ballActorsOf([parent], spots);
    state = trackBallActors(state, { enabled: true, scope: "fixture", surface: "town", actors, ready: new Set([""]), now });
    const cast = actors.map(({ id, kind, who, spot }) => {
      const effect = state.fx.get(id);
      return { kind, ...spot, species: who.species, status: who.status, focused: !!who.focused,
        visible: !ballIsHidden(state, id), fx: effect && {
          kind: effect.kind, sheet: effect.ball, elapsed: now - effect.at, ...ballFxFrame(effect.kind, now - effect.at),
        } };
    });
    frames.push({ beat, delay, cast });
    now += delay * 10; // GIF delays in centiseconds, tracker in milliseconds
  };
  const transition = (beat) => {
    // Sample throw, opening flash, silhouette and reveal (or beam, shrink and close).
    for (const delay of [8, 8, 5, 6, 8, 8, 7]) frame(beat, delay);
    frame(beat, 150);
  };
  frame(0, 60); // the parent is the established roster, not a second arrival
  parent.subs = [child]; transition(0);
  parent.focused = false; child.focused = true; frame(1, 200);
  parent.status = "done"; child.status = "idle"; frame(2, 220);
  child.focused = false; child.pane = null; transition(3);
  child.pane = "side"; transition(4);
  child.exited = true; transition(5);
  return frames;
}

const im = (...args) => execFileSync("magick", args.map(String), { encoding: "utf8", maxBuffer: 8 << 20 });
const pos = (x, y) => [x, y].map(v => `${v < 0 ? "" : "+"}${Math.round(v)}`).join("");
const rect = (color, x, y, w, h) => ["-fill", color, "-draw", `rectangle ${x},${y} ${x+w-1},${y+h-1}`];
const ink = "#142e30", mint = "#98ebbc", gold = "#ffcf74", paper = "#fff8de";
const text = (value, x, baseline, size, color, pixel = false) => [
  "-font", path.join(fonts, pixel ? "Silkscreen-Regular.ttf" : "PixelifySans.ttf"),
  "-pointsize", size, "-fill", color, "-annotate", pos(x, baseline), value,
];

function renderChapter(work, manifest, page) {
  const file = (name) => path.join(work, name);
  const scale = 3, k = manifest.scale, cam = { x: 401, y: 197 };
  // Extract a single baked cell at the desired display size; no sprite redrawing.
  const layer = (asset, w, h, col, row, x, y, width = w * scale, height = h * scale, alpha = 1) => [
    "(", path.join(art, asset), "-crop", `${w*k}x${h*k}${pos(col*w*k, row*h*k)}`, "+repage",
    "-filter", "point", "-resize", `${width}x${height}!`,
    ...(alpha < 1 ? ["-alpha", "set", "-channel", "A", "-evaluate", "multiply", alpha, "+channel"] : []),
    ")", "-geometry", pos(x, y), "-composite",
  ];
  const map = manifest.towns.littleroot, trainer = manifest.walkers.may_green;
  const town = file("town.png"), footing = (x) => ((x + 0.5) * 16 - cam.x) * scale;
  const feet = (y) => ((y + 1) * 16 + 2 - cam.y) * scale;
  const frames = fieldStory();
  for (const { x, y } of [{ x: 28, y: 15 }, ...frames.find(frame => frame.cast.length === 2).cast]) {
    if (!map.walk.some(([tx, ty]) => tx === x && ty === y)) throw Error("Fixture actors must stand on walkable tiles");
  }
  // Give the focused terminal a pointer and a gold badge (the hue alone isn't necessary to read it).
  const badge = (label, cx, width, active) => [
    ...rect(ink, cx-width/2, 187, width, 22),
    ...(active ? ["-fill", ink, "-draw", `polygon ${cx-6},187 ${cx},181 ${cx+6},187`,
      ...rect(gold, cx-width/2+2, 189, width-4, 18)] : []),
    ...text(label, cx-width/2+6, 203, 13, active ? ink : paper, true),
  ];
  im("-size", "640x360", `xc:${ink}`,
    "(", path.join(art, map.file), "-crop", `${214*k}x${78*k}${pos(cam.x*k, cam.y*k)}`, "+repage",
    "-filter", "point", "-resize", `${214*scale}x${78*scale}!`, ")", "-geometry", "+0+0", "-composite",
    ...layer(trainer.file, trainer.fw, trainer.fh, walkerFrames(trainer, "right")[0], 0,
      footing(28) - trainer.fw*scale/2, feet(15) - trainer.fh*scale),
    ...badge("YOU", footing(28), 40, false),
    ...rect(ink, 12, 12, 162, 21), ...text("LITTLEROOT TOWN", 18, 27, 13, paper, true),
    ...rect(mint, 0, 233, 640, 3), town);

  const gif = [], panels = beats.map(([label, title, caption], i) => {
    const panel = file(`card-${i}.png`);
    im(town, ...text(`FIELD NOTES   /   ${label}`, 16, 261, 13, mint, true),
      ...text(`${String(i+1).padStart(2, "0")} / 06`, 552, 261, 13, gold, true),
      ...text(title, 15, 303, 36, paper), ...text(caption, 16, 335, 19, "#d4e5dc"), panel);
    return panel;
  });
  for (const [i, { beat, delay, cast }] of frames.entries()) {
    const draw = [];
    for (const actor of cast) {
      const { species, kind, face, x, y, fx } = actor, mon = manifest.mons[species];
      if (!actor.visible && !fx) continue;
      const cx = footing(x), ground = feet(y), col = Number(face === "right"), sz = 32 * scale;
      if (fx?.white) {
        const n = Math.round(sz*fx.size);
        draw.push(...layer(mon.iconWhite, 32, 32, col, 0, cx-n/2, ground-n, n, n, fx.white));
      }
      if (fx ? fx.sprite : actor.visible)
        draw.push(...layer(mon.icon, 32, 32, col, 0, cx-sz/2, ground-sz, sz, sz, fx?.sprite ?? 1));
      if (fx?.beam) {
        const h = Math.round(Math.max(4, 20 * fx.size) * scale), top = ground-7*scale-h;
        const opacity = fx.beam;
        draw.push(...rect(`srgba(248,48,24,${opacity})`, cx-3*scale, top, 6*scale, h),
          ...rect(`srgba(248,176,144,${opacity})`, cx-scale, top, 2*scale, h));
      }
      if (fx?.ball) {
        const { w, h, [fx.ball]: cell } = manifest.ballFrame;
        draw.push(...layer(manifest.balls[fx.sheet], w, h, cell, 0, cx+(fx.x-w/2)*scale, ground+(fx.y-h)*scale, w*scale, h*scale, fx.opacity));
      }
      if (fx?.flash) {
        const { file, fw, fh } = manifest.effects.ball_open;
        draw.push(...layer(file, fw, fh, 0, 0, cx-fw*scale/2, ground-fh*scale, fw*scale, fh*scale, fx.flash));
        const spark = manifest.effects.sparkle, drift = (fx.elapsed - 200) / 50;
        for (const dir of [-1, 1]) draw.push(...layer(spark.file, spark.fw, spark.fh, 0, 0,
          cx+(-8+dir*(9+9*drift))*scale, ground-(19+6*drift)*scale, spark.fw*scale, spark.fh*scale, fx.flash));
      }
      const label = kind === "mon" ? "AGENT" : "CHILD";
      const state = beat === 2 ? ` ${actor.status.toUpperCase()}` : "";
      draw.push(...badge(label + state, cx, state ? 108 : 64, actor.focused));
    }
    const frame = file(`frame-${i}.png`);
    im(panels[beat], ...draw, frame);
    gif.push("-delay", delay, frame);
  }
  const output = file("chapter.gif");
  im(...gif, "-filter", "point", "-resize", page, "-gravity", "center", "-background", ink, "-extent", page, "+repage",
    "-loop", 0, "-layers", "OptimizeFrame", "-layers", "OptimizeTransparency", "-set", "comment", marker, output);
  return output;
}

export function refresh(out = docs, source = path.join(docs, "demo.gif")) {
  const meta = path.join(art, "manifest.json");
  let manifest;
  try { manifest = JSON.parse(readFileSync(meta)); }
  catch (err) { if (err.code !== "ENOENT") throw err; throw Error("Missing Emerald art. Run node tools/build-art.mjs first."); }
  const tags = im("identify", "-ping", "-quiet", "-format", "%W %H %[comment]\\n", source).trimEnd().split("\n");
  const first = tags.findIndex(line => !line.endsWith(` ${marker}`));
  if (first < 0) throw Error("Expected a complete walkthrough after the field-presence chapter");
  const page = tags[first].split(" ").slice(0, 2).join("x");
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), "herdrmon-field-demo-"));
  const dest = mkdtempSync(path.join(out, ".field-demo-"));
  try {
    const chapter = renderChapter(work, manifest, page);
    // Both sequences start with a full opaque image. Keep the walkthrough's optimized
    // subframes, palettes, disposal and timings instead of re-quantizing screenshots.
    im(chapter, `${source}[${first}--1]`, "-loop", 0, path.join(dest, "demo.gif"));
    copyFileSync(chapter, path.join(dest, "field-presence.gif"));
    for (const name of ["demo.gif", "field-presence.gif"]) renameSync(path.join(dest, name), path.join(out, name));
  } finally { rmSync(work, { recursive: true, force: true }); rmSync(dest, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  refresh(...process.argv.slice(2));
