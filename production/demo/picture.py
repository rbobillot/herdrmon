"""Silent, seekable 1080p picture for the Herdrmon demo. PIL is the only dependency.

The PNG/GIF captures and fonts are in the checkout; the sprite/tile sources come
from its normal Emerald bake (node tools/build-art.mjs). No private footage.
"""

from bisect import bisect_right
from functools import lru_cache
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "mods/herdrmon/art/emerald"
FONTS = ROOT / "mods/herdrmon/fonts"
SIZE = (1920, 1080)
PIXEL = Image.Resampling.NEAREST
INK, DEEP, PANEL = "#102522", "#0b1c1b", "#19352f"
PAPER, MINT, GOLD = "#fff8e6", "#9ff2ba", "#ffbd6a"
MUTED, RULE = "#abc5b8", "#426554"
L, R = 92, 1828


def ease(n):
    n = max(0.0, min(1.0, n))
    return n * n * (3 - 2 * n)


def lerp(a, b, q):
    return a + (b - a) * q


@lru_cache(maxsize=128)
def font(face, size):
    if face == "pixel":
        return ImageFont.truetype(str(FONTS / "Silkscreen-Regular.ttf"), size)
    if face == "logo":
        return ImageFont.truetype(str(FONTS / "PixelifySans.ttf"), size)
    # Match the pilot where its system typefaces exist. Pillow resolves names
    # on each platform; the bundled pixel face also has real French glyphs.
    for name, idx in {
        "body": (("Avenir Next.ttc", 2), ("DejaVuSans.ttf", 0)),
        "mono": (("Menlo.ttc", 0), ("DejaVuSansMono.ttf", 0)),
    }[face]:
        try:
            return ImageFont.truetype(name, size, index=idx)
        except OSError:
            pass
    return font("logo", size)


def text(d, x, y, s, size, color=PAPER, face="body", anchor="ls", limit=None):
    f = font(face, size)
    if limit is not None and f.getlength(s) > limit:
        f = font(face, max(1, int(size * limit / f.getlength(s))))
    d.text((round(x), round(y)), s, font=f, fill=color, anchor=anchor)


def rect(d, x, y, w, h, color):
    if w >= 1 and h >= 1:
        d.rectangle((round(x), round(y), round(x+w)-1, round(y+h)-1), fill=color)


def mark(d, x, y, scale, color):
    for j, row in enumerate(("00111100", "01111110", "11111111", "11100111",
                             "00011000", "11100111", "01111110", "00111100")):
        for i, v in enumerate(row):
            if v == "1":
                rect(d, x+i*scale, y+j*scale, scale, scale, color)


# The Herdrmon "Prompt Ball": a Poké Ball whose button is a shell prompt.
LOGO = (".........KK.........", "......KKKEEKKK......", "....KKEEEEEEEDKK....",
        "...KELLEEEEEEDDDK...", "..KEELEEEEEEEDDDDK..", "..KEEEEEEEEEEDDDDK..",
        ".KEEEKKKKKKKKKKDDDK.", ".KEEEKWWWWWWWWKDDDK.", ".KEEEKWKWWWWWWKDDDK.",
        ".KKKKKWWKWWWWWKKKKK.", ".KKKKKWWWKWWWWKKKKK.", ".KWWWKWWKWWWWWKSSSK.",
        ".KWWWKWKWWGGGWKSSSK.", ".KWWWKKKKKKKKKKSSSK.", "..KWWWWWWWWWWSSSSK..",
        "..KWWWWWWWWWWSSSSK..", "...KWWWWWWWWWSSSK...", "....KKWWWWWWWSKK....",
        "......KKKWWKKK......", ".........KK.........")
LOGO_COLORS = {"K": "#0b1c1b", "E": "#2fa36b", "D": "#1c6b47", "L": "#7fe0a0",
               "W": PAPER, "G": GOLD, "S": "#c9d9cf"}


def logo(scale):
    im = Image.new("RGBA", (len(LOGO[0])*scale, len(LOGO)*scale), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for j, row in enumerate(LOGO):
        for i, k in enumerate(row):
            if k != ".":
                rect(d, i*scale, j*scale, scale, scale, LOGO_COLORS[k])
    return im


@lru_cache(maxsize=10)
def source(path):
    with Image.open(ROOT / path) as im:
        return im.convert("RGB")


@lru_cache(maxsize=20)
def native(path):
    """Undo the bake's integer 4× enlargement once, before sampling cells."""
    file = ART / path
    if not file.is_file():
        raise FileNotFoundError(f"Missing Emerald bake: {file}. Run node tools/build-art.mjs.")
    with Image.open(file) as im:
        return im.convert("RGBA" if not path.startswith(("towns/", "locations/")) else "RGB").resize(
            (im.width // 4, im.height // 4), PIXEL)


@lru_cache(maxsize=32)
def cell(path, w, h, col=0, row=0):
    return native(path).crop((col*w, row*h, (col+1)*w, (row+1)*h))


@lru_cache(maxsize=12)
def specimen(name, height):
    s = native(f"mons/{name}-front.png")
    s = s.crop(s.getbbox())
    return s.resize((round(s.width*height/s.height), height), PIXEL)


def paste(im, spr, x, y):
    im.paste(spr, (round(x), round(y)), spr if spr.mode == "RGBA" else None)


def camera(im, dest, src, cx, cy, width):
    """Aspect-correct crop; return source → output projection for annotations."""
    x, y, w, h = dest
    sw = min(width, src.width, src.height*w/h)
    sh = sw*h/w
    sx = min(max(cx-sw/2, 0), src.width-sw)
    sy = min(max(cy-sh/2, 0), src.height-sh)
    im.paste(src.resize((w, h), PIXEL, box=(sx, sy, sx+sw, sy+sh)), (x, y))
    return lambda a, b: (x+(a-sx)*w/sw, y+(b-sy)*h/sh)


def rim(d, box):
    x, y, w, h = box
    d.rectangle((x-2, y-2, x+w+1, y+h+1), outline=RULE, width=2)


def brackets(d, x, y, w, h, col=GOLD, length=20):
    for xx, dx in ((x, 1), (x+w, -1)):
        for yy, dy in ((y, 1), (y+h, -1)):
            d.line([(round(xx+dx*length), round(yy)), (round(xx), round(yy)),
                    (round(xx), round(yy+dy*length))], fill=col, width=4)


@lru_cache(maxsize=8)
def _plate(label, index, total):
    im = Image.new("RGB", SIZE, INK)
    d = ImageDraw.Draw(im)
    mark(d, L, 49, 5, MINT)
    text(d, L+59, 81, "HERDRMON", 32, face="pixel")
    text(d, 353, 80, "/  HOENN", 24, MUTED, "pixel")
    text(d, R, 80, f"{label}     /     {index+1:02d} · {total:02d}", 25, MUTED, "pixel", "rs")
    rect(d, L, 113, R-L, 2, RULE)
    return im


@lru_cache(maxsize=150)
def caption_plate(caption):
    s = " ".join(caption.split())
    # Keep French punctuation with its preceding word. For two lines, choose
    # the most balanced break in *pixels*, not the midpoint in characters.
    joined = s
    for p in (":", ";", "!", "?"):
        joined = joined.replace(" "+p, "\xa0"+p)
    words = joined.split(" ")
    f = font("body", 47)
    maxw = 1540
    lines = [joined]
    if f.getlength(joined) > maxw and len(words) > 1:
        choices = [(" ".join(words[:i]), " ".join(words[i:])) for i in range(1, len(words))]
        lines = min(choices, key=lambda a: max(f.getlength(a[0]), f.getlength(a[1])))
    width = max(f.getlength(v) for v in lines)
    if width > maxw:
        f = font("body", max(1, int(47*maxw/width)))
    width = math.ceil(max(f.getlength(v) for v in lines))
    height = 88 if len(lines) == 1 else 139
    card = Image.new("RGBA", (width+76, height))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((0, 0, card.width-1, height-1), radius=13, fill="#0b201f")
    for i, line in enumerate(lines):
        d.text((card.width//2, 60+i*51), line, font=f, fill=PAPER, anchor="ms")
    return card


@lru_cache(maxsize=1)
def field_frames():
    # Composited frames of only the game portion: no fixture captions,
    # language-specific badges or irrelevant exit/return rehearsal.
    result, delays = [], []
    with Image.open(ROOT / "docs/field-presence.gif") as im:
        for i in range(19):
            im.seek(i)
            result.append(im.convert("RGB").crop((90, 70, 1190, 358)))
            delays.append(im.info["duration"]/1000)
    return result, delays


def beat_frame(start, end, seconds):
    delays = field_frames()[1]
    edges = [sum(delays[start:i+1]) for i in range(start, end)]
    return start + bisect_right(edges, max(0, seconds))


def line_clock(scene, lang, line, t, duration):
    """Prefer voice cue starts supplied by the editor; keep random seeks pure."""
    lines = scene[lang]["lines"]
    starts = scene.get("line_starts")
    if starts is None:
        lengths = [len(v) for v in lines]
        lead = min(.75 if scene["shot"] == "arrival" else .30, duration*.14)
        starts = [lead+(duration-lead)*sum(lengths[:i])/sum(lengths) for i in range(len(lines))]
    line = min(max(0, line), len(lines)-1)
    a = starts[line]
    b = starts[line+1] if line+1 < len(starts) else duration
    return t-a, max(.05, b-a)


class Picture:
    """Picture("en" | "fr").frame(...) → a new 1920×1080 PIL RGB image."""

    def __init__(self, lang):
        if lang not in ("en", "fr"):
            raise ValueError(f"Unknown demo language: {lang}")
        self.lang = lang

    def l(self, en, fr):
        return fr if self.lang == "fr" else en

    def frame(self, scene: dict, index: int, total: int, t: float, duration: float,
              line_index: int, caption: str) -> Image.Image:
        """t is local seconds (24 fps); scene/index/line are independent of prior frames."""
        shot = scene["shot"]
        method = {"arrival": self._arrival, "party": self._party, "child": self._child,
                  "reply": self._reply, "fly": self._fly, "sanctuary": self._sanctuary,
                  "outro": self._outro}[shot]
        line = max(0, line_index)
        local, span = line_clock(scene, self.lang, line, t, duration)
        im = method(scene[self.lang]["title"], index, total, t, line, local, span)
        if caption and caption.strip():
            c = caption_plate(caption)
            paste(im, c, (SIZE[0]-c.width)//2, 1024-c.height)
        return im

    def _base(self, label, i, n):
        return _plate(label, i, n).copy()

    def _opening(self, i, n, t, connected):
        im = self._base("TERMINAL", i, n)
        d = ImageDraw.Draw(im)
        rect(d, 178, 243, 1564, 527, DEEP)
        rect(d, 178, 243, 1564, 4, MINT)
        text(d, 243, 329, self.l("SESSION 01     /     LOCAL SHELL",
                                "SESSION 01     /     SHELL LOCAL"), 31, MUTED, "pixel")
        k = max(0, min(6, int((t-.30)*10)))
        text(d, 253, 574, "›", 164, MINT, "mono")
        cmd = "claude"[:k]
        text(d, 423, 572, cmd, 144, face="mono")
        if k < 6 or int(t*2) % 2 == 0:
            rect(d, 432+font("mono", 144).getlength(cmd), 463, 13, 127, GOLD)
        if connected:
            rect(d, 255, 670, 14, 14, MINT)
            text(d, 289, 689, self.l("Agent connected", "Agent connecté"), 34, MINT)
        for j in range(7):
            h = 16+int((1+math.sin(5.5*t+j*1.1))*15)
            rect(d, 1516+j*20, 690-h, 9, h, "#548974")
        return im

    def _arrival(self, title, i, n, t, line, local, span):
        # Cue against the question in each original recording, measured from
        # the first syllable. The field is visible *before* the ball is thrown.
        # Pace can differ between cuts. Removing the outgoing handle leaves
        # the edited take; scale the original phrase onset to that length.
        original_span = self.l(5.26, 4.70)
        rate = max(.65, min(1.4, (span-.28)/original_span))
        question = min(span*.46, self.l(1.91, 2.01)*rate)
        cut, u = local-question+.23, local-question-.34
        if cut < 0:
            return self._opening(i, n, t, local >= 0 and t >= .9)
        q = ease(cut/2.75)
        w = round(1920/lerp(7, 7.45, q))
        h = round(1080*w/1920)
        left, top = round(494+6*q)-w//2, 299-h//2
        street = native("towns/petalburg.png").crop((left, top, left+w, top+h))
        x, y = 520-left, 306-top
        paste(street, cell("walkers/may_green.png", 16, 32, 3), x-72, y-32)

        def place(sprite, dx=0, dy=0, scale=1, opacity=1, centered=False):
            if opacity <= 0:
                return
            if scale != 1:
                sprite = sprite.resize((max(1, round(sprite.width*scale)),
                                        max(1, round(sprite.height*scale))), PIXEL)
            if opacity < 1:
                sprite = sprite.copy()
                sprite.putalpha(sprite.getchannel("A").point(lambda v: round(v*opacity)))
            paste(street, sprite, x+dx-sprite.width/2, y+dy-sprite.height/(2 if centered else 1))

        # In-phase keyframes from ballFxFrame("in", ms) in mods/herdrmon/balls.js.
        if u >= 0:
            ball, dx, dy, opacity = None, 0, 0, 1
            if u < .16:
                v = u/.16
                ball, dx, dy = 0, -18*(1-v), -16*(1-v)-48*v*(1-v)
            elif u < .2:
                ball = 1
            elif u < .42:
                ball = 2
            if .25 <= u < .5:
                v = min(1, (u-.25)/.17)
                opacity = 1-v
                place(cell("mons/charmeleon-icon-white.png", 32, 32),
                      scale=.15+.85*v, opacity=min(1, (.5-u)/.08))
            if u >= .42:
                place(cell("mons/charmeleon-icon.png", 32, 32, 0, int(max(0, u-.5)*2) % 2),
                      opacity=min(1, (u-.42)/.08))
            if ball is not None:
                place(cell("balls/poke.png", 16, 16, ball), dx, dy-6,
                      opacity=opacity, centered=True)
            if .20 <= u < .25:
                place(cell("effects/ball_open.png", 16, 16), 0, -12,
                      opacity=1-.6*(u-.2)/.05, centered=True)
        im = street.resize(SIZE, PIXEL)
        d = ImageDraw.Draw(im)
        rect(d, L, 56, 470, 68, INK)
        mark(d, L+19, 75, 4, MINT)
        text(d, L+72, 103, self.l("PETALBURG CITY", "CLÉMENTI-VILLE"), 32, face="pixel")
        if u > .60:
            xx, yy = round(x*1920/w), round((y+1)*1080/h)
            rect(d, xx-142, yy, 284, 54, INK)
            text(d, xx, yy+37, "01 / AGENT", 26, MINT, "pixel", "ms")
        if cut < .24:
            old = self._opening(i, n, t-cut, True)
            for j in range(12):
                edge = round(240*ease((cut-(j % 4)*.014)/.19))*8
                if edge < 1920:
                    im.paste(old.crop((edge, j*90, 1920, (j+1)*90)), (edge, j*90))
                if 0 < edge < 1920:
                    rect(d, edge-8, j*90, 8, 90, MINT)
        return im

    def _party(self, title, i, n, t, line, local, span):
        im = self._base(self.l("WORKSPACE", "ESPACE DE TRAVAIL"), i, n)
        d = ImageDraw.Draw(im)
        src = source("preview.png")
        if line == 0:
            # Keep the entire interface in view before cutting in to the crew.
            text(d, L, 277, self.l("PETALBURG CITY", "CLÉMENTI-VILLE"), 28, GOLD, "pixel")
            for j, s in enumerate(self.l(("Meet", "the team."), ("L’équipe", "au travail."))):
                text(d, L-3, 399+88*j, s, 91, face="logo", limit=450)
            rect(d, L, 553, 340, 2, RULE)
            text(d, L, 607, self.l("Live terminal", "Terminal actif"), 36, MINT)
            text(d, L, 665, self.l("Party roster", "Membres de l’équipe"), 34, MUTED)
            w = round(1186+48*ease(local/span))
            h = round(w*9/16)
            box = (R-w, 488-h//2, w, h)
            camera(im, box, src, 960, 540, 1920)
            rim(d, box)
        else:
            text(d, L, 210, title, 70, face="logo")
            text(d, R, 205, self.l("THE LEFT SIDEBAR", "LA BARRE LATÉRALE"), 24, MUTED, "pixel", "rs")
            focus = 0 if local < span*.49 else 1
            for j, (mon, who, task, job, cy) in enumerate((
                ("charmeleon", "CLAUDE CODE", self.l("Fix login", "Corriger la connexion"), "01", 144),
                ("mudkip", self.l("MUDKIP  /  CODEX", "GOBOU  /  CODEX"),
                 self.l("Migrate the database", "Migrer la base de données"), "02", 207),
            )):
                y = 256+j*292
                rect(d, L, y, R-L, 265, PANEL)
                accent = GOLD if j == 0 else MINT
                rect(d, L, y, 7, 265, accent if j == focus else RULE)
                p = specimen(mon, 150)
                paste(im, p, 250-p.width//2, y+124-p.height//2)
                text(d, 410, y+98, job+"   /   "+who, 28, accent, "pixel")
                text(d, 406, y+173, task, 56, limit=670)
                # The actual selected/unselected sidebar rows, not recreated UI.
                box = (1150, y+76, 630, 114)
                camera(im, box, src, 200, cy, 336)
                if j == focus:
                    brackets(d, box[0]-7, box[1]-7, box[2]+14, box[3]+14, accent)
        return im

    def _child(self, title, i, n, t, line, local, span):
        im = self._base(self.l("FIELD NOTES", "CARNET DE TERRAIN"), i, n)
        d = ImageDraw.Draw(im)
        if line == 0:
            age = local-span*.42
            f = 0 if age < 0 else beat_frame(1, 8, age)
            step = 0
        else:
            age = local-span*.60
            f = 9 if age < 0 else beat_frame(11, 18, age)
            step = 1 if age < 0 else 2
        text(d, L, 211, title, 73, face="logo")
        label = self.l(("SEND OUT", "SWITCH FOCUS", "RECALL"), ("APPARITION", "CHANGEMENT DE FENÊTRE", "RAPPEL"))[step]
        text(d, R, 204, f"0{step+1}   /   {label}", 29, GOLD, "pixel", "rs")
        box = (L, 254, R-L, 454)
        field = field_frames()[0][f]
        projection = camera(im, box, field, field.width/2, field.height/2, field.width)
        rim(d, box)
        rect(d, L, 710, R-L, 133, PANEL)
        roles = self.l(("TRAINER", "PARENT", "CHILD"), ("DRESSEUSE", "PARENT", "ENFANT"))
        names = self.l(("May", "Charmander", "Mudkip"), ("Flora", "Salamèche", "Gobou"))
        # Coordinate origin of this crop is 90 px into the fixture; in both
        # languages labels follow the same three actual actor positions.
        for j, sx in enumerate((330, 618, 1002)):
            x, _ = projection(sx-90, 0)
            if j == 2 and f in (0, 18):
                continue
            active = (j == 1 and step == 0) or (j == 2 and step == 1)
            color = GOLD if active else MUTED
            rect(d, x-2, 709, 4, 17, color)
            text(d, x, 761, roles[j], 23, color, "pixel", "ms")
            text(d, x, 815, names[j], 38, PAPER, "body", "ms")
        return im

    def _reply(self, title, i, n, t, line, local, span):
        im = self._base(self.l("TOWN DIALOGUE", "DIALOGUE EN VILLE"), i, n)
        d = ImageDraw.Draw(im)
        text(d, L, 209, title, 73, face="logo")
        text(d, L, 299, "258   /   "+self.l("MUDKIP", "GOBOU"), 29, GOLD, "pixel")
        p = specimen("mudkip", 222)
        paste(im, p, 326-p.width//2, 327+round(3*math.sin(2*t)))
        rect(d, L, 590, 445, 2, RULE)
        if line == 0:
            text(d, L, 667, self.l("Needs you", "En attente"), 51, MINT)
            text(d, L, 731, self.l("Database migration", "Migration de la base"), 34, MUTED)
            q = ease(local/(span*.68))
            still = source("docs/overworld.png")
            # Move from town to the MIGRATE DB party entry and its status icon.
            cx, cy, sw = lerp(.35, .145, q), lerp(.47, .367, q), lerp(.68, .34, q)
        else:
            text(d, L, 662, self.l("01   Reply", "01   Répondre"), 42, MINT)
            text(d, L, 733, self.l("02   Open terminal", "02   Ouvrir le terminal"), 40, PAPER)
            q = ease(local/(span*.58))
            still = source("docs/dialogue.png")
            cx, cy, sw = lerp(.64, .82, q), .865, lerp(.76, .39, q)
        box = (616, 187, 1212, 658)
        project = camera(im, box, still, cx*still.width, cy*still.height, sw*still.width)
        rim(d, box)
        if line > 0 and q > .55:
            # Bracket the real Reply… and Open panes controls, without hiding text.
            ax, ay = project(.868*still.width, .763*still.height)
            bx, by = project(.992*still.width, .877*still.height)
            brackets(d, ax, ay, bx-ax, by-ay)
        return im

    def _fly(self, title, i, n, t, line, local, span):
        im = self._base(self.l("TOWN MAP", "CARTE DE HOENN"), i, n)
        d = ImageDraw.Draw(im)
        text(d, L, 238, title, 80, face="logo", limit=665)
        text(d, L, 320, self.l("FLY   /   DESTINATION", "VOL   /   DESTINATION"), 29, GOLD, "pixel")
        q = ease((local/span-.24)/.57)
        land = (L, 379, 650, 276)
        camera(im, land, native("locations/legends.png"), 483-23*q, 540-58*q, 430-48*q)
        rim(d, land)
        text(d, L, 740, self.l("Sootopolis City", "Atalanopolis"), 56, MINT)
        text(d, L, 796, self.l("Hoenn region", "Région de Hoenn"), 32, MUTED)
        # This is the actual fly popup (the first row is Sootopolis); push
        # through some surrounding workspace to the complete chooser.
        box = (818, 153, 1010, 702)
        camera(im, box, source("docs/fly.png"), lerp(1264, 1300, q),
               lerp(682, 729, q), lerp(1040, 780, q))
        rim(d, box)
        return im

    def _sanctuary(self, title, i, n, t, line, local, span):
        im = self._base(self.l("SANCTUARY", "SANCTUAIRE"), i, n)
        d = ImageDraw.Draw(im)
        text(d, L, 231, title, 84, face="logo")
        if line == 0:
            text(d, L, 306, self.l("THE MEADOW", "LA PRAIRIE"), 29, GOLD, "pixel")
            q = ease(local/span)
            land = (L, 365, 518, 272)
            camera(im, land, native("locations/route117.png"), 742+43*q, 254, 357)
            rim(d, land)
            text(d, L, 725, self.l("One pasture.", "Une prairie."), 50, MINT)
            text(d, L, 785, self.l("Several towns.", "Plusieurs villes."), 41, MUTED)
        else:
            text(d, L, 306, self.l("FILTER THE HERD", "FILTRER L’ÉQUIPE"), 29, GOLD, "pixel")
            rect(d, L, 397, 100, 102, MINT)
            text(d, L+50, 473, "F", 74, INK, "logo", "ms")
            text(d, L, 614, self.l("All", "Tous"), 45, MUTED)
            text(d, L, 692, self.l("Blocked", "Bloqués"), 60, MINT)
            text(d, L, 763, self.l("Working", "Au travail"), 45, MUTED)
        # Keep the actual "Filter: all" control and the meadow in view.
        box = (673, 174, 1155, 666)
        q = ease(local/(span*.72)) if line else 0
        still = source("docs/sanctuary.png")
        project = camera(im, box, still, lerp(.50, .58, q)*still.width,
                         lerp(.50, .38, q)*still.height, lerp(.84, .64, q)*still.width)
        rim(d, box)
        if line:
            ax, ay = project(.693*still.width, .107*still.height)
            bx, by = project(.760*still.width, .150*still.height)
            brackets(d, ax, ay, bx-ax, by-ay, length=13)
        return im

    def _outro(self, title, i, n, t, line, local, span):
        im = Image.new("RGB", SIZE, MINT)
        d = ImageDraw.Draw(im)
        mark(d, L, 49, 6, INK)
        text(d, L+76, 87, self.l("HERDR  /  EMERALD", "HERDR  /  ÉMERAUDE"), 35, INK, "pixel")
        text(d, R, 85, f"{self.lang.upper()}   /   {i+1:02d}", 30, INK, "pixel", "rs")
        rect(d, L, 122, R-L, 3, "#539978")
        rect(d, 1230, 184, 598, 634, INK)
        for yy in range(220, 786, 45):
            for xx in range(1265, 1800, 45):
                rect(d, xx, yy, 3, 3, "#395b4d")
        p = logo(22)
        paste(im, p, 1529-p.width//2, 501-p.height//2+round(3*math.sin(t*2)))
        text(d, L-7, 473, title, 195, INK, "logo", limit=1080)
        text(d, L, 584, self.l("Your terminal, in Hoenn.", "Votre terminal à Hoenn."), 67, INK, limit=1080)
        rect(d, L, 684, 1040, 3, "#539978")
        text(d, L, 771, "github.com/rbobillot/herdrmon", 46, INK, "mono", limit=1050)
        return im
