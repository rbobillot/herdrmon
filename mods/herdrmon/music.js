// The soundtrack player. tools/music-index.mjs indexes a full-soundtrack file or folder of
// tracks into music/<edition>.json; play.sh plays ranges, timed segments, or per-track files via
// afplay / AVAudioPlayer in a hidden herdr-core terminal named "herdrmon-music". Any copy of the
// mod drives it through shared("herdrmon.music") and computes position from the clock.

import { appHome, hc, readTextFile, shared, setShared, window } from "herdr";

const NAME = "herdrmon-music";
const KEY = "herdrmon.music";
let volSeq = 0;
let playSeq = 0;
let syncing = false;

export async function loadIndex(edition) {
  for (const path of [`${appHome()}/herdrmon/music/${edition}.json`, `${appHome()}/mods/herdrmon/music/${edition}.json`]) {
    try {
      const raw = await readTextFile(path);
      if (raw) return JSON.parse(raw);
    } catch {}
  }
  return null;
}

export const state = () => shared(KEY) ?? { playing: false, n: 0, at: 0, since: 0, vol: 100, muted: false };
export const volumeOf = (s = state()) => Math.max(0, Math.min(100, Math.round(Number(s?.vol ?? 100))));
export const isMuted = (s = state()) => !!s?.muted;
// afplay -v is linear gain, so curve 0..100 so low steps stay quiet.
export const gain = (vol, muted) => (muted || vol <= 0 ? 0 : Math.pow(Math.max(0, Math.min(100, vol)) / 100, 2.5));

/** Map a 1-based edition track number `num` to its 0-based index in `index.tracks` (or -1). */
export function trackIndex(index, num) {
  if (!index?.tracks?.length || !num) return -1;
  const exact = index.tracks.findIndex((t) => t.n === num);
  if (exact >= 0) return exact;
  return num >= 1 && num <= index.tracks.length ? num - 1 : -1;
}

/** Where the music is now: { n (0-based track), at (s into it), playing, vol, muted }, walking past track ends. */
export function position(index) {
  const s = state(), vol = volumeOf(s), muted = isMuted(s);
  if (!index) return { ...s, vol, muted };
  const advancing = s.playing && s.since > 0 && !muted && vol > 0;
  let n = s.n, at = s.at + (advancing ? (Date.now() - s.since) / 1000 : 0);
  while (index.tracks[n] && at >= index.tracks[n].dur) { at -= index.tracks[n].dur; n++; }
  if (!index.tracks[n]) return { playing: false, n: 0, at: 0, ended: true, vol, muted };
  return { playing: s.playing, n, at, vol, muted };
}

async function stopPlayer() {
  playSeq++;
  try { await hc(["kill", NAME]); } catch { /* not running */ }
  try { await hc(["rm", NAME]); } catch { /* removed on exit */ }
}

function playArgs(index, n, at, g) {
  const isWin = window()?.platform === "windows";
  const runner = isWin
    ? ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/herdrmon/play.ps1`]
    : ["sh", `${appHome()}/mods/herdrmon/play.sh`];
  const t = index.tracks[n];
  const mode = index.mode ?? (t?.file ? "files" : t?.from != null ? "ranges" : "segments");
  if (mode === "files") {
    const startAt = Math.max(0, Math.min(Math.max(0, t.dur - 0.2), at));
    const pairs = [startAt.toFixed(2), t.file, ...index.tracks.slice(n + 1).flatMap((x) => ["0", x.file])];
    return [...runner, "files", g.toFixed(4), ...pairs];
  }
  if (mode === "segments") {
    const firstStart = Math.max(0, t.start + at);
    const firstDur = Math.max(0.2, t.dur - at);
    const pairs = [firstStart.toFixed(2), firstDur.toFixed(2), ...index.tracks.slice(n + 1).flatMap((x) => [x.start.toFixed(2), x.dur.toFixed(2)])];
    return [...runner, "segments", index.file, g.toFixed(4), ...pairs];
  }
  const perSec = (t.to - t.from) / Math.max(0.1, t.dur);
  const from = Math.max(t.from, Math.min(Math.max(t.from, t.to - 4096), Math.round(t.from + at * perSec)));
  const ranges = [from, t.to, ...index.tracks.slice(n + 1).flatMap((x) => [x.from, x.to])];
  return [...runner, "ranges", index.file, g.toFixed(4), ...ranges.map(String)];
}

/** Plays from track n (0-based), `at` seconds in, through to the end of the soundtrack. */
export async function play(index, n, at = 0) {
  if (!index?.tracks[n]) return;
  const cur = state(), vol = volumeOf(cur), muted = isMuted(cur), g = gain(vol, muted);
  await stopPlayer();
  if (g > 0) {
    await hc(["run", "--bg", "--no-parent", "--no-notify", "--rm", "--name", NAME, "--", ...playArgs(index, n, at, g)]);
  }
  setShared(KEY, { playing: true, n, at, since: g > 0 ? Date.now() : 0, vol, muted });
}

export async function pause(index) {
  const p = position(index);
  await stopPlayer();
  setShared(KEY, { playing: false, n: p.n, at: p.at, since: 0, vol: p.vol, muted: p.muted });
}

export async function toggle(index) {
  const p = position(index);
  return p.playing ? pause(index) : play(index, p.n, p.at);
}

export const skip = (index, by) => {
  const p = position(index), n = (p.n + by + index.tracks.length) % index.tracks.length;
  // Back within the first 3 s of a track goes to the one before; later, to this one's start.
  return play(index, by < 0 && p.at > 3 ? p.n : n, 0);
};

export function setVolume(index, nextVol, cx) {
  const p = position(index);
  const vol = Math.max(0, Math.min(100, Math.round(nextVol)));
  const muted = vol === 0;
  setShared(KEY, { playing: p.playing, n: p.n, at: p.at, since: p.playing && vol > 0 ? Date.now() : 0, vol, muted });
  if (!index || !p.playing) return;
  const seq = ++volSeq;
  if (vol === 0) { stopPlayer(); return; }
  const apply = () => {
    if (seq !== volSeq) return;
    const cur = position(index);
    if (cur.playing && !cur.muted && cur.vol > 0) play(index, cur.n, cur.at);
  };
  if (cx?.timer) cx.timer.after(180, apply);
  else apply();
}

export async function toggleMute(index) {
  const p = position(index);
  const muted = !p.muted;
  volSeq++;
  if (muted) {
    await stopPlayer();
    setShared(KEY, { playing: p.playing, n: p.n, at: p.at, since: 0, vol: p.vol, muted: true });
  } else {
    const vol = p.vol > 0 ? p.vol : 50;
    setShared(KEY, { playing: p.playing, n: p.n, at: p.at, since: p.playing ? Date.now() : 0, vol, muted: false });
    if (p.playing) await play(index, p.n, p.at);
  }
}

export const stop = stopPlayer;
export const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Clears stale `playing: true` in shared state if the background player terminal has exited. */
export async function sync(index) {
  if (!index || syncing) return;
  const cur = state(), vol = volumeOf(cur), muted = isMuted(cur);
  if (!cur.playing || cur.since <= 0 || muted || vol <= 0) return;
  const seq = playSeq;
  syncing = true;
  try {
    const res = await hc(["get", NAME, "--json"]);
    let info = null;
    try { info = res?.stdout ? JSON.parse(res.stdout) : null; } catch {}
    const gone = res?.code === 3 || info?.error?.kind === "not_found" || (info?.state && info.state !== "live");
    if (!gone || seq !== playSeq) return;
    const latest = state();
    if (latest.playing && latest.since === cur.since && latest.n === cur.n) {
      const p = position(index);
      setShared(KEY, { playing: false, n: p.n, at: p.at, since: 0, vol: p.vol, muted: p.muted });
    }
  } catch { /* ignore transient hc failure */ } finally {
    syncing = false;
  }
}
