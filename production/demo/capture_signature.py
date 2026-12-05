#!/usr/bin/env python3
"""Re-record the two signature shots on macOS, with a private Herdr window and core.

Run with .cache/demo-env/bin/python production/demo/capture_signature.py
Requires herdr-app, hc, Claude Code, baked Emerald art and imageio-ffmpeg.
Nothing is sent to Claude. Only Herdr's per-window CLI is used to drive/capture UI.
"""
import argparse
import bisect
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import uuid

import imageio_ffmpeg
from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".cache/herdrmon-demo/footage"
FPS = 24


def record(work, name, seconds, when, trigger, shot):
    dest = work / name
    dest.mkdir()
    start = time.monotonic()
    results = []

    def action():
        try:
            results.append(trigger())
        except Exception as exc:
            results.append(exc)

    timer = threading.Timer(when, action)
    timer.start()
    times, paths = [], []
    try:
        while (now := time.monotonic() - start) < seconds:
            path = dest / f"{len(paths):05d}.png"
            shot(path)
            # The capture happens inside the synchronous CLI round trip. Use
            # its midpoint, not our requested FPS, as the real capture time.
            times.append((now + time.monotonic() - start) / 2)
            paths.append(path)
            delay = 1 / FPS - (time.monotonic() - start - now)
            if delay > 0:
                threading.Event().wait(delay)
    finally:
        timer.cancel()
        timer.join()
    if not results or isinstance(results[0], Exception):
        raise RuntimeError(f"{name} trigger failed: {results}")
    print(f"{name}: {len(times)} real captures / {seconds}s; action at {when}s: {results[0]}", flush=True)
    # Encode actual elapsed time: if the GPU/PNG readback missed a frame,
    # hold the most recent image. Never interpolate, animate or retime shots.
    frames = round(seconds * FPS)
    outfile = dest / f"{name}-live.mp4"
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error",
           "-f", "image2pipe", "-vcodec", "png", "-framerate", str(FPS), "-i", "-",
           "-an", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
           "-c:v", "libx264", "-crf", "15", "-preset", "veryfast",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(outfile)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i in range(frames):
            idx = max(0, bisect.bisect_right(times, i / FPS) - 1)
            encoder.stdin.write(paths[idx].read_bytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("H.264 encoding failed")
    (dest / "timestamps.json").write_text(json.dumps(times))
    return outfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep-fixture", action="store_true", help="keep stopped private fixture and raw captures in /tmp")
    parser.add_argument("--only", choices=["arrival", "evolution"], help="replace only one take")
    parser.add_argument("--stage-only", action="store_true", help="keep the fixture for take comparison without replacing published clips")
    args = parser.parse_args()
    app, hc, claude = (shutil.which(n) for n in ("herdr-app", "hc", "claude"))
    if not all((app, hc, claude)):
        parser.error("herdr-app, hc and claude must be on PATH")
    work = Path(tempfile.mkdtemp(prefix="hm-signature-", dir="/tmp"))
    home, apphome, folder = work / "home", work / "app", work / "field-notes"
    for d in (home, apphome, folder, work / "run", work / "tmp"):
        d.mkdir(mode=0o700)
    # Allowlist: no inherited HC_SOCKET, HC_SCOPE, terminal socket/id, actual
    # user config, agent secrets, API tokens, or host hook configuration.
    env = {"PATH": os.environ["PATH"], "HOME": str(home), "SHELL": "/bin/zsh", "LANG": "en_US.UTF-8",
           "TMPDIR": str(work / "tmp"), "XDG_RUNTIME_DIR": str(work / "run"),
           "XDG_CONFIG_HOME": str(work / "config"), "XDG_STATE_HOME": str(work / "state"),
           "XDG_DATA_HOME": str(work / "data"), "XDG_CACHE_HOME": str(work / "cache"),
           "ZDOTDIR": str(home), "CLAUDE_CONFIG_DIR": str(work / "claude"),
           "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_AUTOUPDATER": "1",
           "HERDR_APP_HOME": str(apphome), "HC_SESSION": "sig-" + uuid.uuid4().hex[:12]}
    print(f"Private fixture {work}, session {env['HC_SESSION']}", flush=True)

    def run(*cmd, check=True, timeout=12):
        result = subprocess.run(cmd, env=env, cwd=folder, capture_output=True, text=True, timeout=timeout)
        if check and result.returncode:
            raise RuntimeError(f"{cmd!r}: {result.stdout} {result.stderr}")
        return result.stdout.strip()

    def command(cmd, **params):
        return run(app, "do", cmd, json.dumps(params))

    def shot(path):
        run(app, "shot", str(path))

    def wait_ready():
        for _ in range(120):
            if window.poll() is not None:
                raise RuntimeError(f"window exited: {logpath.read_text()[-2000:]}")
            try:
                state = json.loads(run(app, "status", check=False))
                if isinstance(state, dict) and state.get("layout"):
                    return state
            except ValueError:
                pass
            threading.Event().wait(.15)
        raise RuntimeError(f"Private window did not answer: {logpath.read_text()[-2000:]}")

    logpath = work / "herdr.log"
    window = None
    core_started = False
    try:
        mod = apphome / "mods/herdrmon"
        shutil.copytree(ROOT / "mods/herdrmon", mod, ignore=shutil.ignore_patterns("music"))
        for group in ("layouts", "themes"):
            shutil.copytree(ROOT / group, apphome / group)
        # The real Tools row has no public CLI action. Arm precisely its existing
        # callback once the real Tools view has opened; change no rendering code.
        options = mod / "options.js"
        marker = "    this.section = OPTION_SECTIONS"
        src = options.read_text()
        if src.count(marker) != 1:
            raise RuntimeError("Options init changed; update the private capture trigger.")
        options.write_text(src.replace(marker, '    if (!this.demo && !checking() && pr.section === "tools") '
                                                'cx.timer.after(2400, () => this.startEvolutionDemo());\n' + marker))
        # Skip the host's first-run onboarding in this private home. On a
        # Retina display 960×540 logical points captures native 1920×1080.
        (apphome / "shared.json").write_text(json.dumps({"frame.welcomed": "skipped"}))
        version = run(app, "--version").split()[-1]
        (apphome / "update-notes.json").write_text(json.dumps({"last_run": version, "presented": [version]}))
        (apphome / "window.json").write_text(json.dumps({"state": "windowed", "bounds": [900, 260, 960, 540]}))
        run(hc, "server", "start")
        core_started = True
        with logpath.open("w") as log:
            window = subprocess.Popen([app], cwd=folder, env=env, stdout=log, stderr=log)
        wait_ready()
        run(app, "do", "overlay.close", check=False)
        initial = json.loads(run(app, "ls"))
        print("Initial private space list:", initial, flush=True)
        # A fresh core must not show any pre-existing projects. This guard
        # prevents operating on another core even if a future host breaks isolation.
        if initial.get("spaces") != []:
            raise RuntimeError("Expected an empty private core")
        made = json.loads(command("space.new", name="Field Notes", tab="field notes", folder=str(folder)))
        # A mod-only tab has no resident NPC: isolate the moment the first
        # agent arrives and avoid showing a shell's passive dialogue box.
        command("tab.new", name="field notes", space=made["space"], mod="files")
        command("tab.close", id=made["tab"], confirmed=True)
        command("layout.switch", name="herdrmon")
        command("layout.hide", id="middle")
        command("layout.show", id="world")
        command("layout.resize", id="world", weight=1)
        command("layout.resize", id="party", px=248)
        # Allow async asset decoding and any new-shell greeting to settle.
        threading.Event().wait(8)
        shot(work / "baseline.png")
        status = json.loads(run(app, "status"))
        print("Private Herdr status:", status, flush=True)
        if status["overlays"] or status["errors"]:
            raise RuntimeError("The private world is obscured or not rendered")

        def join():
            # Start the agent directly, not through tab.new's interactive shell
            # launcher, so an intermediary townsperson does not fly in first.
            return run(hc, "run", "--bg", "--json", "--no-parent", "--name", "fix-login", "--cwd", str(folder),
                       "--label", "herdr.space=" + made["space"], claude)

        clips = []
        if args.only != "evolution":
            arrival = record(work, "arrival", 8, 1.65, join, shot)
            print("After launch:", run(app, "ls"), flush=True)
            print("Core terminals:", run(hc, "ls", "--json"), flush=True)
            presence = json.loads((apphome / "shared.json").read_text()).get("herdrmon.fieldPresence", {})
            if not any(a.get("status") == "present" for a in presence.get("entries", {}).values()):
                raise RuntimeError("The live terminal was not present on the field")
            clips.append(arrival)
        if args.only != "arrival":
            if args.only == "evolution":
                join()
                threading.Event().wait(3)
            # Move to the adopted terminal before opening Tools (the initial
            # mod-only tab was for filming the empty town, not hosting playback).
            spaces = json.loads(run(app, "ls"))["spaces"]
            active = next(s for s in spaces if s["id"] == made["space"])
            adopted = next(tab for tab in active["tabs"] if tab["terminals"])
            command("tab.select", id=adopted["id"])
            threading.Event().wait(1.5)
            evolution = record(work, "evolution", 11.5, .85, lambda: command("herdrmon.options:tools"), shot)
            # A fully covered/inactive window can serve an old framebuffer
            # without an error, even though its Tools view accepted the action.
            # Require the partner to animate and the original town to return.
            paths = sorted(evolution.parent.glob("*.png"))
            times = json.loads((evolution.parent / "timestamps.json").read_text())

            def sample(p):
                with Image.open(p) as im:
                    return im.convert("RGB").resize((320, 180))

            start, end = sample(paths[0]), sample(paths[-1])
            middle = [sample(p) for t, p in zip(times, paths) if 4.65 < t < 9.0]
            partners = {im.crop((188, 80, 225, 125)).tobytes() for im in middle}
            mean_delta = sum(ImageStat.Stat(ImageChops.difference(start, end)).mean) / 3
            if len(partners) < 6 or mean_delta > 16:
                raise RuntimeError(f"Incomplete evolution take ({len(partners)} sprite samples, end Δ={mean_delta:.1f})")
            clips.append(evolution)
        if not args.stage_only:
            OUT.mkdir(parents=True, exist_ok=True)
            for clip in clips:
                # Publish complete encodes even when the editor is rendering.
                with tempfile.NamedTemporaryFile(dir=OUT, prefix=clip.stem + "-", suffix=".partial", delete=False) as pending:
                    tmp = Path(pending.name)
                try:
                    shutil.copy2(clip, tmp)
                    tmp.replace(OUT / clip.name)
                finally:
                    tmp.unlink(missing_ok=True)
    finally:
        # Both endpoints were selected from a fresh environment we created.
        if window is not None:
            if window.poll() is None:
                try:
                    run(app, "do", "app.quit", check=False, timeout=3)
                    window.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    window.terminate()
                    window.wait(timeout=5)
        if core_started:
            try:
                # stop parks kept terminals. End ours first, so a later
                # diagnostic cannot revive a private shell / agent in place.
                for term in json.loads(run(hc, "ls", "--json"))["terminals"]:
                    if term.get("state") == "live":
                        run(hc, "kill", term["address"], check=False)
            finally:
                run(hc, "server", "stop")
        if not (args.keep_fixture or args.stage_only):
            shutil.rmtree(work)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    main()
