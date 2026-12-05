// Pixel checks for the fixed Emerald docs fixtures, not a general scene classifier.
//   node tools/capture-ready.mjs sanctuary shot.png   (use - to read PNG on stdin)
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { decode } from "./lib/png.mjs";

const paper = (r, g, b) => r > 235 && g > 235 && b > 213 && Math.abs(r - g) < 12;

export function captureProblem(kind, { w, h, data }) {
  if (w < 320 || h < 200) return "frame too small";
  const meadow = kind === "sanctuary";
  if (!meadow && kind !== "overworld" && kind !== "dialogue") throw Error(`Unknown fixture: ${kind}`);
  // Sanctuary is a centered 900×580 logical-pixel modal. Cap the sample radius so
  // the town BEHIND it can't pass the check, even on a large desktop window.
  // Likewise check the middle of town, not just its bright outer edges when
  // an onboarding window covers the playfield.
  const cx = w * (meadow ? 0.5 : 0.59), cy = h * 0.5;
  const rx = meadow ? Math.min(w * 0.13, 200) : Math.min(w * 0.12, 260);
  const ry = meadow ? Math.min(h * 0.12, 120) : h * 0.18;
  const greens = new Map();
  let grass = 0, cards = 0;
  const nx = 80, ny = 40, samples = nx * ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = Math.floor(cx - rx + (i + 0.5) * 2 * rx / nx);
    const y = Math.floor(cy - ry + (j + 0.5) * 2 * ry / ny);
    const p = (y * w + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
    if (data[p + 3] < 240) continue;
    if (g > 95 && g > r + 15 && g > b + 12) {
      grass++;
      const shade = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      greens.set(shade, (greens.get(shade) || 0) + 1);
    }
    if (paper(r, g, b)) cards++;
  }
  // Require area AND texture: a few sprites on black or a flat fallback isn't terrain.
  if (grass < samples * 0.15 || [...greens.values()].filter(n => n >= samples * 0.01).length < 2)
    return `no textured ${meadow ? "meadow inside the Sanctuary" : "Petalburg terrain"} (${Math.round(grass * 100 / samples)}% green)`;
  if (meadow) return null;
  if (kind === "overworld" && cards > samples * 0.15) return "large speech cards cover the actors";
  // Frame 1 has a broad white text box at the foot of World only in the greeting fixture.
  let bottomBox = false;
  for (let y = Math.floor(h * 0.70); !bottomBox && y < h; y += 2) {
    let light = 0;
    for (let i = 0; i < nx; i++) {
      const x = Math.floor(w * (0.50 + (i + 0.5) / nx * 0.40));
      const p = (y * w + x) * 4;
      if (data[p + 3] >= 240 && paper(data[p], data[p + 1], data[p + 2])) light++;
    }
    bottomBox = light > nx * 0.85;
  }
  if (bottomBox !== (kind === "dialogue")) return bottomBox ? "unexpected bottom text box" : "missing bottom text box";
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , kind, path, statusFlag] = process.argv;
  try {
    // The pixel check only tests readiness *inside* the expected UI. A bare
    // town is green too: confirm modal state when the capture driver is present.
    if (statusFlag === "--status") {
      const { overlays = [] } = JSON.parse(readFileSync(0, "utf8"));
      if (!!overlays.length !== (kind === "sanctuary"))
        throw Error(kind === "sanctuary" ? "Sanctuary overlay is not open" : "another window covers the town");
    }
    const problem = captureProblem(kind, decode(readFileSync(path === "-" ? 0 : path)));
    if (problem) throw Error(problem);
  } catch (error) {
    console.error(`${kind}: ${error.message}`);
    process.exitCode = 1;
  }
}
