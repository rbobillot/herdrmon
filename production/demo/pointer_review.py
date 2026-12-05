"""Measure and review the demonstrator's pointer.

  grid CLIP T [T ...]     gridded full-size frames (5% lines) to read control positions
  review OUT [--hovers]   crops of the encoded film around every click (or hover) key

Positions in pointer.json are fractions of the recorded window; read them off
`grid` frames, then check the encoded result with `review`.
"""
import argparse
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont

import film
import pointer
from voice import WORK

MEDIA = WORK / "pointer-feature"
SHEETS = WORK / "pointer-review"


def grab(movie, t, size=None):
    vf = ["-vf", f"scale={size[0]}:{size[1]}"] if size else []
    raw = subprocess.check_output([film.FF, "-v", "error", "-ss", f"{t:.3f}", "-i", str(movie), "-frames:v", "1",
                                   *vf, "-f", "image2pipe", "-vcodec", "png", "-"])
    from io import BytesIO
    return Image.open(BytesIO(raw)).convert("RGB")


def grid(media, clip, times):
    SHEETS.mkdir(parents=True, exist_ok=True)
    try:
        face = ImageFont.truetype("Menlo.ttc", 14)
    except OSError:
        face = ImageFont.load_default()
    for t in times:
        im = grab(media/f"{clip}.mp4", t)
        d = ImageDraw.Draw(im, "RGBA")
        w, h = im.size
        for i in range(1, 20):
            alpha = 160 if i % 2 == 0 else 90
            d.line((w*i/20, 0, w*i/20, h), fill=(255, 0, 255, alpha))
            d.line((0, h*i/20, w, h*i/20), fill=(255, 0, 255, alpha))
            d.text((w*i/20+2, 2), str(i*5), fill=(255, 0, 255), font=face)
            d.text((2, h*i/20+2), str(i*5), fill=(255, 0, 255), font=face)
        out = SHEETS/f"grid-{clip}-{t:g}.png"
        im.save(out)
        print(out)


def review(out, media, hovers):
    edl = json.loads((out/f"{film.STEM}.edit.json").read_text())
    movie = out/f"{film.STEM}.mp4"
    tiles = []
    for c in (c for c in edl["cuts"] if "source" in c):
        clip = Path(c["source"]).stem
        W, H = film.source_size(media/c["source"])
        for key in pointer.tracks().get(clip, []):
            wanted = len(key) < 4 if hovers else len(key) > 3 and key[3] == "click"
            if not wanted or not c["source_in"] <= key[0] <= c["source_in"]+c["source_seconds"]:
                continue
            t = (c["start_frame"] + (key[0]-c["source_in"])*c["frames"]/c["source_seconds"])/film.FPS + .06
            cx, cy, cw, ch = c["crop"]
            fw, fh = film.FRAME
            s = min(fw/(W*cw), fh/(H*ch))
            dw, dh = W*cw*s, H*ch*s
            px, py = 16+(fw-dw)/2+(key[1]-cx)/cw*dw, 77+(fh-dh)/2+(key[2]-cy)/ch*dh
            tile = Image.new("RGB", (300, 240))
            tile.paste(grab(movie, t).crop((int(px)-150, int(py)-110, int(px)+150, int(py)+110)))
            ImageDraw.Draw(tile).text((4, 224), f"{t:6.2f}s {clip}@{key[0]}", fill="#ff0")
            tiles.append(tile)
    cols = 6
    sheet = Image.new("RGB", (cols*300, max(1, (len(tiles)+cols-1)//cols)*240))
    for i, tile in enumerate(tiles):
        sheet.paste(tile, ((i % cols)*300, (i//cols)*240))
    SHEETS.mkdir(parents=True, exist_ok=True)
    dest = SHEETS/("hovers.jpg" if hovers else "clicks.jpg")
    sheet.save(dest)
    print(len(tiles), "keys:", dest)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--footage", type=Path, default=MEDIA)
    sub = p.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("grid")
    g.add_argument("clip")
    g.add_argument("times", type=float, nargs="+")
    r = sub.add_parser("review")
    r.add_argument("out", type=Path)
    r.add_argument("--hovers", action="store_true")
    a = p.parse_args()
    if a.cmd == "grid":
        grid(a.footage, a.clip, a.times)
    else:
        review(a.out, a.footage, a.hovers)


if __name__ == "__main__":
    main()
