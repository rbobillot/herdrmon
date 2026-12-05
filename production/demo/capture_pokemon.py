#!/usr/bin/env python3
"""Film Pokémon Version Bleue inside the real, docked Herdrmon emulator.

Run with .cache/demo-env/bin/python -B production/demo/capture_pokemon.py.
Starts a new game from an explicitly identified, read-only cartridge copy.
No personal saves, save states or other ROMs are needed or accessed.
"""
import argparse
import bisect
import hashlib
import io
import json
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageStat
from capture_live import APP, HC, OUT, Fixture

ROM_NAME = "Pokemon - Version Bleue (France) (SGB Enhanced).gb"
CHECKSUM = "73dee67befed0c39cd0a6ed53a98ff5b98b3bddc3e7a0dae1d982776a4d0889b"
ROM = Path.home() / "Downloads/ROMs" / ROM_NAME
FPS = 24
FF = imageio_ffmpeg.get_ffmpeg_exe()
# 16×16 thresholded luminance measurements of actual French game screens.
# These are positive readiness/verification checks only; never render them.
MARKS = {
    "nouveau": "fff08000c0000000fff000000000000000000000000000000000000000000000",
    "player": "ff808000c0000000001820180018201800188018ff80ffff80000000a404ffff",
    "rival": "ff808000c0000000001c001c000c301800188010ff80ffff800000008420ffff",
    "bedroom": "c003c003c003c103c303c303c303e31bc11bc01bffffffffffffffffffffffff",
    "grass": "07f007e007f007e007f007e007e0ffffffff00000000ffffa0008000c000ffff",
    "grass_edge": "07f007e007f007e007f007e007e0ffffffff00000000e03fe07fe03fe0ffe0ff",
}

# Seconds from the bedroom shot (all directions are gamepad holds at 1×).
# Pauses are deliberate: let each scroll/warp finish before changing axis.
WALK = [
    (.35, "right", .76), (1.24, "up", 1.45), (2.91, "right", .70),
    (4.38, "down", 1.83), (6.42, "left", .95), (7.66, "down", .43),
    (8.96, "right", 1.24), (10.53, "up", 1.97), (13.0, "up", .30),
]


def wait(test, what, seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = test()
        if result:
            return result
        time.sleep(.025)
    raise RuntimeError("Timed out: " + what)


class Blue(Fixture):
    def setup(self, rom):
        if hashlib.sha256(rom.read_bytes()).hexdigest() != CHECKSUM:
            raise ValueError("This capture is calibrated for the French Blue cartridge")
        cart = self.base / "Pokémon Version Bleue.gb"
        shutil.copyfile(rom, cart)
        cart.chmod(0o400)
        # Keep new shell profiles, histories and personal defaults out of this window.
        sandbox_home = self.base / "home"
        sandbox_home.mkdir()
        self.env["HOME"] = str(sandbox_home)
        self.start()
        self.go.touch()
        self.do("layout.switch", {"name": "herdrmon"})
        self.do("layout.resize", {"id": "party", "px": 248})
        self.do("layout.resize", {"id": "world", "px": 160})
        self.dismiss()
        self.do("herdrmon.play_rom_tab_muted:" + str(cart))
        saves = self.home / "herdrmon/saves"
        self.ctrl = saves / ".ctrl"
        status = saves / ".status.json"
        wait(status.is_file, "ROM launch")
        self.boot = time.monotonic()
        info = json.loads(status.read_text())
        sav = Path(info["sav"])
        if (info["system"] != "GB" or not info["playing"] or not info["muted"]
                or Path(info["rom"]) != cart or not sav.resolve().is_relative_to(saves.resolve())):
            raise RuntimeError("Unexpected emulator session")
        wait(lambda: self.pane_active(), "active emulator tab")
        self.dismiss()

    def tidy_pane(self):
        # A fresh Herdr installation can auto-place Fixture's unrelated cue
        # controller into an empty side block after discovering the new mods.
        layout = json.loads((self.home / "layouts/herdrmon.json").read_text())
        for child in layout["children"]:
            if child.get("content", {}).get("mod") == "film-controls":
                self.do("layout.hide", {"id": child["id"]})

    def new_game(self):
        path = self.base / "cue.png"

        def distance(scene):
            shot(self, path)
            return mark_distance(path, scene)

        def advance(scene, key, timeout, cadence, tolerance):
            until = time.monotonic() + timeout
            while time.monotonic() < until:
                if distance(scene) <= tolerance:
                    print("Reached", scene, flush=True)
                    return
                self.press(key)
                time.sleep(cadence)
            raise RuntimeError(f"Game did not reach {scene}: score {distance(scene)}")

        # A fade may take several seconds after Start; pressing B too early
        # would cancel Nouveau jeu and silently return the live game to title.
        advance("nouveau", "enter", 30, 2.8, 8)
        self.send("speed_up", "speed_up")
        self.press("x")  # Nouveau jeu
        time.sleep(1.0)
        # B advances Oak's dialogue but cannot select a name. On both name
        # pickers Down+A selects the first built-in name, BLUE and RED.
        for scene in ("player", "rival"):
            advance(scene, "z", 40, .045, 12)
            self.press("down", .055)
            self.press("x", .09)
            time.sleep(.65)
        advance("bedroom", "z", 40, .045, 13)
        self.send("speed_down", "speed_down")
        time.sleep(1.7)
        self.send("save:2")  # disposable, repeatable camera mark in the bedroom
        time.sleep(1.7)

    def pane_active(self):
        pref = json.loads((self.home / "shared.json").read_text()).get("herdrmon.emu", {})
        if not pref or pref.get("mode") != "tab" or pref.get("overlayId") is not None:
            return False
        st = json.loads(self.run(APP, "status"))
        if st.get("errors") or st.get("floats") or st.get("overlays"):
            return False
        spaces = json.loads(self.run(APP, "ls"))["spaces"]
        return any(tab["active"] and term["terminal"] == pref["terminal"]
                   and term["pane"] == st.get("focused_pane")
                   for space in spaces if space["active"] for tab in space["tabs"]
                   for term in tab["terminals"])

    def send(self, *commands):
        wait(lambda: not self.ctrl.exists(), "private control queue")
        next_cmd = self.ctrl.with_suffix(".next")
        next_cmd.write_text("\n".join(commands) + "\n")
        next_cmd.replace(self.ctrl)
        wait(lambda: not self.ctrl.exists(), "emulator acknowledgement")

    def press(self, key, seconds=.12):
        self.send("key_down:" + key)
        try:
            time.sleep(seconds)
        finally:
            self.send("key_up:" + key)

    def finish(self):
        try:
            if self.core and self.proc and self.proc.poll() is None:
                # Do not leave a kept terminal or our recording cartridge running.
                self.run(APP, "do", "herdrmon.emu_stop", check=False)
                for term in json.loads(self.run(HC, "ls", "--json")).get("terminals", []):
                    if term.get("state") == "live":
                        self.run(HC, "kill", term["address"], check=False)
        finally:
            super().finish()


def shot(f, path):
    f.run(APP, "shot", str(path))


def framing(path):
    with Image.open(path) as im:
        w, h = im.size
        # 248 logical px sidebar; keep the adjacent authentic workspace from
        # the very top (tab bar) through both borders and a strip of Littleroot.
        x = round(w * 248 / 1280 / 2) * 2
        crop = (x, 0, w - x, round((w-x)*9/16/2)*2)
        if crop[3] > h:
            raise RuntimeError("Unexpected private window aspect")
        row = np.asarray(im.convert("RGB"))[h//2]
        bg = np.flatnonzero(np.all(row == [16, 36, 30], axis=1))
        if not len(bg) or bg[-1] < w*.965:
            raise RuntimeError("Emulator pane did not fill the private workspace")
        # Locate the actual game image between the terminal's two margins.
        gaps = np.diff(bg)
        i = int(np.argmax(gaps))
        left, right = int(bg[i])+1, int(bg[i+1])
        if not .27*w < right-left < .42*w:
            raise RuntimeError(f"No GB display inside expected pane margins: {(left, right, w, h)}")
        # A central inset excludes terminal UI and world animation entirely.
        motion = (left+12, int(.17*h), right-12, int(.70*h))
        return crop, motion


def mark_distance(path, scene):
    with Image.open(path) as im:
        _, (left, _, right, _) = framing(path)
        box = left-12, round(im.height*205/1440), right+12, round(im.height*1054/1440)
        thumb = im.convert("L").crop(box).resize((16,16), Image.Resampling.BOX)
        mask = int.from_bytes(np.packbits(np.asarray(thumb) < 190).tobytes(), "big")
    return (mask ^ int(MARKS[scene], 16)).bit_count()


def record(f, name, duration, actions=()):
    folder = f.base / name
    folder.mkdir()
    initial = folder / "initial.png"
    shot(f, initial)
    diagnostic = OUT / "proof" / "blue-setup"
    diagnostic.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(initial, diagnostic / (name+"-first.png"))
    crop, motion = framing(initial)
    t0 = time.monotonic()
    errors = []

    def play():
        try:
            for at, key, hold in actions:
                time.sleep(max(0, t0 + at - time.monotonic()))
                f.press(key, hold)
        except Exception as exc:
            errors.append(exc)

    thread = threading.Thread(target=play)
    thread.start()
    times, paths = [0.], [initial]
    try:
        while time.monotonic() - t0 < duration:
            path = folder / f"{len(paths):05d}.png"
            before = time.monotonic()
            shot(f, path)
            times.append((before + time.monotonic())/2 - t0)
            paths.append(path)
    finally:
        thread.join()
    if errors:
        raise errors[0]
    shutil.copyfile(paths[-1], diagnostic/(name+"-last.png"))
    final_crop, final_motion = framing(paths[-1])
    # The edge anti-alias can equal the terminal background on a particular
    # game scanline. A pixel of uncertainty is not a layout change.
    if not f.pane_active() or final_crop != crop or max(abs(a-b) for a, b in zip(motion, final_motion)) > 6:
        raise RuntimeError(f"Tab/framing changed: {crop=} {final_crop=} {motion=} {final_motion=}; "
                           f"window: {f.run(APP, 'status')}")
    if name == "blue-pane":
        start = mark_distance(initial, "bedroom")
        end = min(mark_distance(paths[-1], s) for s in ("grass", "grass_edge"))
        if start > 13 or end > 18:
            raise RuntimeError(f"Walking route missed a mark: bedroom distance {start}, grass distance {end}")
    print(name, len(paths), "real window renders", flush=True)
    return name, duration, times, paths, crop, motion


def encode(take, out):
    name, duration, times, paths, crop, motion = take
    frame_count = round(duration*FPS)
    x, y, w, h = crop
    selections = [max(0, bisect.bisect_right(times, i / FPS) - 1) for i in range(frame_count)]
    movie = paths[0].parent / (name+".mp4")
    with subprocess.Popen([FF, "-v", "error", "-f", "image2pipe", "-vcodec", "png", "-framerate", str(FPS),
                           "-i", "-", "-vf", f"crop={w}:{h}:{x}:{y},scale=1920:1080:flags=lanczos,setsar=1",
                           "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "14",
                           "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(movie)], stdin=subprocess.PIPE) as enc:
        for i in selections:
            enc.stdin.write(paths[i].read_bytes())
        enc.stdin.close()
        if enc.wait() != 0:
            raise RuntimeError("H.264 encoding failed")

    # Verify the encoded movie (not just screenshots). Difference counts use
    # only the game area; a clock, world NPC or tab activity can't pass them.
    mx, my, mr, mb = motion
    left, top = round((mx-x)*1920/w), round((my-y)*1080/h)
    mw, mh = round((mr-mx)*1920/w), round((mb-my)*1080/h)
    raw = subprocess.check_output([FF, "-v", "error", "-xerror", "-i", str(movie),
                                  "-vf", f"crop={mw}:{mh}:{left}:{top},scale=144:128:flags=area",
                                  "-pix_fmt", "gray", "-f", "rawvideo", "-"])
    frames = np.frombuffer(raw, np.uint8).reshape((-1, 128, 144)).astype(np.int16)
    changes = np.abs(np.diff(frames, axis=0)).mean(axis=(1, 2))
    changed = int((changes > .9).sum())
    if len(frames) != frame_count or changed < 40:
        raise RuntimeError(f"{name}: encoded GB frames {len(frames)}, visible changes {changed}")
    proof = out / "proof" / name
    proof.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("RGB", (480*2, 294*4), "#172521")
    draw = ImageDraw.Draw(sheet)
    maes = []
    for j, at in enumerate((.25, 2, 4, 6, 8, 10, 12, duration-.5)):
        idx = round(at * FPS)
        png = subprocess.check_output([FF, "-v", "error", "-ss", str(idx/FPS), "-i", str(movie),
                                      "-frames:v", "1", "-vf", "scale=480:270:flags=lanczos",
                                      "-c:v", "png", "-f", "image2pipe", "-"])
        pic = Image.open(io.BytesIO(png)).convert("RGB")
        with Image.open(paths[selections[idx]]) as src:
            reference = src.convert("RGB").crop((x, y, x+w, y+h)).resize(pic.size, Image.Resampling.LANCZOS)
        mae = sum(ImageStat.Stat(ImageChops.difference(pic, reference)).mean)/3
        if mae > 4:
            raise RuntimeError("Encoded frame disagrees with renderer")
        maes.append(round(mae, 3))
        px, py = (j%2)*480, (j//2)*294
        sheet.paste(pic, (px, py+24))
        draw.text((px+6, py+4), f"{name}   {at:g}s", fill="white")
    sheet.save(proof/"decoded.jpg", quality=94)
    meta = {"source": "herdr-app shot, private window renderer; real GB terminal in active tab",
            "width": 1920, "height": 1080, "fps": FPS, "frames": len(frames), "duration": duration,
            "audio": False, "game_speed": 1, "source_frames": len(paths), "renderer_crop_xywh": crop,
            "game_roi_for_verification_xywh": [left, top, mw, mh], "changed_adjacent_game_frames": changed,
            "proof_frame_mae": maes}
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=out, prefix=name+"-", suffix=".partial", delete=False) as pending:
        tmp = Path(pending.name)
    try:
        shutil.copyfile(movie, tmp)
        tmp.replace(out / movie.name)
    finally:
        tmp.unlink(missing_ok=True)
    (out / (name+".json")).write_text(json.dumps(meta, indent=2)+"\n")
    print(name, changed, "visible encoded game changes;", out/movie.name, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rom", type=Path, default=ROM)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--only", choices=["title", "walk"], help="replace only one take")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="hf-blue-", dir="/tmp") as work:
        f = Blue(Path(work))
        try:
            f.setup(args.rom.expanduser())
            time.sleep(max(0, f.boot + 7.5 - time.monotonic()))
            f.tidy_pane()
            time.sleep(max(1.0, f.boot + 10.4 - time.monotonic()))
            takes = []
            if args.only != "walk":
                takes.append(record(f, "blue-title", 15))
            if args.only != "title":
                f.new_game()
                takes.append(record(f, "blue-pane", 15.5, WALK))
        finally:
            f.finish()
        for take in takes:
            encode(take, args.out)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    main()
