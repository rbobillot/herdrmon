#!/usr/bin/env node
// Indexes an edition's full-soundtrack MP3 (one long file) into tracks, for the music player.
//
//   node tools/music-index.mjs <file.mp3> [--edition emerald]
//
// The track names and start times are the edition's (editions/<key>.js, soundtrack.tracks). Each
// start is snapped to the nearest real gap in the audio, found without decoding: an MP3 frame's side
// information says how many bits of sound it carries (part2_3_length), and silence carries almost
// none. Byte ranges are frame-aligned, so the player can cut a track out of the file for afplay.
// Writes mods/herdrmon/music/<edition>.json (not in git: it points at your file).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2), opt = (n) => { const i = argv.indexOf(`--${n}`); return i < 0 ? undefined : argv[i + 1]; };
const file = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!file) { console.error("usage: node tools/music-index.mjs <file.mp3> [--edition emerald]"); process.exit(2); }
const EDITION = opt("edition") ?? "emerald";
const { soundtrack } = (await import(`../mods/herdrmon/editions/${EDITION}.js`)).default;

const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], RATES = [44100, 48000, 32000];
const data = readFileSync(file);

// Skip an ID3v2 tag, then walk the frames (MPEG-1 Layer III).
let off = data.toString("latin1", 0, 3) === "ID3" ? 10 + ((data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9]) : 0;
const bitsAt = (start, pos, n) => { let v = 0; for (let i = 0; i < n; i++) { const b = pos + i; v = (v << 1) | ((data[start + (b >> 3)] >> (7 - (b & 7))) & 1); } return v; };
const frames = []; // [byte offset, bits of sound]
let rate = 44100;
while (off + 36 < data.length) {
  if (data[off] !== 0xff || (data[off + 1] & 0xfe) !== 0xfa) { off++; continue; }
  const h2 = data[off + 2], br = BITRATES[h2 >> 4] * 1000, sr = RATES[(h2 >> 2) & 3];
  if (!br || !sr) { off++; continue; }
  rate = sr;
  const mono = data[off + 3] >> 6 === 3, si = off + 4 + (data[off + 1] & 1 ? 0 : 2);
  let pos = 9 + (mono ? 5 : 3) + (mono ? 4 : 8), sound = 0;
  for (let g = 0; g < 2; g++) for (let c = 0; c < (mono ? 1 : 2); c++) { sound += bitsAt(si, pos, 12); pos += 59; }
  frames.push([off, sound]);
  off += Math.floor((144 * br) / sr) + ((h2 >> 1) & 1);
}
if (frames.length < 100) { console.error("no MP3 frames found"); process.exit(1); }
const fps = rate / 1152, frameAt = (sec) => Math.max(0, Math.min(frames.length - 1, Math.round(sec * fps)));

// Gap ends: where sound comes back after ≥ 0.5 s under a quarter of the median.
const median = frames.map((f) => f[1]).sort((a, b) => a - b)[frames.length >> 1], quiet = median / 4;
const gapEnds = [];
let run = 0;
for (let i = 0; i < frames.length; i++) {
  if (frames[i][1] < quiet) { run++; continue; }
  if (run >= fps / 2) gapEnds.push(i);
  run = 0;
}
const snap = (sec) => {
  const f = frameAt(sec);
  let best = f;
  for (const g of gapEnds) if (Math.abs(g - f) <= 3 * fps && Math.abs(g - f) < Math.abs(best - f)) best = g;
  return best;
};

const starts = soundtrack.tracks.map(([sec]) => (sec === 0 ? 0 : snap(sec)));
const tracks = soundtrack.tracks.map(([, name], i) => {
  const a = starts[i], b = starts[i + 1] ?? frames.length;
  return { n: i + 1, name, start: +(a / fps).toFixed(2), dur: +((b - a) / fps).toFixed(2), from: frames[a][0], to: b < frames.length ? frames[b][0] : data.length };
});
const out = join(REPO, "mods", "herdrmon", "music", `${EDITION}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ file: resolve(file), duration: +(frames.length / fps).toFixed(2), tracks }));
const moved = tracks.filter((t, i) => Math.abs(t.start - soundtrack.tracks[i][0]) > 0.5).length;
console.log(`${tracks.length} tracks (${moved} starts snapped to the audio's gaps), ${Math.round(frames.length / fps / 60)} min → ${out}`);
