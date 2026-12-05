import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { captureProblem } from "./capture-ready.mjs";
import { blank, encode } from "./lib/png.mjs";

// Draw test buffers only. No Herdr process, private photos or art bake required.
const turf = (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [115, 197, 164] : [131, 197, 98];
const solid = rgb => () => rgb;
function fill(frame, x0, y0, x1, y1, color) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++)
    frame.data.set([...color(x, y), 255], (y * frame.w + x) * 4);
  return frame;
}
const town = () => fill(blank(800, 450), 0, 0, 800, 450, turf);

test("Sanctuary tests the meadow, not the surrounding town, floating card, or a few sprites", () => {
  const image = town();
  fill(image, 250, 130, 550, 320, solid([18, 30, 26]));
  fill(image, 350, 170, 450, 204, solid([248, 248, 248]));
  fill(image, 392, 214, 408, 230, turf);
  assert.match(captureProblem("sanctuary", image), /no textured meadow/);
  fill(image, 250, 130, 550, 320, solid([115, 197, 164]));
  assert.match(captureProblem("sanctuary", image), /no textured meadow/);
  fill(image, 250, 130, 550, 320, turf);
  fill(image, 350, 170, 450, 204, solid([248, 248, 248]));
  assert.equal(captureProblem("sanctuary", image), null);
});

test("town and greeting are distinct; a white card over an actor isn't bottom dialogue", () => {
  const image = town();
  assert.equal(captureProblem("overworld", image), null);
  assert.match(captureProblem("dialogue", image), /missing bottom text box/);
  fill(image, 390, 160, 540, 245, solid([248, 248, 248]));
  assert.match(captureProblem("overworld", image), /large speech cards/);
  assert.match(captureProblem("dialogue", image), /missing bottom text box/);
  fill(image, 390, 160, 540, 245, turf);
  fill(image, 240, 397, 790, 442, solid([255, 255, 255]));
  assert.equal(captureProblem("dialogue", image), null);
  assert.match(captureProblem("overworld", image), /unexpected bottom text box/);
  fill(image, 250, 80, 600, 370, solid([29, 57, 91]));
  assert.match(captureProblem("dialogue", image), /no textured Petalburg/);
});

test("a cold Sanctuary retries, then stops the driver without replacing any published assets", {
  skip: process.platform === "win32", // screenshots.sh is a POSIX capture tool
}, t => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdrmon-shots-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ["bin", "home/layouts", "out"]) mkdirSync(path.join(dir, sub), { recursive: true });
  const env = { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, FIXTURE: dir, HERDR_APP_HOME: `${dir}/home` };
  const write = (name, data, mode = 0o644) => writeFileSync(path.join(dir, name), data, { mode });
  const terrain = town();
  write("town.png", encode(terrain));
  write("greeting.png", encode(fill(terrain, 240, 397, 790, 442, solid([255, 255, 255]))));
  write("cold.png", encode(fill(terrain, 250, 130, 550, 320, solid([18, 30, 26]))));
  write("out/preview.png", "previous hero");
  write("out/sanctuary.png", "previous meadow");
  write("bin/perl", "#!/bin/sh\nexit 0\n", 0o755); // skip the driver's naps
  write("bin/hc", "#!/bin/sh\necho 'Testing session refresh'\n", 0o755);
  write("bin/herdr-app", `#!/bin/sh
set -eu
case "$1" in
  status)
    overlays='[]'
    if [ -f "$FIXTURE/open" ]; then overlays='["sanctuary"]'; fi
    printf '{"layout": "old", "space": "old", "overlays": %s}\\n' "$overlays";;
  do) case "$2" in
    space.new) echo '{"space": "demo", "terminal": "fixture"}';;
    herdrmon.sanctuary) touch "$FIXTURE/open";;
    overlay.close) rm -f "$FIXTURE/open";;
  esac;;
  shot)
    case "$2" in
      */dialogue-*.png) src=greeting;;
      */warm-sanctuary.png|*/sanctuary-*.png) src=cold; basename "$2" >> "$FIXTURE/attempts";;
      *) src=town;;
    esac
    cp "$FIXTURE/$src.png" "$2";;
esac
`, 0o755);
  const run = spawnSync("sh", [path.join(import.meta.dirname, "screenshots.sh"), `${dir}/out`], { env, encoding: "utf8" });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /No usable sanctuary frame after 8 attempts/);
  assert.deepEqual(readFileSync(`${dir}/attempts`, "utf8").trim().split("\n"),
    ["warm-sanctuary.png", ...Array.from({ length: 8 }, (_, i) => `sanctuary-${i+1}.png`)]);
  assert.deepEqual(readdirSync(`${dir}/out`).sort(), ["preview.png", "sanctuary.png"]);
  assert.equal(readFileSync(`${dir}/out/preview.png`, "utf8"), "previous hero");
  assert.equal(readFileSync(`${dir}/out/sanctuary.png`, "utf8"), "previous meadow");
});
