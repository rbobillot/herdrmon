#!/usr/bin/env node
// Indexes a soundtrack for Herdrmon's music player into mods/herdrmon/music/<edition>.json.
//
//   node tools/music-index.mjs <file> [--tracks <timestamps>] [--edition emerald]
//   node tools/music-index.mjs <folder> [--tracks <timestamps>] [--edition emerald]
//
// Modes:
//   - Single MP3 (with built-in tracklist, --tracks <file>, or <audio>.tracks beside it):
//     snaps each start to the nearest silence gap in the MP3 frames and writes byte ranges ("ranges").
//   - Single non-MP3 (m4a, wav, aiff, flac, aac, caf):
//     uses exact timestamps without MP3 frame-snapping ("segments").
//   - Folder of per-track audio files (mp3, m4a, wav, aiff, flac, ...):
//     matches files strictly by track number then unambiguously by name, and queues files ("files").
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIO_EXTS, matchTrackFiles, parseAfinfoDuration, parseTracksFile, probeHeaderDuration } from "./lib/music.mjs";
import { createProgress } from "./lib/progress.mjs";

const progress = createProgress();

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i < 0 ? undefined : argv[i + 1]; };
const target = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!target) {
  console.error("usage: node tools/music-index.mjs <file-or-folder> [--tracks <timestamps>] [--edition emerald] [--out <file.json>]");
  process.exit(2);
}

const EDITION = opt("edition") ?? "emerald";
const TRACKS_OPT = opt("tracks");
const out = resolve(opt("out") ?? join(REPO, "mods", "herdrmon", "music", `${EDITION}.json`));

async function editionTracks() {
  const edPath = join(REPO, "mods", "herdrmon", "editions", `${EDITION}.js`);
  if (!existsSync(edPath)) return null;
  const mod = (await import(edPath)).default;
  return mod?.soundtrack?.tracks ?? null;
}

function loadTracksList(tracksPath) {
  const parsed = parseTracksFile(readFileSync(tracksPath, "utf8"));
  if (!parsed.length) {
    console.error(`no timestamps found in ${tracksPath} (expected lines like "0:00 Title Screen")`);
    process.exit(1);
  }
  return parsed;
}

function mp3Frames(file) {
  const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], RATES = [44100, 48000, 32000];
  const data = readFileSync(file);
  let off = data.toString("latin1", 0, 3) === "ID3" ? 10 + ((data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9]) : 0;
  const bitsAt = (start, pos, n) => { let v = 0; for (let i = 0; i < n; i++) { const b = pos + i; v = (v << 1) | ((data[start + (b >> 3)] >> (7 - (b & 7))) & 1); } return v; };
  const frames = [];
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
  return { data, frames, fps: rate / 1152 };
}

function audioDuration(file) {
  const ext = extname(file).toLowerCase();
  if (process.platform === "darwin") {
    try {
      const text = execFileSync("afinfo", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      const d = parseAfinfoDuration(text);
      if (d != null && d > 0) return d;
    } catch {}
  }
  try {
    const text = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const d = Number(String(text).trim());
    if (Number.isFinite(d) && d > 0) return d;
  } catch {}
  if (ext === ".mp3") {
    const { frames, fps } = mp3Frames(file);
    if (frames.length) return frames.length / fps;
  }
  const hdr = probeHeaderDuration(readFileSync(file), ext);
  if (hdr != null && hdr > 0) return hdr;
  console.error(`could not determine audio duration for ${file} (install ffmpeg/ffprobe, or use .mp3/.wav/.aiff/.flac)`);
  process.exit(1);
}

const st = statSync(target);

if (st.isDirectory()) {
  const entries = readdirSync(target, { withFileTypes: true });
  const files = entries
    .filter((d) => d.isFile() && !d.name.startsWith(".") && AUDIO_EXTS.has(extname(d.name).toLowerCase()))
    .map((d) => resolve(target, d.name))
    .sort();
  if (!files.length) {
    console.error(`no supported audio files (${[...AUDIO_EXTS].join(", ")}) found in ${target}`);
    process.exit(1);
  }

  let trackEntries = null;
  if (TRACKS_OPT) {
    trackEntries = loadTracksList(TRACKS_OPT);
  } else {
    const dotTracks = entries.filter((d) => d.isFile() && d.name.endsWith(".tracks")).map((d) => join(target, d.name));
    if (dotTracks.length === 1) trackEntries = loadTracksList(dotTracks[0]);
    else if (existsSync(join(target, "tracks.txt"))) trackEntries = loadTracksList(join(target, "tracks.txt"));
    else trackEntries = await editionTracks();
  }
  if (!trackEntries?.length) {
    console.error(`no tracklist found for edition "${EDITION}". Pass --tracks <timestamps-file>.`);
    process.exit(1);
  }

  const res = matchTrackFiles(files, trackEntries);
  if (!res.matched.length) {
    console.error(`0/${trackEntries.length} tracks matched in ${target}.`);
    if (res.unmatchedFiles.length) console.error(`Unmatched files: ${res.unmatchedFiles.join(", ")}`);
    process.exit(1);
  }

  const tracks = res.matched.map((m) => ({
    n: m.n,
    name: m.name,
    dur: +audioDuration(m.file).toFixed(2),
    file: m.file,
  }));
  const duration = +tracks.reduce((sum, t) => sum + t.dur, 0).toFixed(2);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ mode: "files", dir: resolve(target), duration, tracks }));

  progress.info(`${tracks.length}/${trackEntries.length} tracks matched from ${resolve(target)}, ${Math.round(duration / 60)} min → ${out}`);
  if (res.unmatchedFiles.length) {
    progress.info(`Unmatched files (${res.unmatchedFiles.length}): ${res.unmatchedFiles.join(", ")}`);
  }
  if (res.unmatchedTracks.length) {
    const preview = res.unmatchedTracks.slice(0, 15).map((t) => `${String(t.n).padStart(3, "0")} ${t.name}`).join(", ");
    const more = res.unmatchedTracks.length > 15 ? ` … (+${res.unmatchedTracks.length - 15} more)` : "";
    progress.info(`Missing tracks (${res.unmatchedTracks.length}): ${preview}${more}`);
  }
  process.exit(0);
}

// Single-file mode
const ext = extname(target).toLowerCase();
if (!AUDIO_EXTS.has(ext)) {
  console.error(`unsupported audio format "${ext}" (supported: ${[...AUDIO_EXTS].join(", ")})`);
  process.exit(1);
}

const siblingTracks = join(dirname(target), `${basename(target, ext)}.tracks`);
const tracksPath = TRACKS_OPT ?? (existsSync(siblingTracks) ? siblingTracks : null);
const rawTracks = tracksPath ? loadTracksList(tracksPath) : await editionTracks();
if (!rawTracks?.length) {
  console.error(`no tracklist found for edition "${EDITION}". Pass --tracks <timestamps-file> or place ${basename(siblingTracks)} next to the audio.`);
  process.exit(1);
}

if (ext === ".mp3") {
  progress.step(`reading ${basename(target)} and matching ${rawTracks.length} tracks to its gaps`);
  const { data, frames, fps } = mp3Frames(target);
  if (frames.length < 100) { console.error("no MP3 frames found"); process.exit(1); }
  const frameAt = (sec) => Math.max(0, Math.min(frames.length - 1, Math.round(sec * fps)));

  // Gap ends: where sound comes back after >= 0.5 s under a quarter of the median.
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

  const starts = rawTracks.map(([sec]) => (sec === 0 ? 0 : snap(sec)));
  const tracks = rawTracks.map(([, name], i) => {
    const a = starts[i], b = starts[i + 1] ?? frames.length;
    return { n: i + 1, name, start: +(a / fps).toFixed(2), dur: +((b - a) / fps).toFixed(2), from: frames[a][0], to: b < frames.length ? frames[b][0] : data.length };
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ mode: "ranges", file: resolve(target), duration: +(frames.length / fps).toFixed(2), tracks }));
  const moved = tracks.filter((t, i) => Math.abs(t.start - rawTracks[i][0]) > 0.5).length;
  progress.info(`${tracks.length} tracks (${moved} starts snapped to the audio's gaps), ${Math.round(frames.length / fps / 60)} min → ${out}`);
} else {
  const duration = +audioDuration(target).toFixed(2);
  const tracks = rawTracks.map(([sec, name], i) => {
    const start = Math.max(0, Math.min(duration, sec));
    const next = i + 1 < rawTracks.length ? Math.max(start, Math.min(duration, rawTracks[i + 1][0])) : duration;
    return { n: i + 1, name, start: +start.toFixed(2), dur: +Math.max(0.1, next - start).toFixed(2) };
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ mode: "segments", file: resolve(target), duration, tracks }));
  progress.info(`${tracks.length} tracks (exact timestamps, ${ext}), ${Math.round(duration / 60)} min → ${out}`);
}
