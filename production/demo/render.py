"""Build a localized cut from story.json, original takes and locally cached speech."""
import argparse
from bisect import bisect_right
from dataclasses import dataclass, field
import math
from pathlib import Path
import re
import subprocess
import tempfile

import numpy as np
import soundfile as sf
from imageio_ffmpeg import get_ffmpeg_exe

from voice import SR, Voices, story

FPS = 24
W, H = 1920, 1080


def pages(text, limit=72):
    """Prefer punctuation over arbitrary line breaks, including French ? spacing."""
    words = text.split()
    result = []
    while words:
        end = 1
        while end < len(words) and len(" ".join(words[:end+1])) <= limit:
            end += 1
        if end < len(words):
            marks = [i for i in range(1, end+1) if len(" ".join(words[:i])) >= 20
                     and words[i-1][-1] in ".?!:;,—"]
            if marks:
                end = marks[-1]
            if words[end] in ("?", "!", ":", ";"):
                end += 1
        result.append(" ".join(words[:end]))
        words = words[end:]
    return result


def caption_cues(text, audio, sentence_beats=False):
    phrases = re.split(r"(?<=[.?!])\s+(?=[A-ZÀ-Þ])", text) if sentence_beats else [text]
    pieces = [page for phrase in phrases for page in pages(phrase)]
    if not pieces:
        raise ValueError("Empty narration line")
    # Near the predicted page boundary choose a quiet syllable gap. This adapts
    # to recorded and synthesized pauses without requesting cloud timestamps.
    n = len(audio)
    step = SR//100
    env = np.sqrt(np.mean(np.pad(audio**2, (0, (-n) % step)).reshape(-1, step), axis=1))
    env = np.convolve(env, np.ones(7)/7, mode="same")
    mass = np.cumsum(np.clip(env / max(1e-6, np.quantile(env, .7)), .08, 1))
    size = [len(re.sub(r"\W", "", p)) or 1 for p in pieces]
    cuts = [0]
    for fraction in np.cumsum(size)[:-1]/sum(size):
        guess = int(np.searchsorted(mass, mass[-1]*fraction))
        lo = max(cuts[-1]//step+1, guess-22)
        hi = min(len(env), guess+23)
        if lo < hi:
            penalty = .02*np.abs(np.arange(lo, hi)-guess)/22
            guess = lo+int(np.argmin(env[lo:hi]+penalty))
        cuts.append(max(cuts[-1]+1, min(n-1, guess*step)))
    return list(zip(cuts, cuts[1:]+[n], pieces))


def tempo(audio, factor):
    if factor == 1:
        return audio
    args = [get_ffmpeg_exe(), "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1",
            "-i", "-", "-af", f"atempo={factor}", "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(args, input=audio.astype("<f4").tobytes(),
                                        check=True, stdout=subprocess.PIPE).stdout, "<f4").copy()


@dataclass
class Shot:
    scene: dict
    start: int
    end: int
    lines: list = field(default_factory=list)
    cues: list = field(default_factory=list)


def timeline(lang, rate=1.0, scenes=None):
    scenes = story() if scenes is None else scenes
    if not scenes or not .8 <= rate <= 1.25:
        raise ValueError("Expected a non-empty story and a pace between 0.8 and 1.25")
    voice = Voices(lang)
    shots, waves = [], []
    time = 0
    for i, scene in enumerate(scenes):
        shot = Shot(scene, time, time)
        time += round(SR*scene.get("lead", .75 if i == 0 else .30))
        for j, text in enumerate(scene[lang]["lines"]):
            path = voice.line(text, say=scene[lang].get("say"))
            a, sr = sf.read(path, dtype="float32")
            if sr != SR or a.ndim != 1:
                raise ValueError(f"Invalid narration asset {path.name}")
            a = tempo(a, rate)
            # Match perceived speech level across pickups while keeping microdynamics.
            voiced = a[np.abs(a) > max(.015, np.max(abs(a))*.035)]
            a = a * (.16 / max(.035, float(np.sqrt(np.mean(voiced**2)))))
            shot.lines.append(time)
            shot.cues.extend((time+b, time+e, p) for b, e, p in
                             caption_cues(text, a, sentence_beats=scene["shot"] == "arrival"))
            waves.append((time, a))
            time += len(a)
            if j+1 < len(scene[lang]["lines"]):
                time += round(SR*.19)
        time += round(SR*scene.get("tail", 1.75 if i == len(scenes)-1 else .28))
        shot.end = time
        shots.append(shot)
    return shots, waves


def soundtrack(shots, waves):
    sound = np.zeros((shots[-1].end, 2), np.float32)
    duck = np.ones(len(sound), np.float32)
    def pluck(at, freq, seconds, gain, pan=0, warm=False):
        start = round(at*SR)
        count = min(round(seconds*SR), len(sound)-start)
        if count <= 0:
            return
        t = np.arange(count)/SR
        angle = 2*np.pi*freq*t
        tone = np.sin(angle)+(.20 if warm else .10)*np.sin(2*angle)+.10*np.sin(3*angle)
        env = np.minimum(1,t/.014)*np.exp(-3.1*t/seconds)*np.minimum(1,(seconds-t)/.03)
        signal = (tone*env*10**(gain/20)).astype("f")
        for ch, side in ((0,-1), (1,1)):
            sound[start:start+count,ch] += signal * (.88+side*.12*pan)
    # Original score. Change harmony at editorial cuts; the voice remains in front.
    chords = [(50,57,62,66), (47,54,59,62), (43,55,59,62), (45,52,57,61)]
    for i, sh in enumerate(shots):
        lo, hi = sh.start/SR, sh.end/SR
        chord = chords[i % len(chords)]
        at = lo+.08
        k = 0
        while at < hi-.22:
            note = chord[(0,2,1,3,2,1,3,1)[k%8]]
            hz = 440*2**((note-69)/12)
            pluck(at, hz, min(1.7, hi-at+.25), -29 if k%4 else -26, (-1)**k, True)
            if k%4==0:
                pluck(at, hz/2, 1.6, -29)
            at += .60 if k%4 != 2 else 1.20
            k += 1
    for st, a in waves:
        n = len(a)
        duck[st:st+n] = .48
        for edge, sign in ((st,-1), (st+n,1)):
            length = min(round(.13*SR), edge if sign<0 else len(duck)-edge)
            if length:
                sl = slice(edge-length,edge) if sign<0 else slice(edge,edge+length)
                ramp = np.linspace(1,.48,length) if sign<0 else np.linspace(.48,1,length)
                duck[sl] = np.minimum(duck[sl],ramp)
    sound *= duck[:,None]
    for st,a in waves:
        sound[st:st+len(a)] += a[:,None]
    return sound


def stamp(sample):
    n = round(sample*1000/SR)
    return f"{n//3600000:02}:{n//60000%60:02}:{n//1000%60:02},{n%1000:03}"


def render(lang, out, rate):
    from picture import Picture
    shots, waves = timeline(lang, rate)
    secs = shots[-1].end/SR
    if not 60 <= secs <= 90:
        raise ValueError(f"{lang}: {secs:.1f}s. Edit story.json or set --pace; no audio was cut.")
    print(f"{lang}: {secs:.1f}s, {len(shots)} shots", flush=True)
    pic = Picture(lang)
    out.mkdir(parents=True, exist_ok=True)
    stem = "Herdrmon-Demo-"+lang.upper()
    with tempfile.TemporaryDirectory(dir=out, prefix=".render-") as tmp:
        dest = Path(tmp)
        mix = dest/"mix.wav"
        sf.write(mix, soundtrack(shots, waves), SR, subtype="FLOAT")
        srt = dest/(stem+".srt")
        cues = [c for sh in shots for c in sh.cues]
        srt.write_text("\n\n".join(f"{i}\n{stamp(b)} --> {stamp(e)}\n{p}"
                                   for i,(b,e,p) in enumerate(cues,1))+"\n")
        video = dest/(stem+".mp4")
        cmd = [get_ffmpeg_exe(), "-v","error","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}",
               "-r",str(FPS),"-i","-","-i",str(mix),"-map","0:v","-map","1:a",
               "-vf","scale=out_color_matrix=bt709","-c:v","libx264","-preset","veryfast","-crf","17",
               "-pix_fmt","yuv420p","-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709",
               "-af","aresample=48000,alimiter=limit=0.85:level=false:latency=true","-c:a","aac",
               "-b:a","192k","-metadata:s:a:0","language="+{"en":"eng","fr":"fra"}[lang],
               "-metadata","title=Herdrmon — "+lang.upper(),"-movflags","+faststart",str(video)]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
            try:
                starts = [sh.start for sh in shots]
                picture_scenes = [dict(sh.scene, line_starts=[(v-sh.start)/SR for v in sh.lines])
                                  for sh in shots]
                for frame in range(math.ceil(secs*FPS)):
                    sample = frame*SR//FPS
                    idx = bisect_right(starts,sample)-1
                    sh = shots[idx]
                    caption = next((p for b,e,p in sh.cues if b<=sample<e),"")
                    line_idx = max(0,bisect_right(sh.lines,sample)-1)
                    img = pic.frame(picture_scenes[idx],idx,len(shots),(sample-sh.start)/SR,
                                    (sh.end-sh.start)/SR,line_idx,caption)
                    proc.stdin.write(img.tobytes())
                proc.stdin.close()
                if proc.wait():
                    raise RuntimeError("Video encoding failed")
            except BaseException:
                proc.kill()
                raise
        subprocess.run([get_ffmpeg_exe(),"-v","error","-xerror","-i",str(video),"-f","null","-"],check=True)
        srt.replace(out/srt.name)
        video.replace(out/video.name)
    print(out/(stem+".mp4"), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("language", choices=["en", "fr"])
    p.add_argument("--out", type=Path, default=Path.home()/"Downloads/Herdrmon-Demo")
    p.add_argument("--pace", type=float, default=1, help="Pitch-preserving narration tempo, default 1")
    a = p.parse_args()
    render(a.language, a.out, a.pace)
