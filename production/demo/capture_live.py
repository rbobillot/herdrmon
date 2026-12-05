#!/usr/bin/env python3
"""Record live, window-only Herdrmon takes (never capture the macOS desktop).

Run: .cache/demo-env/bin/python production/demo/capture_live.py [take ...]
Requires herdr-app, hc, baked local assets, Pillow and imageio-ffmpeg.
Each run owns a new app home, core session and fixture. No sockets, saved
windows, settings, terminals, Git credentials or ROMs are copied from Herdr.
"""
import argparse
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

import imageio_ffmpeg
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".cache/herdrmon-demo/footage"
APP = shutil.which("herdr-app")
HC = shutil.which("hc")
NAMES = ("hero", "dialogue", "reply", "fly", "sanctuary", "customize", "shiny",
         "music", "legends", "emulator", "panels",
         "town", "legends-menu", "panels-menu", "emulator-menu", "fly-menu")
TAKE_FILES = {"customize": "look-live", "music": "sound-live", "town": "town-live",
              "legends-menu": "legends-live", "panels-menu": "panels-live", "emulator-menu": "emulator-live",
              "fly-menu": "fly-live"}
FPS = 24
RECORDER = OUT.parent / "capture-window"


def dump(path, obj):
    path.write_text(json.dumps(obj, indent=2) + "\n")


def demo_layout(path, mode):
    tree = json.loads((ROOT / "layouts/herdrmon.json").read_text())

    def apply(n):
        if n.get("id") == "middle" and mode in ("Hidden", "Greeting", "Legends"):
            n["hidden"] = True
        if n.get("id") == "world" and mode in ("Hidden", "Greeting", "Legends"):
            n["size"] = {"weight": 1}
        content = n.get("content", {})
        for props in (content.get("props"), content.get("pane", {}).get("header", {}).get("content", {}).get("props")):
            if not props or props["role"] not in ("bar", "party-head", "party", "pane", "world"):
                continue
            props.update(demo=True, demoFrame=1)
            if props["role"] in ("world", "bar"):
                props["demoCapture"] = True
            if props["role"] == "world" and mode == "Greeting":
                props["demoGreet"] = True
            if props["role"] == "bar" and mode == "Controls":
                props.pop("demo")
            if props["role"] == "world" and mode == "Legends":
                props.pop("demo")
        for c in n.get("children", []):
            apply(c)
    apply(tree)
    if mode in ("Controls", "Split", "Hidden", "Greeting", "Legends"):
        # Private, one-pixel fixture controller. It only has access to this
        # disposable app's preferences; no shipped product module is edited.
        tree["children"].append({"id": "film-control", "type": "block", "size": {"px": 1},
                                 "content": {"mod": "film-controls"}})
    dump(path, tree)


# Measured on the 1280×720 recording window: the bar's "Herdrmon" button.
OPTIONS_BUTTON = "{ x: 1183, y: 8, width: 87, height: 24 }"


def patch_pointer_surfaces(mod):
    """Make scripted opens land where a real click would put them (private copy only).

    A real mouse-down on "Herdrmon" stores its bounds and anchors Settings
    under it; a script has no mouse-down, so give it the measured button.
    Settings tabs switch in place, like a click on the tab, via `film.section`.
    """
    for name, old, new in (
        ("bar.js", "  openOptions(section) {\n    const b = this.optionsBounds;\n",
         "  openOptions(section) {\n    const b = this.optionsBounds ?? " + OPTIONS_BUTTON + ";\n"),
        # Clicking a character and choosing a dialogue option run the same
        # handlers as a mouse click: the trainer walks over, and REPLY closes
        # the dialogue and opens Reply anchored at the clicked choice.
        ("world.js", "    if (!this.demoCapture || checking()) return;\n    if (c === \"reply\") {",
         "    if (!this.demoCapture || checking()) return;\n"
         "    if (c.startsWith(\"film_talk:\")) {\n"
         "      const target = cast(this.X, { demo: true }).find((p) => p.address === c.slice(10));\n"
         "      if (target) this.onActorClick(target, cx, false);\n"
         "      cx.notify();\n"
         "      return;\n"
         "    }\n"
         "    if (c.startsWith(\"film_choose:\")) {\n"
         "      const [id, box] = c.slice(12).split(\"@\");\n"
         "      const d = this.dialogue, i = d ? d.choices.findIndex((ch) => ch.id === id) : -1;\n"
         "      const [x, y, width, height] = (box ?? \"\").split(\",\").map(Number);\n"
         "      if (i >= 0) this.confirmDialogue(d.id, cx, i, box ? { x, y, width, height } : null);\n"
         "      cx.notify();\n"
         "      return;\n"
         "    }\n"
         "    if (c === \"reply\") {"),
        # The demo Sanctuary pins "all" so screenshots ignore a saved filter;
        # this private home starts clean, so let the Filter click apply.
        # A click on a town's ▸ in the Fly map folds its spaces out in place.
        ("fly.js", "  rows() {\n", "  rows() {\n    if (shared(\"film.flyOpen\")) this.open.add(shared(\"film.flyOpen\"));\n"),
        ("sanctuary.js", "normalizeSanctuaryFilter(this.demo ? \"all\" : shared(FILTER_KEY))",
         "normalizeSanctuaryFilter(shared(FILTER_KEY))"),
        ("options.js", "    const selected = OPTION_SECTIONS.find(",
         "    if (shared(\"film.section\")) this.section = shared(\"film.section\");\n"
         "    const selected = OPTION_SECTIONS.find("),
    ):
        path = mod / name
        text = path.read_text()
        if not text.count(old):
            raise RuntimeError(f"Cannot patch {name} for pointer capture; update capture_live.py")
        path.write_text(text.replace(old, new))


class Fixture:
    def __init__(self, base, backend="renderer"):
        self.base = base
        self.backend = backend
        self.home = base / "app"
        self.home.mkdir()
        self.project = base / "potion-shop"
        self.project.mkdir()
        self.proc = None
        self.core = False
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("HC_", "HERDR_"))}
        self.env.update(HERDR_APP_HOME=str(self.home), HC_SESSION="film" + uuid.uuid4().hex[:7],
                        XDG_STATE_HOME=str(base / "state"), XDG_CONFIG_HOME=str(base / "config"),
                        XDG_CACHE_HOME=str(base / "cache"), XDG_DATA_HOME=str(base / "data"),
                        ZDOTDIR=str(base), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)

    def run(self, *args, check=True, timeout=15):
        r = subprocess.run(args, cwd=self.project, env=self.env, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, text=True, errors="replace", timeout=timeout)
        if check and r.returncode:
            raise RuntimeError(f"{Path(args[0]).name} {' '.join(map(str, args[1:3]))}: {r.stderr} {r.stdout}")
        return r.stdout.strip()

    def do(self, name, args=None):
        return self.run(APP, "do", name, json.dumps(args or {}))

    def switch(self, mode):
        self.do("layout.switch", {"name": "Film-" + mode})

    def start(self):
        installed = Path.home() / ".config/herdr-app"
        if not (ROOT / "mods/herdrmon/art/emerald/manifest.js").is_file():
            raise RuntimeError("Bake local art first with tools/install.sh")
        shutil.copytree(ROOT / "mods/herdrmon", self.home / "mods/herdrmon",
                        ignore=shutil.ignore_patterns("music"))
        patch_pointer_surfaces(self.home / "mods/herdrmon")
        for directory in ("layouts", "themes"):
            shutil.copytree(ROOT / directory, self.home / directory)
        asset = Path("herdrmon/bin/herdrmon-emu")
        if (installed / asset).is_file():
            (self.home / asset).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(installed / asset, self.home / asset)
        # Index our original cue rather than copying a personal soundtrack
        # index (which contains absolute paths) or depending on one existing.
        score = self.base / "score"
        score.mkdir()
        self.run(sys.executable, str(Path(__file__).with_name("cue.py")),
                 "--out", str(score / "001 After the build.wav"), timeout=45)
        (score / "tracks.txt").write_text("0:00 After the build\n")
        self.run("node", str(ROOT / "tools/music-index.mjs"), str(score),
                 "--out", str(self.home / "herdrmon/music/emerald.json"))
        for mode in ("Split", "Hidden", "Greeting", "Controls", "Legends"):
            demo_layout(self.home / f"layouts/Film-{mode}.json", mode)
        controller = self.home / "mods/film-controls"
        controller.mkdir()
        (controller / "main.js").write_text("""
import { View, div } from "gpui-kit";
import { nextCommand, setShared } from "herdr";
export default class FilmControls extends View {
  init(_p, cx) {
    cx.spawn(async () => { for (;;) {
      const c = await nextCommand();
      if (c === "emerald") setShared("herdrmon.shinyOdds", 8192);
      if (c === "panel-knobs") setShared("herdrmon.panelShortcuts", { files: true, changes: true });
      if (c.startsWith("section:")) setShared("film.section", c.slice(8) || null);
      if (c.startsWith("sanc-filter:")) setShared("herdrmon.sanctuaryFilter", c.slice(12));
      if (c.startsWith("fly-open:")) setShared("film.flyOpen", c.slice(9) || null);
    } });
  }
  render() { return div(); }
}
""")
        dump(self.home / "shared.json", {"frame.welcomed": "finished"})
        version = self.run(APP, "--version").split()[-1]
        dump(self.home / "update-notes.json", {"last_run": version, "presented": [version]})
        dump(self.home / "window.json", {"state": "windowed", "bounds": [12, 45, 1280, 720]})
        dump(self.home / "settings.json", {"zoom": 1, "sounds": {"enabled": False}})
        self.run("git", "init", "-q", "-b", "main")
        (self.project / "src/auth").mkdir(parents=True)
        (self.project / "src/auth/session.ts").write_text('export const cookieTTL = 0;\n')
        (self.project / "README.md").write_text("# Potion Shop\n")
        self.run("git", "add", ".")
        self.run("git", "-c", "user.name=May", "-c", "user.email=may@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-qm", "Open the potion shop")
        (self.project / "src/auth/session.ts").write_text('export const cookieTTL = 604800;\n')
        (self.project / "NOTES.md").write_text("Refresh keeps the session cookie.\n")
        self.run(HC, "server", "start")
        self.core = True
        status = json.loads(self.run(HC, "server", "status"))
        sockets = self.run("lsof", "-a", "-p", str(status["pid"]), "-U", "-Fn")
        if self.env["HC_SESSION"] not in sockets or str(self.base) not in sockets:
            raise RuntimeError("Cannot verify ownership of fixture sockets: " + sockets)
        if status["live"] or status["finished"]:
            raise RuntimeError("Expected a new empty core; will not attach")
        self.log = (self.base / "window.log").open("w")
        self.proc = subprocess.Popen([APP], env=self.env, cwd=self.project, stdout=self.log, stderr=self.log)
        for _ in range(120):
            if self.proc.poll() is not None:
                raise RuntimeError("Private app exited: " + (self.base / "window.log").read_text()[-2000:])
            if (self.home / "herdr-app.sock").is_socket() and self.run(APP, "status", check=False):
                break
            time.sleep(.15)
        else:
            raise RuntimeError("No private app socket")
        self.do("overlay.close")
        self.switch("Split")
        # A controlled noninteractive terminal prints its own output. No user's
        # shell config, path, command history or running agent appears on screen.
        self.go = self.base / "roll"
        session = self.base / "session.sh"
        session.write_text("""clear
printf '\\033[1;38;5;209m  CLAUDE CODE\\033[0m   ·   POTION SHOP\\n\\n'
printf '\\033[1m  › Fix login: preserve the session cookie on refresh.\\033[0m\\n\\n'
while [ ! -e "$1" ]; do sleep 0.1; done
printf '\\033[32m  ● Read\\033[0m  src/auth/session.ts\\n'; sleep 1.4
printf '    The refresh path drops the cookie lifetime.\\n\\n'; sleep 1.3
printf '\\033[32m  ● Edit\\033[0m  src/auth/session.ts\\n'; sleep 0.8
printf '\\033[31m    − const cookieTTL = 0;\\033[0m\\n'; sleep 0.7
printf '\\033[32m    + const cookieTTL = 604800;\\033[0m\\n\\n'; sleep 1.2
printf '\\033[33m  ● Test\\033[0m  auth/session.test.ts\\n'; sleep 1.1
printf '\\033[32m    ✓ Session refresh keeps the cookie.\\033[0m\\n\\n'; sleep 0.8
printf '\\033[1;38;5;209m  ✻ Ready for review.\\033[0m\\n'
exec sleep 3600
""")
        new = json.loads(self.do("space.new", {"name": "potion-shop", "folder": str(self.project),
                                               "tab": "fix login", "argv": ["/bin/sh", str(session), str(self.go)]}))
        self.term = new["terminal"]
        if self.term not in self.run(HC, "ls"):
            raise RuntimeError("App terminal was not created in private core")
        time.sleep(2)
        self.dismiss()
        print("Private app", self.proc.pid, "core", self.env["HC_SESSION"], flush=True)

    def dismiss(self):
        # status's entries are mod names, not overlay IDs. Closing by "herdrmon"
        # silently leaves its popups underneath the next scene. Pop the stack.
        for _ in range(12):
            st = json.loads(self.run(APP, "status"))
            if st.get("errors"):
                raise RuntimeError(f"Fixture errors: {st['errors']}")
            if not st.get("overlays") and not st.get("floats"):
                return
            self.do("overlay.close")
            time.sleep(.15)
        raise RuntimeError("Unexpected surface(s) still visible: " + self.run(APP, "status"))

    def finish(self):
        if self.proc is not None:
            if self.proc.poll() is None:
                self.run(APP, "do", "app.quit", check=False)
                try:
                    self.proc.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    self.proc.terminate()
                    self.proc.wait(timeout=5)
            self.log.close()
        if self.core:
            self.run(HC, "server", "stop", check=False)

    def draft(self, text):
        # Post unicode key events *only* to the private PID. No global
        # keyboard, pasteboard, frontmost-window selection, or Enter.
        if sys.platform != "darwin" or self.proc.poll() is not None:
            return
        cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
        cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        cg.CGEventCreateKeyboardEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]
        cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
        cg.CGEventKeyboardSetUnicodeString.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p]
        cg.CGEventPostToPid.argtypes = [ctypes.c_int, ctypes.c_void_p]
        cf.CFRelease.argtypes = [ctypes.c_void_p]
        for ch in text:
            for down in (True, False):
                ev = cg.CGEventCreateKeyboardEvent(None, 0, down)
                u = ctypes.c_uint16(ord(ch))
                cg.CGEventKeyboardSetUnicodeString(ev, 1, ctypes.byref(u))
                cg.CGEventPostToPid(self.proc.pid, ev)
                cf.CFRelease(ev)
            time.sleep(.06)

    def plan(self, name):
        self.dismiss()
        mode = {"hero": "Split", "customize": "Controls", "panels": "Split", "emulator": "Controls",
                "shiny": "Controls", "music": "Controls", "legends": "Legends", "town": "Split",
                "panels-menu": "Split", "emulator-menu": "Controls"}.get(name, "Hidden")
        self.switch(mode)
        time.sleep(.6)
        if name == "panels-menu":
            self.do("film-controls.panel-knobs")
        time.sleep(.3)
        command = lambda c: lambda: self.do("herdrmon." + c)
        close = lambda: self.do("overlay.close")
        self.do("film-controls.section:")
        self.do("film-controls.sanc-filter:all")
        self.do("film-controls.fly-open:")
        # A click on a Settings tab: switch the open popup's section in place.
        def section(name):
            return lambda: self.do("film-controls.section:" + name)
        def then(*steps):
            return lambda: [step() for step in steps]
        actions = {
            "hero": (13, [(1., self.go.touch)]),
            "dialogue": (13, [(4, lambda: self.switch("Greeting"))]),
            "reply": (12, [(1.2, command("reply")), (4, lambda: self.draft("Looks good. Run the tests.")), (10, close)]),
            "fly": (10, [(1.1, command("fly")), (9., close)]),
            # Town sign → Fly map; ▸ on Petalburg folds out the worktrees that share it.
            "fly-menu": (10, [(1.1, command("fly")), (4.4, lambda: self.do("film-controls.fly-open:petalburg")), (9.4, close)]),
            "sanctuary": (13, [(1., command("sanctuary")),
                               (7.4, lambda: self.do("film-controls.sanc-filter:blocked"))]),
            # Ruby, Sapphire, May, two window-frame steps, then "Agent sprites…".
            "customize": (15, [(1., command("options")), (2.4, command("trainer_color")),
                               (4., command("trainer_color")), (5.5, command("trainer")),
                               (6.6, command("frame")), (7.3, command("frame")),
                               (8., then(close, command("sprites")))]),
            "shiny": (12, [(1., command("options")), (2.2, section("tools")),
                           (5., lambda: self.do("film-controls.emerald"))]),
            "music": (15, [(1., command("options:sound")), (3., command("volume_down")),
                           (5., command("volume_down")), (8.1, close), (8.5, command("tracks")),
                           (10.4, command("play"))]),
            "legends": (10, [(1., command("sootopolis_demo"))]),
            "emulator": (10, [(1., command("emulator")), (9., close)]),
            # Every change in these takes answers a click on its visible control;
            # pointer.json draws that click on the same frame in the edit.
            # Settings → Work → Panes: Hidden; Mudkip's "!" → its question at the
            # bottom → REPLY (anchored on the choice, measured) → typed answer → Send.
            # Timed to the narration so the edit plays it at normal speed.
            "town": (29, [(3., command("options")), (4., section("work")),
                          (5., lambda: self.switch("Hidden")), (5.6, close),
                          (13.2, command("film_talk:demo1")),
                          (21.3, command("film_choose:reply@1130,572,120,18")),
                          (21.9, lambda: self.draft("Yes, run it.")), (24.6, close)]),
            "legends-menu": (15, [(1.2, command("options")), (2.4, section("tools")),
                                  (3.8, then(close, lambda: self.switch("Legends"), command("sootopolis_demo")))]),
            # ⌃⇧2 Changes and ⌃⇧1 Files as the Bag (the default style), then ⌃⇧↵ magnifies the panel
            # beside the terminals (setPanelFull's layout, which the demo bar won't run itself).
            # Paced for the narration so the edit plays it at normal speed.
            "panels-menu": (9, [(1.0, lambda: self.do("layout.select", {"stack": "utility-stack", "child": "utility-bag-changes"})),
                                (1.05, lambda: self.do("layout.show", {"id": "utility-panel"})),
                                (2.9, lambda: self.do("layout.select", {"stack": "utility-stack", "child": "utility-bag-files"})),
                                (4.8, then(lambda: self.do("layout.hide", {"id": "world"}),
                                            lambda: self.do("layout.resize", {"id": "utility-panel", "weight": 1}),
                                            lambda: self.do("layout.resize", {"id": "arena", "weight": 1})))]),
            "emulator-menu": (11, [(1.2, command("options")), (2.4, section("tools")),
                                   (3.8, then(close, command("emulator")))]),
            "panels": (11, [(1., lambda: self.do("layout.select", {"stack": "utility-stack", "child": "utility-changes"})),
                            (1.1, lambda: self.do("layout.show", {"id": "utility-panel"})),
                            (6., lambda: self.do("layout.select", {"stack": "utility-stack", "child": "utility-files"})),
                            (10., lambda: self.do("layout.hide", {"id": "utility-panel"}))]),
        }
        return actions[name]

    def native_take(self, name, duration, actions, tmp, snap):
        recorder = subprocess.Popen([str(RECORDER), str(self.proc.pid), str(duration), str(FPS),
                                     str(tmp), "dev.herdr.app"], stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, text=True)
        try:
            ready = recorder.stdout.readline().strip().split()
            if len(ready) != 3 or ready[0] != "READY":
                print("Window stream unavailable; using Herdr's own renderer.", recorder.stderr.read()[:300], flush=True)
                return None
            t0 = time.monotonic()
            proofs = OUT / "proof" / name
            proofs.mkdir(parents=True, exist_ok=True)
            for when, fn in sorted([*actions, *((t, lambda t=t: self.run(APP, "shot", str(proofs / f"{t:04.1f}.png")))
                                               for t in (.7, 2.8, 4.9, 6.8, 8.7, 11., 12.2) if t < duration)],
                                   key=lambda item: item[0]):
                time.sleep(max(0., t0 + when - time.monotonic()))
                fn()
            reply, err = recorder.communicate(timeout=duration + 10)
            if recorder.returncode or not reply.startswith("SAMPLES "):
                raise RuntimeError("Window recording failed: " + reply + err)
            n = int(reply.split()[1])
            return {"source": "ScreenCaptureKit desktopIndependentWindow: match private PID and bundle, no cursor or audio",
                    "width": int(ready[1]), "height": int(ready[2]), "duration": duration,
                    "fps": FPS, "source_frames": n, "observed_source_fps": round(n / duration, 2),
                    "mode": "native window stream; repeated last rendered surface on static UI"}
        finally:
            if recorder.poll() is None:
                recorder.kill()
                recorder.wait()

    def take(self, name):
        duration, actions = self.plan(name)
        self.action_times = sorted(round(t, 3) for t, _ in actions)
        snap = self.base / "frame.png"
        self.run(APP, "shot", str(snap))
        # These takes include a visible palette change and our original track,
        # respectively; don't accidentally reuse legacy, menu-only recordings.
        dst = OUT / (TAKE_FILES.get(name, name) + ".mp4")
        tmp = dst.with_suffix(".pending.mp4")
        tmp.unlink(missing_ok=True)
        if self.backend == "native" and RECORDER.is_file():
            native = self.native_take(name, duration, actions, tmp, snap)
            if native:
                self.publish(name, native, tmp, dst)
                return
        enc = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y",
                                "-f", "image2pipe", "-vcodec", "png", "-framerate", str(FPS), "-i", "-",
                                "-vf", "scale=1920:-2:flags=lanczos", "-an", "-c:v", "libx264",
                                "-preset", "ultrafast", "-crf", "14", "-pix_fmt", "yuv420p",
                                "-movflags", "+faststart", str(tmp)], stdin=subprocess.PIPE)
        timings, errors = [], []
        t0 = time.monotonic()
        def direct():
            try:
                for when, fn in actions:
                    time.sleep(max(0, t0 + when - time.monotonic()))
                    fn()
            except BaseException as e:
                errors.append(e)
        action_thread = threading.Thread(target=direct)
        action_thread.start()
        proofs = OUT / "proof" / name
        proofs.mkdir(parents=True, exist_ok=True)
        proof_after = iter((.7, 2.8, 4.9, 6.8, 8.7, 11., 12.2))
        next_proof = next(proof_after)
        frames = 0
        previous = snap.read_bytes()
        try:
            while frames < int(duration * FPS):
                self.run(APP, "shot", str(snap))
                elapsed = time.monotonic() - t0
                data = snap.read_bytes()
                timings.append(round(elapsed, 4))
                if elapsed >= next_proof:
                    dest = proofs / f"{next_proof:04.1f}.png"
                    dest.write_bytes(data)
                    next_proof = next(proof_after, float("inf"))
                stop = min(int(duration * FPS), round(elapsed * FPS))
                for _ in range(frames, stop):
                    enc.stdin.write(previous)
                previous = data
                frames = stop
            enc.stdin.close()
            if enc.wait() != 0:
                raise RuntimeError("ffmpeg failed")
        finally:
            action_thread.join()
            if enc.poll() is None:
                enc.kill()
                enc.wait()
        if errors:
            raise errors[0]
        with Image.open(snap) as im:
            size = im.size
        meta = {"source": "herdr-app shot, private app's own renderer", "width": 1920,
                "height": 2 * round(960 * size[1] / size[0]), "source_pixels": list(size),
                "duration": duration, "fps": FPS, "source_frames": len(timings),
                "observed_source_fps": round(len(timings) / timings[-1], 2),
                "sample_wall_seconds": timings,
                "mode": "wall-clock resampling; hold previous app frame between samples; no audio"}
        self.publish(name, meta, tmp, dst)

    def publish(self, name, meta, tmp, dst):
        status = json.loads(self.run(APP, "status"))
        meta.update(private_core=self.env["HC_SESSION"], layout=status.get("layout"),
                    action_times=getattr(self, "action_times", []),
                    herdr_version=self.run(APP, "--version"))
        dump(dst.with_suffix(".json"), meta)
        tmp.replace(dst)
        print(name, f"{meta['duration']}s, {meta['source_frames']} app frames, {meta['observed_source_fps']} fps", flush=True)


def main():
    global OUT
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--backend", choices=("renderer", "native"), default="renderer",
                   help="Default: clean Herdr renderer. macOS may add a window-sharing badge to native capture.")
    p.add_argument("--out", type=Path, default=OUT, help="directory for takes, metadata and frame proofs")
    p.add_argument("takes", nargs="*")
    args = p.parse_args()
    OUT = args.out.resolve()
    if bad := set(args.takes) - set(NAMES):
        p.error("unknown takes: " + ", ".join(sorted(bad)))
    OUT.mkdir(parents=True, exist_ok=True)
    swift = Path(__file__).with_name("capture_window.swift")
    if args.backend == "native" and sys.platform == "darwin" and shutil.which("swiftc") and (
        not RECORDER.exists() or RECORDER.stat().st_mtime < swift.stat().st_mtime
    ):
        subprocess.run(["swiftc", "-parse-as-library", "-O", str(swift), "-o", str(RECORDER)], check=True)
    with tempfile.TemporaryDirectory(prefix="hf-", dir="/tmp") as tmp:
        fixture = Fixture(Path(tmp), args.backend)
        try:
            fixture.start()
            if args.takes and "hero" not in args.takes:
                fixture.go.touch()
            for name in args.takes or NAMES:
                fixture.take(name)
        finally:
            fixture.finish()


if __name__ == "__main__":
    main()
