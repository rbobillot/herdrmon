"""Verify the feature export and build a visual contact sheet from the encoded movie."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess as sp

import numpy as np
import soundfile as sf
from PIL import Image, ImageDraw
from film import FF, FPS, STEM, WORK, check_chapters, load_edit


def ff(*args):
    return sp.run([FF,"-nostdin","-hide_banner",*map(str,args)],check=True,capture_output=True)


def motion(file, start, duration):
    p=ff("-v","error","-ss",start,"-t",duration,"-i",file,"-an","-vf",
         "fps=5,scale=256:144:flags=area,format=gray","-f","rawvideo","-")
    frames=np.frombuffer(p.stdout,np.uint8).reshape(-1,144,256).astype("i2")
    if len(frames)<2: return None
    change=(np.abs(np.diff(frames,axis=0))>=5).mean(axis=(1,2))
    return float((change>.0005).mean())


def check_music(movie, media, event):
    """Fingerprint three points of the encoded mix against the named WAV, allowing AAC delay."""
    ref=media/event["source"]
    if hashlib.sha256(ref.read_bytes()).hexdigest()!=event["source_sha256"]:
        raise ValueError(f"{ref.name}: local excerpt differs from the edit report")
    track,rate=sf.read(ref,always_2d=True)
    if rate!=event["sample_rate"] or len(track)!=event["samples"]:
        raise ValueError(f"{ref.name}: excerpt timing does not match the edit")
    at=event["start_sample"]/rate
    decoded=ff("-v","error","-i",movie,"-ss",at,"-t",len(track)/rate,
               "-map","0:a:0","-ar",rate,"-ac","2","-f","f32le","-").stdout
    heard=np.frombuffer(decoded,"<f4").reshape(-1,2).mean(axis=1).astype("d")
    refmono=track.mean(axis=1)
    window=min(rate//5,len(track)//8)
    lag=rate//32
    matches=[]
    for frac in (.2,.5,.8):
        i=int(len(track)*frac)
        expected=refmono[i:i+window]
        search=heard[i-lag:i+window+lag]
        if len(search)<window or np.linalg.norm(expected)<1e-4:
            raise ValueError("Missing or silent soundtrack verification window")
        sums=np.r_[0,np.cumsum(search**2)]
        norm=np.sqrt(np.maximum(0,sums[window:]-sums[:-window]))*np.linalg.norm(expected)
        matches.append(float(np.max(np.correlate(search,expected,"valid")/np.maximum(norm,1e-9))))
    if min(matches)<.90:
        raise ValueError(f"Soundtrack does not match the source in the exported movie: {matches}")
    print(f"{event['title']}: {len(track)/rate:.2f}s at {at:.2f}s, waveform match {min(matches):.1%}")


def check(folder, media):
    path=folder/(STEM+".mp4")
    report=json.loads((folder/(STEM+".edit.json")).read_text())
    cuts=report["cuts"]; n=sum(c["frames"] for c in cuts)
    if n!=math.ceil(report["seconds"]*FPS) or not 120<=n/FPS<=180:
        raise ValueError("Invalid runtime or frame count")
    if any(b["start_frame"]!=a["start_frame"]+a["frames"] for a,b in zip(cuts,cuts[1:])):
        raise ValueError("Gap or overlap in edit decisions")
    scenes=load_edit()
    check_chapters(path,scenes)
    expected=[s["audition"]["file"] for s in scenes if "audition" in s]
    if [a["source"] for a in report.get("auditions",[])]!=expected:
        raise ValueError("Delivered music cues differ from the script")
    for event in report.get("auditions",[]):
        scene=next(s for s in scenes if s["shot"]==event["shot"])
        if scene["cut"][-1].get("during")=="audition":
            play=next(c for c in reversed(cuts) if c["shot"]==event["shot"])
            if play["start_frame"]!=round(event["start_sample"]*FPS/event["sample_rate"]):
                raise ValueError("Transport Play and the audible excerpt are not synchronized")
        check_music(path,media,event)
    for name,digest in {c["source"]:c["source_sha256"] for c in cuts if "source" in c}.items():
        with (media/name).open("rb") as file:
            if hashlib.file_digest(file,"sha256").hexdigest()!=digest:
                raise ValueError(f"{name} does not match the take in the exported edit report")
    r=ff("-nostats","-i",path,"-map","0:v:0","-map","0:a:0","-af",
         "ebur128=peak=true:framelog=verbose","-f","null","-").stderr.decode()
    if not (re.search(rf"frame=\s*{n}\b",r) and "1920x1080" in r and "48000 Hz, stereo" in r):
        raise ValueError("Unexpected export streams")
    summary=r[r.rfind("Summary:"):]
    lufs=re.search(r"I:\s*([-\d.]+)\s*LUFS",summary)
    peak=re.search(r"Peak:\s*([-\d.]+)\s*dBFS",summary)
    if not lufs or not peak or not -21<=float(lufs[1])<=-13 or float(peak[1])>-.7:
        raise ValueError(f"Unexpected narration loudness or headroom:\n{summary}")
    print(summary)
    print(f"{n} frames / {n/FPS:.2f}s; {report['live_fraction']:.1%} from recorded clips")
    thumb=(420,236); cols=3
    sheet=Image.new("RGB",(cols*thumb[0],math.ceil(len(cuts)/cols)*(thumb[1]+24)),"#122621")
    draw=ImageDraw.Draw(sheet)
    for i,c in enumerate(cuts):
        sec=(c["start_frame"]+c["frames"]*.53)/FPS
        b=ff("-v","error","-ss",sec,"-i",path,"-map","0:v:0","-vframes","1","-vf",
             f"scale={thumb[0]}:{thumb[1]}","-pix_fmt","rgb24","-f","rawvideo","-").stdout
        frame=Image.frombytes("RGB",thumb,b); x=i%cols*thumb[0];y=i//cols*(thumb[1]+24)
        sheet.paste(frame,(x,y));draw.text((x+5,y+thumb[1]+4),f"{sec:06.1f}s  {c['shot']} / {c.get('source', 'art')}",fill="white")
        if "source" in c:
            m=motion(media/c["source"],c["source_in"],c["source_seconds"])
            print(f"{c['source']:25} {c['frames']/FPS:5.1f}s  changed samples {m or 0:4.0%}")
    dest=WORK/"feature-proof.jpg"
    dest.parent.mkdir(parents=True,exist_ok=True)
    sheet.save(dest,quality=94)
    print(dest)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,default=Path.home()/"Downloads/Herdrmon-Demo")
    p.add_argument("--footage",type=Path,default=WORK/"footage")
    a=p.parse_args()
    check(a.out,a.footage)
