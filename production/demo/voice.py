"""Prepare private reference takes and generate individually replaceable voice lines."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np
import soundfile as sf
from imageio_ffmpeg import get_ffmpeg_exe

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORK = ROOT / ".cache/herdrmon-demo"
MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16"
REV = "a6eb4f68e4b056f1215157bb696209bc82a6db48"
SR = 24000


def digest(*parts):
    h = hashlib.sha256()
    for data in parts:
        if not isinstance(data, bytes):
            data = str(data).encode()
        h.update(len(data).to_bytes(8, "big") + data)
    return h.hexdigest()[:32]


def story(feature=False):
    return json.loads((HERE / ("film.json" if feature else "story.json")).read_text())


def atomic(path, write):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=path.suffix, delete=False) as f:
        tmp = Path(f.name)
    try:
        write(tmp)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def write_wave(path, x):
    atomic(path, lambda p: sf.write(p, x, SR, subtype="PCM_16"))


def clean(x):
    x = np.asarray(x, dtype=np.float32).reshape(-1)
    if not len(x) or not np.isfinite(x).all():
        raise ValueError("Empty or invalid audio")
    block = SR // 100
    blocks = np.pad(x, (0, (-len(x)) % block)).reshape(-1, block)
    rms = np.sqrt(np.mean(blocks**2, axis=1))
    active = np.where(rms > max(.0004, rms.max() * .025))[0]
    if not len(active):
        raise ValueError("Clip contains no measurable speech")
    x = x[max(0, (active[0]-9)*block):min(len(x), (active[-1]+13)*block)].copy()
    x *= .84 / max(.001, abs(x).max())
    n = min(len(x)//2, SR//200)
    if n:
        x[:n] *= np.linspace(0, 1, n)
        x[-n:] *= np.linspace(1, 0, n)
    return x


def decode(path, start=0, seconds=None):
    args = [get_ffmpeg_exe(), "-v", "error", "-ss", str(start), "-i", str(path)]
    if seconds is not None:
        args += ["-t", str(seconds)]
    raw = subprocess.check_output(args + ["-vn", "-ar", str(SR), "-ac", "1", "-f", "f32le", "-"])
    return clean(np.frombuffer(raw, "<f4"))


def ref_file(lang):
    return WORK / "references" / f"{lang}.json"


def reference(lang, path, text, start=0, seconds=None):
    x = decode(path, start, seconds)
    if not 3*SR <= len(x) <= 30*SR:
        raise ValueError("Choose one complete 3–30 second passage; --start/--seconds select it.")
    if not text.strip():
        raise ValueError("Provide the verbatim transcript of that passage.")
    name = digest(x.tobytes()) + ".wav"
    write_wave(ref_file(lang).parent / name, x)
    atomic(ref_file(lang), lambda p: p.write_text(json.dumps({"audio": name, "text": text}, ensure_ascii=False)))


def take_file(lang, text):
    return WORK / "takes" / lang / (digest(text) + ".wav")


def spoken(text, say=None):
    """Respell words for the voice model only; captions keep `text`."""
    for written, sound in (say or {}).items():
        text = text.replace(written, sound)
    return text


class Voices:
    def __init__(self, lang):
        self.lang = lang
        self.ref = None
        self.model = None

    def reference(self):
        if self.ref is None:
            p = ref_file(self.lang)
            if not p.exists():
                raise ValueError(f"No {self.lang} voice reference. See production/demo/README.md.")
            r = json.loads(p.read_text())
            audio = p.parent / r["audio"]
            self.ref = audio, r["text"], digest(audio.read_bytes(), r["text"])
        return self.ref

    def path(self, text, prefer_take=True, say=None):
        take = take_file(self.lang, text)
        if prefer_take and take.exists():
            return take
        _, _, key = self.reference()
        return WORK / "lines" / self.lang / (digest("icl-v1", REV, self.lang, key, spoken(text, say)) + ".wav")

    def line(self, text, prefer_take=True, say=None):
        out = self.path(text, prefer_take, say)
        if out.exists():
            return out
        text = spoken(text, say)
        import mlx.core as mx
        from huggingface_hub import snapshot_download
        from mlx_audio.tts.utils import load_model
        if self.model is None:
            self.model = load_model(Path(snapshot_download(MODEL, revision=REV)))
        ref, transcript, _ = self.reference()
        seed = int(out.stem[:8], 16)
        mx.random.seed(seed)
        print(f"  {self.lang}: {text}", flush=True)
        gen = self.model.generate(text, ref_audio=str(ref), ref_text=transcript,
                                  lang_code={"fr": "french", "en": "english"}[self.lang],
                                  temperature=.65, max_tokens=440)
        audio = clean(np.concatenate([np.asarray(g.audio).reshape(-1) for g in gen]))
        if not .6*SR < len(audio) < 33*SR:
            raise ValueError(f"Unexpected synthesis duration for {text!r}")
        write_wave(out, audio)
        return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(dest="action", required=True)
    for name in ("reference", "take", "build", "compare"):
        p = cmd.add_parser(name)
        p.add_argument("language", choices=["en", "fr"])
        if name in ("take", "build"):
            p.add_argument("--feature", action="store_true", help="Use the English feature film script")
        if name != "build":
            p.add_argument("audio", type=Path)
            p.add_argument("--start", type=float, default=0)
            p.add_argument("--seconds", type=float)
        if name in ("reference", "compare"):
            p.add_argument("--text", required=True)
        if name == "compare":
            p.add_argument("--out", type=Path, required=True, help="Output WAV: real take, pause, same words generated")
        if name == "take":
            p.add_argument("shot")
            p.add_argument("line", type=int, help="1-based line within the shot")
    a = parser.parse_args()
    if getattr(a, "feature", False) and a.language != "en":
        parser.error("The feature master is English only")
    if a.action == "reference":
        reference(a.language, a.audio, a.text, a.start, a.seconds)
    elif a.action == "compare":
        real = decode(a.audio, a.start, a.seconds)
        fake, _ = sf.read(Voices(a.language).line(a.text, prefer_take=False), dtype="float32")
        def matched(x):
            rms = np.sqrt(np.mean(x[np.abs(x) > .035]**2))
            return x*min(.14 / max(.001, rms), .9 / max(.001, np.max(abs(x))))
        write_wave(a.out, np.concatenate([matched(real), np.zeros(round(.85*SR)), matched(fake)]))
    elif a.action == "take":
        rows = [s for s in story(a.feature) if s["shot"] == a.shot]
        if len(rows) != 1 or not 1 <= a.line <= len(rows[0][a.language]["lines"]):
            parser.error("Unknown shot or line")
        text = rows[0][a.language]["lines"][a.line-1]
        write_wave(take_file(a.language, text), decode(a.audio, a.start, a.seconds))
    else:
        voice = Voices(a.language)
        for s in story(a.feature):
            for text in s[a.language]["lines"]:
                voice.line(text, say=s[a.language].get("say"))


if __name__ == "__main__":
    main()
