"""Generate the original fixture cue, or mix a separately supplied soundtrack excerpt."""
from pathlib import Path
import argparse
import hashlib
import io

import numpy as np
import soundfile as sf
from voice import SR, WORK


def cue():
    beat = 60 / 134
    buf = np.zeros((round((32*beat+1.4)*SR), 2), dtype="f")
    rng = np.random.default_rng(117)

    def put(start, x, pan):
        i = round(start*beat*SR)
        n = min(len(x), len(buf)-i)
        if n>0:
            buf[i:i+n] += x[:n,None]*np.array([np.sqrt((1-pan)/2),np.sqrt((1+pan)/2)])

    def note(at, pitch, beats, amp, tone, pan=0):
        t = np.arange(round((beats*beat+.10)*SR))/SR
        hz = 440*2**((pitch-69)/12)
        phase = 2*np.pi*hz*t + (.018*np.sin(2*np.pi*5*t) if tone=="reed" else 0)
        gains = {"reed":(1,.30,.15,.13,.06),"bass":(1,.34,.15),
                 "bell":(1,0,.26,0,.045)}[tone]
        x=sum(g*np.sin((i+1)*phase) for i,g in enumerate(gains))
        env=np.minimum(t/.009,1)*np.exp(-t*(4.6 if tone=="bell" else 2.2))
        env*=np.clip((beats*beat+.10-t)/.11,0,1)
        signal=x*env*amp
        put(at,signal,pan)
        if tone=="reed":
            put(at+.38,signal*.13,-.65)

    # Eight short bars: an answering phrase rather than one repeating arpeggio.
    roots=[50,47,43,45,50,54,55,50]
    thirds=[4,3,4,4,4,3,4,4]
    melody=[[(0,74,.68),(1,78,.4),(1.6,81,.9),(3,78,.7)],
            [(.5,76,.6),(1.5,74,1.3),(3.25,71,.52)],
            [(0,67,.7),(1,71,.42),(1.6,74,.85),(3,78,.65)],
            [(0,76,1.4),(2,73,.55),(3.25,69,.55)],
            [(0,74,.6),(.85,78,.4),(1.5,81,1.15),(3,83,.7)],
            [(.5,81,.62),(1.5,78,1.2),(3,76,.7)],
            [(0,79,.75),(1,78,.65),(2,74,1.37)],
            [(0,73,.7),(1,76,.65),(2,74,1.85)]]
    for bar, root in enumerate(roots):
        at=bar*4
        for offset, pitch, length in melody[bar]:
            note(at+offset,pitch,length,.19,"reed",.13)
        for j, k in enumerate([0,2,1,2]):
            note(at+j+.44,root+12+(0,thirds[bar],7)[k],.37,.095,"bell",-.56)
        for j in (0,2):
            note(at+j,root-(12 if j==0 else 5),.85,.19,"bass")
        for j in range(8):
            t=np.arange(round(SR*.09))/SR
            noise=rng.standard_normal(len(t))
            hat=np.diff(noise,prepend=0)*np.exp(-65*t)*(.014 if j%2 else .009)
            put(at+j*.5,hat,.38)
        for j in (0,2):
            t=np.arange(round(SR*.16))/SR
            put(at+j,.115*np.sin(2*np.pi*(44*t+2.7*(1-np.exp(-t*32))))*np.exp(-22*t),0)
        for j in (1,3):
            t=np.arange(round(SR*.13))/SR
            put(at+j,.032*rng.standard_normal(len(t))*np.exp(-36*t),-.20)
    return buf


def mix_feature(base, shots, waves, media):
    """Replace the bed only during the scripted post-voice audition; never loop it."""
    events = []
    voices = dict(waves)
    for sh in shots:
        spec = sh.scene.get("audition")
        if not spec:
            continue
        path = media / spec["file"]
        if not path.is_file():
            raise FileNotFoundError(f"Missing soundtrack excerpt {path}; run capture_ost.py first")
        raw = path.read_bytes()
        track, rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
        n = round(spec["seconds"] * SR)
        if rate != SR or n <= 0 or track.shape != (n, 2) or not np.isfinite(track).all():
            raise ValueError(f"{path.name}: expected {spec['seconds']}s of finite {SR} Hz stereo")
        last = sh.lines[-1]
        start = sh.end - n
        if start < last + len(voices[last]):
            raise ValueError(f"{path.name}: the pause after narration is too short for the excerpt")
        rms = float(np.sqrt(np.mean(track.astype("d")**2)))
        if rms < .001:
            raise ValueError(f"{path.name}: soundtrack excerpt is silent")
        gain = min(.145/rms, .76/np.max(np.abs(track)))
        position = np.arange(n)
        fade = np.minimum.reduce([np.ones(n), position/(.10*SR),
                                  (n-1-position)/(.24*SR)]).astype("f")[:,None]
        bed = base[start:sh.end]
        bed[:] = (1-fade)*bed + fade*gain*track
        events.append({"shot": sh.scene["shot"], "title": spec["title"], "source": path.name,
                       "source_sha256": hashlib.sha256(raw).hexdigest(),
                       "start_sample": start, "samples": n, "sample_rate": SR})
    return base, events


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,default=WORK/"original-score"/"001 After the build.wav")
    a=p.parse_args()
    a.out.parent.mkdir(parents=True,exist_ok=True)
    sf.write(a.out,cue(),SR)
    print(a.out)
