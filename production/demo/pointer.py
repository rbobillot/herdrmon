"""Draw the demonstrator's mouse pointer over recorded takes.

Takes are recorded without a cursor; the scripted command that changes the UI
fires on the frame where this pointer clicks the same on-screen control.
`pointer.json` "tracks" holds one track per clip in source seconds and
normalized window coordinates: [t, x, y] moves/holds, [t, x, y, "click"]
clicks there, [t, x, y, "hide"] fades out; the next key shows it again. The
pointer is hidden before a track's first key. "keys" lists keyboard shortcuts
pressed in a clip, [t, "⌃ ⇧ 2", "Changes"], shown as keycaps when they fire.
"""
from functools import lru_cache
import json
import math

from PIL import Image, ImageDraw

from picture import INK, PAPER, font
from voice import HERE

WINDOW_WIDTH = 1280  # logical points of the recorded window
ARROW = [(0, 0), (0, 16.5), (4, 12.7), (6.7, 19), (9.3, 17.9), (6.7, 11.8), (12, 11.8)]
FADE, PRESS, RING, DWELL = .15, .12, .38, .22
KEYS_SHOWN = 1.6


@lru_cache(maxsize=1)
def edit():
    path = HERE / "pointer.json"
    return json.loads(path.read_text()) if path.exists() else {}


def tracks():
    return edit().get("tracks", {})


def ease(u):
    u = min(1, max(0, u))
    return u*u*(3-2*u)


def runs(track):
    """Split a track into visible stretches; each ends at a "hide" key."""
    run = []
    for key in track:
        run.append(key)
        if len(key) > 3 and key[3] == "hide":
            yield run
            run = []
    if run:
        yield run


def state(track, t):
    """Pointer (x, y, alpha, press, ring) at source time t, or None when hidden.

    ring is (strength, x, y) at the last click's own position, or None.
    """
    for run in runs(track or []):
        if run[0][0]-FADE <= t and (len(run[-1]) < 4 or run[-1][3] != "hide" or t <= run[-1][0]+FADE):
            return run_state(run, t)
    return None


def run_state(track, t):
    alpha = min(1, (t-track[0][0]+FADE)/FADE)
    for a, b in zip(track, track[1:]):
        if a[0] <= t < b[0]:
            # Rest on a click for a beat before the hand moves on.
            start = a[0] + (min(DWELL, (b[0]-a[0])*.4) if len(a) > 3 and a[3] == "click" else 0)
            u = ease((t-start)/(b[0]-start))
            dx, dy = b[1]-a[1], b[2]-a[2]
            bend = .08*math.sin(math.pi*u)  # a hand moves in a slight arc
            x, y = a[1]+dx*u-dy*bend, a[2]+dy*u+dx*bend*.6
            break
    else:
        x, y = (track[0] if t < track[0][0] else track[-1])[1:3]
    for key in track:
        if len(key) > 3 and key[3] == "hide" and t >= key[0]:
            alpha = min(alpha, max(0, 1-(t-key[0])/FADE))
    press, ring = 0, None
    for key in track:
        if len(key) > 3 and key[3] == "click":
            dt = t-key[0]
            if -.05 <= dt <= PRESS:
                press = 1
            if 0 <= dt <= RING:
                ring = (1-dt/RING, key[1], key[2])
    return x, y, alpha, press, ring


@lru_cache(maxsize=32)
def arrow(height, pressed):
    k = 4  # supersample
    unit = height/19*k*(.88 if pressed else 1)
    w, h = round(14*unit)+8, round(21*unit)+8
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pts = [(4+x*unit, 4+y*unit) for x, y in ARROW]
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x+1.2*k, y+1.8*k) for x, y in pts], fill=(0, 0, 0, 70))
    im.alpha_composite(shadow)
    d.polygon(pts, fill=(0, 0, 0, 255))
    inner = [(4+x*unit, 4+y*unit) for x, y in
             [(1.3, 3.2), (1.3, 13.6), (4.4, 10.6), (7.3, 17.3), (8, 17), (5.1, 10.4), (9.4, 10.4)]]
    d.polygon(inner, fill=(255, 255, 255, 255))
    return im.resize((round(w/k), round(h/k)), Image.Resampling.LANCZOS), 4/k


@lru_cache(maxsize=8)
def keycaps(keys, label):
    face, small = font("mono", 30), font("mono", 24)
    caps = keys.split()
    w = sum(max(46, round(face.getlength(k))+24) for k in caps) + 12*(len(caps)-1) + 36 + round(small.getlength(label)) + 28
    im = Image.new("RGBA", (w, 76), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, w-1, 75), radius=14, fill=(11, 28, 27, 235), outline=(83, 153, 120, 255), width=2)
    x = 14
    for k in caps:
        kw = max(46, round(face.getlength(k))+24)
        d.rounded_rectangle((x, 13, x+kw, 62), radius=8, fill=PAPER, outline=(171, 197, 184, 255), width=2)
        d.text((x+kw/2, 38), k, font=face, fill=INK, anchor="mm")
        x += kw+12
    d.text((x+10, 38), label, font=small, fill=PAPER, anchor="lm")
    return im


def overlay(frame, clip, t, crop, source_size):
    """Paint the pointer and any shortcut keycaps for `clip` at source time `t` onto a FRAME image."""
    pressed = [(dt, k, label) for when, k, label in edit().get("keys", {}).get(clip, [])
               if -.1 <= (dt := t-when) <= KEYS_SHOWN]
    s = state(tracks().get(clip), t)
    if s is None and not pressed:
        return frame
    layer = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    for dt, k, label in pressed:
        cap = keycaps(k, label)
        a = min(1, (dt+.1)/.12, (KEYS_SHOWN-dt)/.25)
        if a < 1:
            cap = cap.copy()
            cap.putalpha(cap.getchannel("A").point(lambda v: round(v*a)))
        layer.paste(cap, ((frame.width-cap.width)//2, frame.height-cap.height-40), cap)
    if s is None:
        out = frame.convert("RGBA")
        out.alpha_composite(layer)
        return out.convert("RGB")
    x, y, alpha, press, ring = s
    cx, cy, cw, ch = crop
    W, H = source_size
    fw, fh = frame.size
    scale = min(fw/(W*cw), fh/(H*ch))
    dw, dh = W*cw*scale, H*ch*scale
    def project(x, y):
        return (fw-dw)/2 + (x-cx)/cw*dw, (fh-dh)/2 + (y-cy)/ch*dh
    px, py = project(x, y)
    points = dw/(cw*WINDOW_WIDTH)  # output pixels per window point
    size = min(3.0, max(2.0, 1.5*points))*19  # a demo pointer reads larger than life
    if ring:
        strength, rx, ry = ring
        rx, ry = project(rx, ry)
        d = ImageDraw.Draw(layer)
        r = size*(.25+.95*(1-strength))
        d.ellipse((rx-r, ry-r, rx+r, ry+r), outline=(255, 255, 255, round(230*strength*alpha)), width=max(2, round(size/9)))
    cur, pad = arrow(round(size), bool(press))
    if alpha < 1:
        cur = cur.copy()
        cur.putalpha(cur.getchannel("A").point(lambda v: round(v*alpha)))
    layer.paste(cur, (round(px-pad), round(py-pad)), cur)
    out = frame.convert("RGBA")
    out.alpha_composite(layer)
    return out.convert("RGB")
