// The soundtrack player. The edition's full-soundtrack MP3 is indexed into tracks by
// tools/music-index.mjs (music/<edition>.json); play.sh cuts tracks out of it and plays them with
// afplay, in a hidden herdr-core terminal named "herdrmon-music". Any copy of the mod can drive it:
// the state is shared ("herdrmon.music": the track playing from, the second in it, since when), and
// the position is worked out from the clock, so nothing has to listen to the player.

import { appHome, hc, readTextFile, shared, setShared } from "herdr";

const NAME = "herdrmon-music";
const KEY = "herdrmon.music";

export async function loadIndex(edition) {
  try { return JSON.parse((await readTextFile(`${appHome()}/mods/herdrmon/music/${edition}.json`)) ?? "null"); } catch { return null; }
}

export const state = () => shared(KEY) ?? { playing: false, n: 0, at: 0, since: 0 };

/** Where the music is now: { n (0-based track), at (s into it), playing }, walking past track ends. */
export function position(index) {
  const s = state();
  if (!index) return { ...s };
  let n = s.n, at = s.at + (s.playing ? (Date.now() - s.since) / 1000 : 0);
  while (index.tracks[n] && at >= index.tracks[n].dur) { at -= index.tracks[n].dur; n++; }
  if (!index.tracks[n]) return { playing: false, n: 0, at: 0, ended: true };
  return { playing: s.playing, n, at };
}

async function stopPlayer() {
  try { await hc(["kill", NAME]); } catch { /* not running */ }
  try { await hc(["rm", NAME]); } catch { /* removed on exit */ }
}

/** Plays from track n (0-based), `at` seconds in, through to the end of the soundtrack. */
export async function play(index, n, at = 0) {
  if (!index?.tracks[n]) return;
  await stopPlayer();
  const t = index.tracks[n], perSec = (t.to - t.from) / t.dur;
  const from = Math.max(t.from, Math.min(t.to - 1, Math.round(t.from + at * perSec)));
  const ranges = [from, t.to, ...index.tracks.slice(n + 1).flatMap((x) => [x.from, x.to])];
  await hc(["run", "--bg", "--no-parent", "--no-notify", "--rm", "--name", NAME, "--",
    "sh", `${appHome()}/mods/herdrmon/play.sh`, index.file, ...ranges.map(String)]);
  setShared(KEY, { playing: true, n, at, since: Date.now() });
}

export async function pause(index) {
  const p = position(index);
  await stopPlayer();
  setShared(KEY, { playing: false, n: p.n, at: p.at, since: 0 });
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

export const stop = stopPlayer;
export const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
