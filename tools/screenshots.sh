#!/bin/sh
# Retake the README screenshots and animated GIF in the running Herdr window, with the
# layout's demo cast instead of your real spaces and agents.
#
#   tools/screenshots.sh            write preview.png, docs/rayquaza.png, docs/rayquaza.gif, docs/sprites.png, docs/fly.png
#   tools/screenshots.sh <dir>      write them into <dir> instead (to compare before replacing)
#
# What it does, and puts back afterwards:
#   1. writes layouts/Herdrmon-Demo.json into the Herdr home: Herdrmon-Emerald with `demo: true` on
#      bar, party and world (a fixed cast in every state and demo worktree spaces), built from the
#      real layout so it follows its changes;
#   2. opens a throwaway space "herdrmon" on this repo, tab "fix login" (the demo's focused agent),
#      whose shell shows the git log: the terminal is the one part demo mode doesn't replace;
#   3. shoots preview.png (frame 1), docs/sprites.png (Agent Sprites picker), docs/fly.png
#      (Hoenn Town Map), docs/rayquaza.png (frame 5 with Rayquaza's flyover), and docs/rayquaza.gif
#      (animated flyover + sprites);
#   4. shrinks PNGs and optimizes the GIF (if ImageMagick `magick` is available);
#   5. closes that space, deletes the demo layout, and restores your layout, space and frame.
#
# Run the layout once first (tools/install.sh). Notes:
#   - Don't try a second window with HERDR_APP_HOME for this: spaces live in the shared herdr-core,
#     so it shows (and would close) your real spaces.
#   - `herdrmon.frame` reads then writes shared state: fired in a burst, steps get lost. Step it
#     and check the value, as frame_to does.
#   - The overworld animates: shots a second apart differ.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
HOME_DIR=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
OUT=${1:-}
HERO=${OUT:+$OUT/preview.png}; HERO=${HERO:-$REPO/preview.png}
RAY=${OUT:+$OUT/rayquaza.png}; RAY=${RAY:-$REPO/docs/rayquaza.png}
RAY_GIF=${OUT:+$OUT/rayquaza.gif}; RAY_GIF=${RAY_GIF:-$REPO/docs/rayquaza.gif}
SPRITES=${OUT:+$OUT/sprites.png}; SPRITES=${SPRITES:-$REPO/docs/sprites.png}
FLY=${OUT:+$OUT/fly.png}; FLY=${FLY:-$REPO/docs/fly.png}
DEMO="$HOME_DIR/layouts/Herdrmon-Demo.json"
FRAMES_DIR=$(mktemp -d /tmp/herdrmon-frames.XXXXXX)
[ -n "$OUT" ] && mkdir -p "$OUT"

nap() { perl -e "select(undef,undef,undef,$1)"; }
field() { herdr-app status | sed -n "s/.*\"$1\": \"\\([^\"]*\\)\".*/\\1/p"; }
frame() { sed -n 's/.*"herdrmon.frame": *\([0-9]*\).*/\1/p' "$HOME_DIR/shared.json"; }
shrink_png() {
  if command -v magick >/dev/null 2>&1; then
    magick "$1" -strip -colors 256 PNG8:"$1.tmp" && mv "$1.tmp" "$1"
  fi
}
# Step the frame type to $1 (1-20), one press at a time. Needs a Herdrmon layout shown.
frame_to() {
  i=0
  while [ "$(frame)" != "$1" ] && [ $i -lt 40 ]; do herdr-app do herdrmon.frame >/dev/null; nap 0.6; i=$((i + 1)); done
}

was_layout=$(field layout); was_space=$(field space); was_frame=$(frame); was_frame=${was_frame:-1}
demo_space=""
restore() {
  rm -rf "$FRAMES_DIR"
  herdr-app do overlay.close >/dev/null 2>&1 || true
  herdr-app do layout.switch '{"name":"Herdrmon-Demo"}' >/dev/null 2>&1 && nap 1 && frame_to "$was_frame" || true
  herdr-app do layout.switch "{\"name\":\"$was_layout\"}" >/dev/null 2>&1 || true
  [ -n "$demo_space" ] && herdr-app do space.close "{\"id\":\"$demo_space\",\"confirmed\":true}" >/dev/null 2>&1 || true
  herdr-app do space.select "{\"id\":\"$was_space\"}" >/dev/null 2>&1 || true
  rm -f "$DEMO"
}
trap restore EXIT

node -e '
const fs = require("fs"), [src, dst] = process.argv.slice(1), l = JSON.parse(fs.readFileSync(src));
(function walk(n) {
  for (const p of [n.content?.props, n.content?.pane?.header?.content?.props]) {
    if (p && ["bar", "party-head", "party", "pane", "world"].includes(p.role)) p.demo = true;
  }
  (n.children || []).forEach(walk);
})(l);
fs.writeFileSync(dst, JSON.stringify(l, null, 2));' "$REPO/layouts/Herdrmon-Emerald.json" "$DEMO"

made=$(herdr-app do space.new "{\"name\":\"herdrmon\",\"folder\":\"$REPO\",\"tab\":\"fix login\"}")
demo_space=$(echo "$made" | sed -n 's/.*"space": "\([^"]*\)".*/\1/p')
term=$(echo "$made" | sed -n 's/.*"terminal": "\([^"]*\)".*/\1/p')
herdr-app do layout.switch '{"name":"Herdrmon-Demo"}' >/dev/null
nap 1
hc send "$term" 'clear && printf "\033[1;38;5;209m ▐▛███▜▌\033[0m  \033[1mClaude Code\033[0m \033[2mv2.1.0\033[0m\n\033[1;38;5;209m▝▜█████▛▘\033[0m \033[2mOpus 4.5 · ~/Perso/herdrmon\033[0m\n\033[1;38;5;209m  ▘▘ ▝▝\033[0m\n\n\033[1;37m❯ fix login: keep session cookie on token refresh\033[0m\n\n\033[32m●\033[0m \033[1mRead\033[0m(\033[36msrc/auth/session.ts\033[0m)\n  \033[2m⎿  Read 84 lines\033[0m\n\n\033[32m●\033[0m \033[1mUpdate\033[0m(\033[36msrc/auth/login.ts\033[0m)\n  \033[2m⎿  Updated src/auth/login.ts with 2 additions and 1 removal\033[0m\n     \033[2m42\033[0m    export async function refreshSession(req: Request) {\n     \033[2m43\033[0m \033[48;5;52m\033[31m-   return issueCookie(req.userId, { maxAge: 0 });\033[0m\n     \033[2m43\033[0m \033[48;5;22m\033[32m+   const ttl = req.remember ? 604800 : 86400;\033[0m\n     \033[2m44\033[0m \033[48;5;22m\033[32m+   return issueCookie(req.userId, { maxAge: ttl, httpOnly: true });\033[0m\n     \033[2m45\033[0m    }\n\n\033[33m●\033[0m \033[1mBash\033[0m(npm test -- auth/login.test.ts)\n  \033[2m⎿  Running…\033[0m\n\n\033[38;5;209m✻\033[0m \033[1;38;5;209mTesting session refresh…\033[0m \033[2m(esc to interrupt)\033[0m\n"; sleep 120' >/dev/null
# Wait until the simulated Claude Code session is drawn.
i=0; while ! hc read "$term" 2>/dev/null | grep -q "Testing session refresh" && [ $i -lt 30 ]; do nap 0.3; i=$((i + 1)); done

frame_to 1; nap 3.5
herdr-app shot "$HERO"
shrink_png "$HERO"

herdr-app do herdrmon.sprites >/dev/null
nap 0.8
herdr-app shot "$SPRITES"
shrink_png "$SPRITES"
herdr-app do overlay.close >/dev/null
nap 0.3

herdr-app do herdrmon.fly >/dev/null
nap 0.8
herdr-app shot "$FLY"
shrink_png "$FLY"
herdr-app do overlay.close >/dev/null
nap 0.3

frame_to 5
herdr-app do herdrmon.rayquaza >/dev/null
if command -v magick >/dev/null 2>&1; then
  nap 0.6
  for idx in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do
    herdr-app shot "$FRAMES_DIR/f-$idx.png" >/dev/null
    [ "$idx" = "08" ] && cp "$FRAMES_DIR/f-$idx.png" "$RAY"
    nap 0.12
  done
  shrink_png "$RAY"
  magick -delay 18 -loop 0 "$FRAMES_DIR"/f-*.png -filter Point -resize 1280x720 -layers OptimizeFrame -layers OptimizeTransparency "$RAY_GIF"
else
  nap 2.5 # mid-flight, with the message up
  herdr-app shot "$RAY"
fi
