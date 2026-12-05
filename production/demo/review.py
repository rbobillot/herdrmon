"""Local editorial checks: compare the *exported* audio against its expected lines.

Optional: pip install pywhispercpp==1.5.1; supply a multilingual whisper.cpp model.
ASR mistakes on character or place names are not evidence of a bad voice match.
"""
import argparse
from difflib import SequenceMatcher
import re
import subprocess
import unicodedata

import numpy as np
from imageio_ffmpeg import get_ffmpeg_exe

from render import SR, timeline


def words(text):
    s = unicodedata.normalize("NFKD", text.lower().replace("’","'"))
    return re.findall(r"[a-z0-9]+", "".join(c for c in s if not unicodedata.combining(c)))


def inspect(lang, path, model, pace=1, feature=False):
    from pywhispercpp.model import Model
    transcriber = Model(str(model), n_threads=4, print_progress=False, print_realtime=False)
    args = [get_ffmpeg_exe(), "-v","error","-xerror","-i",str(path),"-vn","-ac","1","-ar","16000","-f","f32le","-"]
    audio = np.frombuffer(subprocess.check_output(args),dtype="<f4")
    if feature:
        if lang != "en":
            raise ValueError("The feature master is English only")
        from film import load_edit
        shots, waves = timeline(lang, pace, load_edit())
    else:
        shots, waves = timeline(lang, pace)
    expected = shots[-1].end/SR
    low, high = (120, 180) if feature else (60, 90)
    if not low<=expected<=high or abs(len(audio)/16000-expected)>.12:
        raise ValueError(f"Mismatch between script timeline ({expected:.2f}s) and export ({len(audio)/16000:.2f}s)")
    k = 0
    for sh in shots:
        for i, text in enumerate(sh.scene[lang]["lines"]):
            st,a = waves[k]; k+=1
            start=max(0,round((st/SR-.10)*16000))
            end=round(((st+len(a))/SR+.12)*16000)
            clip=np.pad(audio[start:end], (3200,4800))
            result = transcriber.transcribe(clip, language=lang, no_context=True)
            heard = " ".join(s.text.strip() for s in result).strip()
            score=SequenceMatcher(None,words(text),words(heard)).ratio()
            print(f"{sh.scene['shot']}:{i+1} {st/SR:05.1f}s  {score:.0%}\n  COPY {text}\n  ASR  {heard}",flush=True)


if __name__=="__main__":
    from pathlib import Path
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("language",choices=["en","fr"])
    p.add_argument("video",type=Path)
    p.add_argument("whisper_model",type=Path)
    p.add_argument("--pace",type=float,default=1)
    p.add_argument("--feature",action="store_true",help="Review the longer English master")
    a=p.parse_args()
    inspect(a.language,a.video,a.whisper_model.resolve(),a.pace,a.feature)
