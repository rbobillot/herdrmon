"""Reproduce the optional gameplay insert, without opening Herdr or using its saves.

    .cache/demo-env/bin/python -B production/demo/emulator_capture.py

Luma Post runs in the unmodified Rust frontend on an isolated POSIX PTY. Its 'r'
hotkey records the *native emulated framebuffer*, not the terminal preview. Only
the cartridge's static art is generated. Nothing here draws replacement frames.
"""
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import threading
import time

from imageio_ffmpeg import get_ffmpeg_exe
import numpy as np
from PIL import Image

from emulator_cart import build_cart

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache/herdrmon-demo"
EMU = ROOT / "tools/emulator/target/release/herdrmon-emu"
# Real input sampled by the cartridge at VBlank; times relative to capture start.
FLIGHT = [
    (0.00, {"right"}), (.54, set()), (1.25, {"up","x"}), (1.68, {"x"}),
    (2.34, {"right","down","x"}), (2.85, {"right"}), (3.22, set()),
    (3.67, {"down","left"}), (4.27, {"left"}), (5.04, {"up","x"}),
    (5.90, {"x"}), (6.59, {"right"}), (7.14, {"right","down"}),
    (7.66, set()), (8.53, {"left","up","x"}), (9.17, {"left","x"}),
    (9.75, set()), (10.13, {"right","down"}), (10.91, {"right"}),
    (11.54, {"up","x"}), (12.07, {"x"}), (12.60, set()),
]


def wait_for(predicate, seconds, description):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Timed out: {description}")
        time.sleep(.015)


def record(rom, work):
    ctrl, status, saves = [work / name for name in ("ctrl", "status.json","saves")]
    log = work/"emulator-stderr.txt"
    pid, fd = pty.fork()
    if pid == 0:
        try:
            fcntl.ioctl(1, termios.TIOCSWINSZ, struct.pack("HHHH",26,80,0,0))
            efd = os.open(log, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600)
            os.dup2(efd, 2)
            os.close(efd)
            os.environ["TERM"] = "xterm-256color"
            os.execv(EMU, [str(EMU),"--graphics","half","--mute","--ctrl",str(ctrl),
                           "--status",str(status),"--save-dir",str(saves),str(rom)])
        finally:
            os._exit(1)

    def drain():
        try:
            while os.read(fd,65536):
                pass
        except OSError as exc:
            if exc.errno not in (errno.EIO,errno.EBADF):
                raise
    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    reaped = False

    def command(*commands):
        wait_for(lambda: not ctrl.exists(), 3, "emulator acknowledgement")
        temp = work/"ctrl.next"
        temp.write_text("\n".join(commands)+"\n")
        temp.replace(ctrl)

    try:
        wait_for(status.exists, 10, "GBA frontend startup")
        if json.loads(status.read_text()).get("system") != "GBA":
            raise RuntimeError(f"Not a GBA session: {status.read_text()}")
        time.sleep(.22)
        command("key_down:r","key_down:right")
        start = time.monotonic()
        held = FLIGHT[0][1]
        for at, desired in FLIGHT[1:]:
            time.sleep(max(0,start+at-time.monotonic()))
            command(*(f"key_up:{key}" for key in sorted(held-desired)),
                    *(f"key_down:{key}" for key in sorted(desired-held)))
            held = desired
        time.sleep(max(0,start+13.0-time.monotonic()))
        command("key_down:r")
        wait_for(lambda: list(saves.glob("*/clips/*.png")), 6, "native recorder output")
        command("quit")
        wait_for(lambda: not status.exists(), 5, "emulator shutdown")
        _, code = os.waitpid(pid,0)
        reaped = True
        if os.waitstatus_to_exitcode(code) or log.stat().st_size:
            raise RuntimeError(f"Emulator exit {code}; stderr: {log.read_text()}")
    finally:
        if not reaped:
            try:
                os.kill(pid, signal.SIGTERM)
                os.waitpid(pid,0)
            except ProcessLookupError:
                pass
        os.close(fd)
        reader.join(timeout=1)
    return next(saves.glob("*/clips/*.png"))


def verify_source(png):
    # Identify the craft by its unique outline ink (GBA BGR555 -> 8-bit RGB).
    rgb = np.array([((n>>3)<<3) | (n>>5) for n in (0x21,0x2e,0x45)])
    coords, hashes = [], []
    with Image.open(png) as apng:
        assert apng.size == (720,480)
        for i in range(apng.n_frames):
            apng.seek(i)
            assert abs(apng.info["duration"]-1000/30) < .1
            pixels = np.asarray(apng.convert("RGB"))[::3,::3]
            ys, xs = np.where(np.all(pixels==rgb,axis=2))
            if len(xs) < 10:
                raise RuntimeError(f"Plane not visible in native frame {i}")
            coords.append((int(xs.min()),int(ys.min())))
            hashes.append(hashlib.sha256(pixels.tobytes()).digest())
    frame_count = len(coords)
    changed = sum(a != b for a,b in zip(hashes,hashes[1:]))
    x_span,y_span = np.ptp(coords,axis=0).tolist()
    if not (300 <= frame_count <= 480 and changed >= .95*(frame_count-1)
            and x_span >= 40 and y_span >= 40):
        raise RuntimeError(f"Capture failed motion/duration check: {frame_count=} {changed=} {x_span=} {y_span=}")
    return {"frames":frame_count,"seconds":frame_count/30,"distinct_native_frames":len(set(hashes)),
            "changed_adjacent_frames":changed,"craft_x_span_px":x_span,"craft_y_span_px":y_span}


def main():
    if not EMU.is_file():
        subprocess.run(["cargo","build","--locked","--release","--manifest-path",
                        ROOT/"tools/emulator/Cargo.toml"],check=True)
    raw = CACHE/"emulator"
    out = CACHE/"footage"/"gameplay.mp4"
    raw.mkdir(parents=True,exist_ok=True)
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=raw) as tmp:
        work = Path(tmp)
        rom = build_cart(work)
        clip = record(rom,work)
        report = verify_source(clip)
        mp4 = work/"gameplay.mp4"
        ff = get_ffmpeg_exe()
        subprocess.run([ff,"-nostdin","-v","error","-xerror","-i",clip,"-an","-r","30",
                        "-c:v","libx264","-preset","medium","-crf","15","-pix_fmt","yuv420p",
                        "-movflags","+faststart",mp4], check=True)
        decoded = subprocess.check_output([ff,"-nostdin","-v","error","-xerror","-i",mp4,
                                          "-f","framemd5","-"])
        md5s = [row.rsplit(b",",1)[1] for row in decoded.splitlines() if row and row[:1]!=b"#"]
        if len(md5s)!=report["frames"] or len(set(md5s)) < len(md5s)*.95:
            raise RuntimeError("Encoded frame count or motion failed verification")
        report.update(width=720,height=480,fps=30,mp4_bytes=mp4.stat().st_size,
                      rom_sha256=hashlib.sha256(rom.read_bytes()).hexdigest(),
                      emulator_exit=0,emulator_stderr_bytes=0)
        shutil.copyfile(rom,raw/rom.name)
        shutil.copyfile(clip,raw/"framebuffer.png")
        (raw/"verification.json").write_text(json.dumps(report,indent=2)+"\n")
        mp4.replace(out)
        print(out, json.dumps(report,indent=2),sep="\n")


if __name__ == "__main__":
    main()
