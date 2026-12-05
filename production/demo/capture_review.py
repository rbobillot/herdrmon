#!/usr/bin/env python3
"""Verify duration, sampling and screenshot/movie agreement; make a visual proof sheet.

Run after capture_live.py. --stills publishes the verified current-UI README
frames. The review sheet and individual lossless shots stay in .cache.
"""
import argparse
import io
import json
import subprocess

import imageio_ffmpeg
from PIL import Image, ImageChops, ImageDraw, ImageStat
from capture_live import OUT, ROOT, TAKE_FILES


BEATS = {
    "hero": (.7, 4.9, 11),
    "dialogue": (2.8, 6.8, 11),
    "reply": (.7, 2.8, 8.7),
    "fly": (.7, 2.8, 6.8),
    "sanctuary": (.7, 4.9, 8.7),
    "customize": (2.8, 4.9, 8.7),
    "shiny": (.7, 2.8, 11),
    "music": (2.8, 6.8, 11),
    "legends": (.7, 2.8, 6.8),
    "emulator": (.7, 2.8, 6.8),
    "panels": (.7, 2.8, 8.7),
}
NOTES = {
    "hero": "Real fixture terminal: staged login task prints incrementally above Petalburg.",
    "dialogue": "Hidden panes show actor emotes; the demo greeting opens the bottom dialogue and choices.",
    "reply": "Real quick-reply popup; a draft is typed into its input, then cancelled without submission.",
    "fly": "Live Hoenn Town Map opens and closes. No project switch is performed.",
    "sanctuary": "Actual Sanctuary dialog with the demo roster, rendered Route 117 grass, fences, trees and water.",
    "customize": "Look preferences change the chrome from Ruby to Sapphire; then the sprite picker opens.",
    "shiny": "Actual Tools UI shows 1/128, then Emerald 1/8192. The private fixture command sets the preference; no user's setting changes.",
    "music": "Live Sound preferences with original local cue indexed; volume, track list and playback controls. No soundtrack audio embedded in raw MP4.",
    "legends": "Live timed Sootopolis demo: Groudon and Kyogre face off before Rayquaza descends.",
    "emulator": "Actual non-demo ROM launcher with controls and no invented recent cartridges. No game launched in this shot.",
    "panels": "Changes and Files panels in an isolated potion-shop Git fixture.",
}


def decode(path, t, w=480):
    p = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-ss", str(t), "-i",
                        str(path), "-frames:v", "1", "-vf", f"scale={w}:-2:flags=lanczos",
                        "-c:v", "png", "-f", "image2pipe", "-"], capture_output=True, check=True)
    return Image.open(io.BytesIO(p.stdout)).convert("RGB")


def proof(name, t):
    return Image.open(OUT / "proof" / name / f"{t:04.1f}.png").convert("RGB")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stills", action="store_true")
    parser.add_argument("names", nargs="*")
    args = parser.parse_args()
    names = args.names or list(BEATS)
    report = {}
    sheet = Image.new("RGB", (480*3, len(names)*294), "#182321")
    draw = ImageDraw.Draw(sheet)
    for row, name in enumerate(names):
        path = OUT / (TAKE_FILES.get(name, name) + ".mp4")
        meta = json.loads(path.with_suffix(".json").read_text())
        n, seconds = imageio_ffmpeg.count_frames_and_secs(str(path))
        assert n == meta["duration"]*meta["fps"] and abs(seconds-meta["duration"]) < .1, (name, n, seconds)
        assert meta["private_core"].startswith("film") and meta["source_frames"] > meta["duration"]*2
        errors = []
        for col, t in enumerate(BEATS[name]):
            frame = decode(path, t)
            ref = proof(name, t).resize(frame.size, Image.Resampling.LANCZOS)
            mae = sum(ImageStat.Stat(ImageChops.difference(frame, ref)).mean)/3
            errors.append(round(mae, 2))
            # A few animated sprites need not have identical poses. A different
            # window, missing overlay or unpainted large surface should not pass.
            if mae > 11:
                raise ValueError(f"{name} at {t}s diverges from Herdr frame (MAE {mae:.1f})")
            sheet.paste(frame, (col*480, row*294+24))
            draw.text((col*480+5, row*294+5), f"{name}   {t:.1f} s", fill="white")
        report[name] = {"duration": seconds, "frames": n, "fps": meta["fps"], "source": meta["source"],
                        "herdr_version": meta["herdr_version"], "source_fps": meta["observed_source_fps"],
                        "content": NOTES[name],
                        "movie_vs_renderer_mean_error": errors}
    stem = "review" if not args.names else "review-" + "-".join(names)
    sheet.save(OUT/(stem+".jpg"), quality=89)
    (OUT/(stem+".json")).write_text(json.dumps(report, indent=2)+"\n")
    if args.stills:
        for name, take, t in (("overworld", "dialogue", 2.8), ("dialogue", "dialogue", 8.7),
                              ("sanctuary", "sanctuary", 8.7), ("sootopolis", "legends", 4.9),
                              ("emulator", "emulator", 4.9)):
            if take not in report:
                raise ValueError(f"Must verify {take} before publishing {name}")
            im = proof(take, t)
            if name == "sanctuary":
                # Sample the modal's field (not green scenery *behind* it).
                crop = im.resize((320,180)).crop((65,36,255,150))
                pixels = crop.load()
                green = sum(g > r*1.15 and g > b*1.07 for r,g,b in
                            (pixels[x,y] for y in range(crop.height) for x in range(crop.width)))
                if green < .25*crop.width*crop.height:
                    raise ValueError("Route 117 meadow failed readiness; retake Sanctuary")
            im.resize((1920,1080), Image.Resampling.LANCZOS).save(ROOT/"docs"/(name+".png"), optimize=True)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
