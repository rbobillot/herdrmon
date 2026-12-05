"""Original Gen 3-style score for the feature: one continuous piece, written for this film.

No Pokémon melody is quoted. The palette imitates the GBA: band-limited pulse waves (lead and
arpeggios), a 4-bit stepped wave-channel bass, soft "sampled" string pads and noise drums.
The tempo is nudged so a whole number of bars ends on the closing card with a cadence; the
music steps aside for the soundtrack audition, and dips under every spoken line.
"""
import numpy as np

from voice import SR

# Overall level under the film: about −6 dB from the first mix, which sat too loud twice over.
LEVEL = .5

# D major. Each bar: chord root (MIDI), quality, and lead notes as (beat, pitch, beats).
CHORDS = {"D": (50, (0, 4, 7)), "Bm": (47, (0, 3, 7)), "G": (43, (0, 4, 7)), "A": (45, (0, 4, 7)),
          "Em": (52, (0, 3, 7)), "F#m": (54, (0, 3, 7)), "A7": (45, (0, 4, 7, 10))}
A = [("D", [(0, 81, .5), (.5, 79, .5), (1, 78, 1), (2, 76, 1), (3, 78, 1)]),
     ("Bm", [(0, 74, 3), (3, 71, 1)]),
     ("G", [(0, 79, .5), (.5, 78, .5), (1, 76, 1), (2, 74, 1), (3, 76, 1)]),
     ("A", [(0, 73, 3)]),
     ("D", [(0, 81, .5), (.5, 83, .5), (1, 81, 1), (2, 78, 1), (3, 81, 1)]),
     ("G", [(0, 86, 2), (2, 83, 1), (3, 81, 1)]),
     ("Em", [(0, 79, 1), (1, 78, 1)]), ("A", [(0, 76, 1), (1, 73, 1)]),
     ("D", [(0, 74, 4)])]
B = [("G", [(0, 79, 1), (1, 81, 1), (2, 83, 2)]),
     ("D", [(0, 81, 1), (1, 79, 1), (2, 78, 2)]),
     ("Em", [(0, 76, 1), (1, 78, 1), (2, 79, 1), (3, 81, 1)]),
     ("A", [(0, 78, 3)]),
     ("G", [(0, 83, 1), (1, 81, 1), (2, 79, 1), (3, 78, 1)]),
     ("Bm", [(0, 76, 1), (1, 74, 1), (2, 76, 2)]),
     ("Em", [(0, 79, .5), (.5, 78, .5), (1, 76, 1)]), ("A", [(0, 73, 1), (1, 76, 1)]),
     ("D", [(0, 74, 2)])]
CADENCE = [("A7", [(0, 76, 1), (1, 79, 1), (2, 78, 1), (3, 76, 1)]), ("D", [(0, 74, 4)])]


def bars(section):
    """Two-chord bars (two beats each) merge into one four-beat bar."""
    out, i = [], 0
    while i < len(section):
        chord, notes = section[i]
        if sum(n[2] for n in notes) <= 2 and i + 1 < len(section) and sum(n[2] for n in section[i+1][1]) <= 2:
            nxt, more = section[i+1]
            out.append(([(chord, 0), (nxt, 2)], notes + [(b + 2, p, d) for b, p, d in more]))
            i += 2
        else:
            out.append(([(chord, 0)], notes))
            i += 1
    return out


hz = lambda midi: 440 * 2 ** ((midi - 69) / 12)


def pulse(f, t, duty):
    """Band-limited pulse wave (Fourier series up to ~9 kHz): the GBA square channels."""
    x = np.zeros_like(t)
    for n in range(1, max(2, int(9000 / f)) + 1):
        x += (2 / (n * np.pi)) * np.sin(n * np.pi * duty) * np.cos(2 * np.pi * n * f * t)
    return x / max(.3, 2 * duty)


def wave_bass(f, t):
    """A 4-bit (16-step) triangle, like the GB wave channel."""
    tri = 2 * np.abs(2 * ((f * t) % 1) - 1) - 1
    return np.round(tri * 7.5) / 7.5


def env(n, attack=.006, release=.05, decay=None):
    t = np.arange(n) / SR
    e = np.minimum(1, t / attack) * np.clip((n / SR - t) / release, 0, 1)
    return e * (np.exp(-t * decay) if decay else 1)


def compose(length, start=.3, end_pad=.5, bpm=116.0, cue_gap=None):
    """A score of `length` samples. `cue_gap` (start, end) samples: silence for the audition."""
    total = length / SR - start - end_pad
    count = max(6, round(total / (240 / bpm)))
    beat = total / count / 4  # seconds per beat, nudged so the cadence lands on the end
    form = [([("D", 0)], []), ([("G", 0)], []), ([("A", 0)], [])]  # intro: no lead
    cycle = 0
    while len(form) < count - len(bars(CADENCE)):
        lead_on = cycle % 3 != 1  # every third pass breathes: arpeggios and pads only
        for bar in bars(A) + bars(B):
            form.append((bar[0], bar[1] if lead_on else []))
        cycle += 1
    form = form[:count - len(bars(CADENCE))] + bars(CADENCE)
    out = np.zeros((length, 2), np.float32)
    rng = np.random.default_rng(3)

    def put(at, x, gain, pan=0.0):
        i = round((start + at * beat) * SR)
        n = min(len(x), length - i)
        if n > 0 and i >= 0:
            out[i:i+n, 0] += x[:n] * gain * (1 - .5 * max(0, pan))
            out[i:i+n, 1] += x[:n] * gain * (1 + .5 * min(0, pan))

    for b, (changes, lead) in enumerate(form):
        at = b * 4
        last = b == len(form) - 1
        for k, (name, offset) in enumerate(changes):
            root, quality = CHORDS[name]
            span = (changes[k+1][1] if k + 1 < len(changes) else 4) - offset
            # Pad: soft detuned pulses an octave up, slow attack (the "strings").
            n = round((span * beat + (1.2 if last else .15)) * SR)
            t = np.arange(n) / SR
            pad = sum(pulse(hz(root + 12 + q) * d, t, .5) for q in quality[:3] for d in (.997, 1.003))
            put(at + offset, pad * env(n, attack=.18, release=.4 if last else .2), .010)
            # Bass on the wave channel: root on beats, fifth on the off-beat.
            for j in range(int(span)):
                note = root - 12 + (7 if j % 2 else 0)
                n = round(beat * .85 * SR)
                put(at + offset + j, wave_bass(hz(note), np.arange(n) / SR) * env(n, release=.03), .060)
            # Arpeggio: 12.5% pulse, staccato eighths up the chord.
            if not last:
                tones = [root + 24 + q for q in quality] + [root + 36]
                for j in range(int(span * 2)):
                    n = round(beat * .35 * SR)
                    put(at + offset + j * .5, pulse(hz(tones[j % len(tones)]), np.arange(n) / SR, .125)
                        * env(n, decay=9), .020, pan=-.4)
        # Lead: 25% pulse with delayed vibrato, a little echo.
        for offset, pitch, dur in lead:
            n = round((dur * beat + .06) * SR)
            t = np.arange(n) / SR
            vib = 1 + .006 * np.sin(2 * np.pi * 5.5 * t) * np.clip((t - .18) / .2, 0, 1)
            phase_t = np.cumsum(vib) / SR
            x = pulse(hz(pitch), phase_t, .25) * env(n, attack=.01, release=.06)
            put(at + offset, x, .042, pan=.15)
            put(at + offset + .75, x, .010, pan=-.5)
        # Noise drums: hats on eighths, a snare on 2 and 4, a soft kick on 1 and 3.
        if 0 < b and not last:
            for j in range(8):
                n = round(.05 * SR)
                put(at + j * .5, rng.standard_normal(n) * env(n, attack=.001, decay=70), .006 if j % 2 else .009, pan=.3)
            for j in (1, 3):
                n = round(.16 * SR)
                put(at + j, rng.standard_normal(n) * env(n, attack=.001, decay=26), .020)
            for j in (0, 2):
                n = round(.14 * SR)
                t = np.arange(n) / SR
                put(at + j, np.sin(2 * np.pi * (52 * t + 3 * (1 - np.exp(-t * 30)))) * env(n, attack=.002, decay=20), .09)

    if cue_gap:
        a, z = cue_gap
        fade = round(1.2 * SR)
        gain = np.ones(length, np.float32)
        gain[max(0, a - fade):a] = np.linspace(1, 0, min(fade, a))
        gain[a:z] = 0
        gain[z:min(length, z + fade)] = np.linspace(0, 1, min(fade, length - z))
        out *= gain[:, None]
    return out


def feature_bed(shots, waves):
    """The score under the narration, ducked while anyone speaks; silent for the audition."""
    length = shots[-1].end
    gap = None
    for sh in shots:
        spec = sh.scene.get("audition")
        if spec:
            begin = sh.end - round(spec["seconds"] * SR)
            gap = (begin - round(.3 * SR), sh.end + round(.2 * SR))
    sound = compose(length, cue_gap=gap) * LEVEL
    duck = np.ones(length, np.float32)
    ramp = round(.2 * SR)
    for st, a in waves:
        duck[st:st + len(a)] = .42
        lo = max(0, st - ramp)
        duck[lo:st] = np.minimum(duck[lo:st], np.linspace(1, .42, st - lo))
        hi = min(length, st + len(a) + ramp)
        duck[st + len(a):hi] = np.minimum(duck[st + len(a):hi], np.linspace(.42, 1, hi - st - len(a)))
    sound *= duck[:, None]
    for st, a in waves:
        sound[st:st + len(a)] += a[:, None]
    return sound
