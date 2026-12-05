"""Export an uninterrupted pair of feature chapters for a quick editorial review."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from film import FF, STEM


def export(folder, first, last, destination):
    edit=json.loads((folder/(STEM+".edit.json")).read_text())
    cuts=edit["cuts"]
    a=next(c["start_frame"] for c in cuts if c["shot"]==first)
    b=max(c["start_frame"]+c["frames"] for c in cuts if c["shot"]==last)
    if b<=a:
        raise ValueError(f"{last} precedes {first}")
    fps=edit["fps"]
    # Decode precisely from the requested frame, even when it isn't a keyframe.
    # Discard full-film chapters rather than carrying their unshifted timestamps.
    movie=folder/(STEM+".mp4")
    if destination.resolve()==movie.resolve():
        raise ValueError("Choose a preview path distinct from the feature master")
    destination.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        preview=Path(tmp)/"preview.mp4"
        subprocess.run([FF,"-v","error","-nostdin","-ss",f"{a/fps:.9f}","-i",str(movie),
                        "-t",f"{(b-a)/fps:.9f}","-map","0:v:0","-map","0:a:0","-map_chapters","-1",
                        "-map_metadata","-1","-c:v","libx264","-crf","16","-preset","veryfast",
                        "-c:a","aac","-b:a","208k","-metadata:s:a:0","language=eng",
                        "-movflags","+faststart",str(preview)],check=True)
        subprocess.run([FF,"-v","error","-xerror","-i",str(preview),"-f","null","-"],check=True)
        preview.replace(destination)
    print(f"{destination}: {(b-a)/fps:.2f}s")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("first")
    p.add_argument("last")
    p.add_argument("output",type=Path)
    p.add_argument("--master-dir",type=Path,default=Path.home()/"Downloads/Herdrmon-Demo")
    a=p.parse_args()
    export(a.master_dir,a.first,a.last,a.output)
