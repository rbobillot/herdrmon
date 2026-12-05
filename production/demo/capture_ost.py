#!/usr/bin/env python3
"""Capture the Emerald sound chapter using a local full-soundtrack MP3.

.cache/demo-env/bin/python production/demo/capture_ost.py [path/to/album.mp3]
No download, desktop capture, system-audio recording, or installed-index reuse.
Only the selected phrase is exported; all media stays under the ignored cache.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import time

import imageio_ffmpeg
import numpy as np
import soundfile as sf

import capture_live as live
from voice import SR, write_wave

OUT = live.OUT
TITLE = "Littleroot Town"
SECONDS = 4.5
TAKE = "ost-live"


def source_file(given):
    if given:
        return given.expanduser().resolve(strict=True)
    matches = sorted((Path.home() / "Downloads").glob("*Emerald*Full Soundtrack*XQ*.mp3"))
    if len(matches) != 1:
        raise ValueError("Pass the local Pokémon Emerald full soundtrack MP3 as the argument.")
    return matches[0]


def prepare(source, index_path):
    subprocess.run(["node", str(live.ROOT / "tools/music-index.mjs"), str(source),
                    "--out", str(index_path)], check=True)
    index = json.loads(index_path.read_text())
    track = next(t for t in index["tracks"] if t["name"] == TITLE)
    if index["mode"] != "ranges" or track["dur"] < 6:
        raise ValueError("Expected the full Emerald album MP3 with a valid Littleroot Town range")

    # Decode across the chapter boundary to prime MP3's bit reservoir. The XQ
    # album has ~0.8 s of digital silence before Littleroot's opening melody.
    # Use the first sounding note, not the rounded timestamp in the chapter list.
    pre = 2.
    raw = subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-ss",
                                   str(track["start"] - pre), "-i", str(source), "-vn", "-t", "11",
                                   "-ar", str(SR), "-ac", "2", "-f", "f32le", "-"])
    x = np.frombuffer(raw, "<f4").reshape(-1, 2)[round(pre * SR):]
    onset = np.flatnonzero(abs(x[:3 * SR]).max(axis=1) > .006)
    if not len(onset):
        raise ValueError("No opening note near the indexed track boundary")
    start = max(0, int(onset[0]) - round(.002 * SR))
    cue = x[start:start + round(SECONDS * SR)].copy()
    if len(cue) != round(SECONDS * SR) or not np.any(abs(cue[:, 0] - cue[:, 1]) > .01):
        raise ValueError("Source phrase is incomplete or not stereo")
    cue[:48] *= np.linspace(0, 1, 48)[:, None]
    tail = round(.15 * SR)
    cue[-tail:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, tail)))[:, None]
    wav = OUT / "emerald-theme.wav"
    write_wave(wav, cue)
    wav_info = sf.info(wav)
    if (wav_info.frames, wav_info.samplerate, wav_info.channels) != (len(cue), SR, 2):
        raise ValueError("Wave verification failed")
    with source.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    metadata = dict(title=TITLE, album=source.stem, source_filename=source.name, source_sha256=digest,
                    track_number=track["n"], track_count=len(index["tracks"]), index_mode=index["mode"],
                    track_start_seconds=track["start"], phrase_offset_seconds=start / SR,
                    source_offset_seconds=round(track["start"] + start / SR, 6), duration=SECONDS,
                    sample_rate=SR, channels=2, frames=len(cue), selection="Opening melodic phrase after album gap",
                    fade_in_seconds=.002, fade_out_seconds=.15)
    live.dump(wav.with_suffix(".json"), metadata)
    print(f'{track["n"]:03} {TITLE}: album {metadata["source_offset_seconds"]:.3f}s, '
          f'{len(cue)} frames × {wav_info.channels} channels', flush=True)
    return metadata, index["tracks"].index(track)


def decoded_cues(movie):
    """Measure the real UI transitions in the encoded take, not its action script."""
    data = subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", str(movie),
                                    "-vf", "scale=900:-2,crop=900:180:0:0", "-pix_fmt", "rgb24",
                                    "-f", "rawvideo", "-"])
    frames = np.frombuffer(data, np.uint8).reshape(-1, 180, 900, 3)
    orange = (frames[..., 0] > 196) & (frames[..., 1] < 154) & (frames[..., 2] < 130)

    def span(x, y, w, h):
        on = orange[:, y:y+h, x:x+w].mean(axis=(1, 2)) > .4
        edges = np.flatnonzero(np.diff(on.astype(int), prepend=0, append=0))
        if len(edges) != 2:
            raise RuntimeError(f"Expected one continuous UI highlight at {x},{y}; got {edges}. Inspect the take.")
        return tuple(map(int, edges))

    # Sample solid fill inside the Sound tab (Settings opens under "Herdrmon"),
    # selected album row 006 and the active Pause button (the track list opens
    # at its default top-left place), normalized to a 900px review width.
    sound, list_row, pause = span(775, 56, 34, 15), span(165, 169, 80, 10), span(39, 39, 13, 12)
    if not (0 < sound[0] < sound[1] <= list_row[0] < pause[0]
            and len(frames) == list_row[1] == pause[1]
            and pause[1] - pause[0] >= SECONDS * live.FPS):
        raise RuntimeError(f"Insufficient uninterrupted footage: Sound {sound}, list {list_row}, Pause {pause}")
    return dict(sound_first_frame=sound[0], sound_out_frame=sound[1], list_first_frame=list_row[0],
                play_first_frame=pause[0], audition_out_frame=pause[0] + round(SECONDS * live.FPS),
                fps=live.FPS, zero_based=True, out_frames_exclusive=True)


class AlbumFixture(live.Fixture):
    def __init__(self, base, index_path, track_index, phrase):
        super().__init__(base)
        self.album_index = index_path
        self.track_index = track_index
        self.phrase = phrase
        for key, sub in (("HOME", "user"), ("TMPDIR", "tmp"), ("XDG_RUNTIME_DIR", "run")):
            p = base / sub
            p.mkdir(mode=0o700)
            self.env[key] = str(p)

    def plan(self, name):
        # Replace the stock fixture's throwaway demonstration index before
        # its first Controls bar loads. The underlying album remains in place.
        index = self.home / "herdrmon/music/emerald.json"
        index.write_bytes(self.album_index.read_bytes())
        # Resume at the exact excerpt, as if left paused at this album entry.
        # This private controller only sets the initial position. The actual
        # Sound, volume, track list and Play transport are shipped Herdr UI.
        state = dict(playing=False, n=self.track_index, at=self.phrase, since=0, vol=80, muted=False)
        controller = self.home / "mods/film-controls/main.js"
        controller.write_text('''
import { View, div } from "gpui-kit";
import { nextCommand, setShared } from "herdr";
export default class Bookmark extends View {
  init(_p, cx) {
    cx.spawn(async () => { for (;;) {
      const c = await nextCommand();
      if (c === "bookmark") setShared("herdrmon.music", ''' + json.dumps(state) + ''');
      if (c.startsWith("section:")) setShared("film.section", c.slice(8) || null);
    } });
  }
  render() { return div(); }
}
''')
        self.go.touch()
        self.dismiss()
        self.switch("Controls")
        time.sleep(1)
        self.do("film-controls.bookmark")
        self.do("film-controls.section:")
        time.sleep(.8)

        def verify_player():
            info = json.loads(self.run(live.HC, "get", "herdrmon-music", "--json"))
            s = json.loads((self.home / "shared.json").read_text())["herdrmon.music"]
            if info.get("state") != "live" or not s["playing"] or s["n"] != self.track_index or s["muted"] or not s["vol"]:
                raise RuntimeError(f"Album track not playing in private fixture: {s}")
            self.playing = dict(track_number=self.track_index + 1, title=TITLE, backend="herdrmon-music",
                                terminal_state=info["state"], volume=s["vol"], at=s["at"])

        # Each step answers a click drawn by pointer.json: Herdrmon, the Sound
        # tab, volume −/+, "Tracks ›" (closes Settings, opens the list) and Play.
        return 17, [(1., lambda: self.do("herdrmon.options")),
                    (2.2, lambda: self.do("film-controls.section:sound")),
                    (3.8, lambda: self.do("herdrmon.volume_down")),
                    (5.4, lambda: self.do("herdrmon.volume_up")),
                    (7.6, lambda: self.do("overlay.close")),
                    (7.65, lambda: self.do("herdrmon.tracks")),
                    (10.6, lambda: self.do("herdrmon.play")), (14.5, verify_player)]

    def publish(self, name, meta, tmp, dst):
        if not self.playing:
            raise RuntimeError("Cannot publish an unverified player take")
        meta["verified_playback"] = self.playing
        meta["source_actions_seconds"] = dict(options=1., sound=2.2, track_list=7.65, play=10.6)
        meta["decoded_cues"] = decoded_cues(tmp)
        super().publish(name, meta, tmp, dst)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", type=Path)
    parser.add_argument("--audio-only", action="store_true")
    parser.add_argument("--review-only", action="store_true", help="remeasure decoded UI without opening Herdr")
    args = parser.parse_args()
    if args.review_only:
        movie = OUT / f"{TAKE}.mp4"
        sidecar = movie.with_suffix(".json")
        meta = json.loads(sidecar.read_text())
        meta["decoded_cues"] = decoded_cues(movie)
        live.dump(sidecar, meta)
        print(meta["decoded_cues"])
        return
    source = source_file(args.source)
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="hf-ost-", dir="/tmp") as tmp:
        base = Path(tmp)
        index_path = base / "album.json"
        meta, n = prepare(source, index_path)
        if args.audio_only:
            return
        fixture = AlbumFixture(base, index_path, n, meta["phrase_offset_seconds"])
        try:
            fixture.start()
            fixture.take(TAKE)
        finally:
            fixture.finish()


if __name__ == "__main__":
    main()
