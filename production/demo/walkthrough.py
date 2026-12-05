"""Refresh the lightweight README walkthrough from approved video, not old stills."""
import argparse
import io
from pathlib import Path
import subprocess
import tempfile

from PIL import Image
from capture_review import decode
from film import MEDIA, ROOT


def build(media, scenes, out):
    shots = [
        ("hero", [(0.8,400), (3.3,550), (6.8,650), (10.4,800)]),
        ("panels", [(3.3,1100), (7.2,1100)]),
        ("dialogue", [(2.8,1400), (8.7,1600)]), ("reply", [(7.6,1300)]),
        ("look-live", [(1.8,800), (3.2,750), (4.9,750), (9.1,1400)]),
        ("fly", [(3.5,1300)]), ("sanctuary", [(5.4,1600)]),
        ("shiny", [(3.1,850), (8,1100)]), ("sound-live", [(11.8,1350)]),
        ("emulator", [(3.5,1250)]), ("gameplay", [(1.2,450), (3.8,450), (7.7,550)]),
        ("legends", [(3.4,730), (4.8,540), (6.8,730)]),
    ]
    frames, holds = [], []
    def append(im, hold):
        frames.append(im.convert("RGB").resize((1280,720),Image.Resampling.LANCZOS))
        holds.append(hold)
    for name, beats in shots:
        for at, ms in beats:
            im=decode(media/(name+".mp4"),at,1280)
            if name in ("dialogue","sanctuary"):
                kind="overworld" if name=="dialogue" and at<4 else name
                buf=io.BytesIO()
                im.save(buf,format="PNG")
                subprocess.run(["node", str(ROOT/"tools/capture-ready.mjs"),kind,"-"],input=buf.getvalue(),check=True)
            append(im,ms)
    for name in ("scenes.gif","rayquaza.gif"):
        with Image.open(scenes/name) as anim:
            for i in range(anim.n_frames):
                anim.seek(i)
                append(anim,anim.info.get("duration",180))
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as d:
        d=Path(d); raw=d/"tour.gif"
        frames[0].save(raw,save_all=True,append_images=frames[1:],duration=holds,loop=0,disposal=1)
        subprocess.run(["node", str(ROOT/"tools/field-demo.mjs"),str(d),str(raw)],check=True)
        (d/"demo.gif").replace(out/"demo.gif")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--footage",type=Path,default=MEDIA)
    p.add_argument("--scenes",type=Path,required=True,help="Fresh screenshots.sh output with scenes.gif and rayquaza.gif")
    p.add_argument("--out",type=Path,default=ROOT/"docs")
    a=p.parse_args()
    build(a.footage,a.scenes,a.out)
