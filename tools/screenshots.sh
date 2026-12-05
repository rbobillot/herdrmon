#!/bin/sh
# shellcheck disable=SC1010 # "do" is a literal herdr-app subcommand.
# Retake the README screenshots, activity-scene demo, Rayquaza GIF, and complete demo GIF in the
# running Herdr window, using the layout's demo cast instead of your real spaces and agents.
#
#   tools/screenshots.sh            write preview.png, docs/panels.png, docs/overworld.png, docs/dialogue.png, docs/rayquaza.png,
#                                   docs/rayquaza.gif, docs/demo.gif, docs/field-presence.gif, docs/scenes.gif,
#                                   docs/sprites.png, docs/fly.png, docs/sanctuary.png,
#                                   docs/emulator.png
#   tools/screenshots.sh <dir>      write them into <dir> instead (to compare before replacing)
#   node tools/field-demo.mjs [dir] refresh just the field chapter and full GIF offline,
#                                   using the published walkthrough and local baked Emerald art
#
# What it does, and puts back afterwards:
#   1. writes temporary Herdrmon-Demo layouts into the Herdr home: herdrmon with `demo: true` on
#      bar, party-head, party, pane and world, plus deterministic Gym/Center/House/Arena/Legends
#      and Rayquaza variants, all built from the real layout so they follow its changes;
#   2. creates an isolated fixture Git repository, then opens a uniquely named throwaway space there,
#      tab "fix login" (the demo's focused agent),
#      whose shell shows a simulated Claude Code session;
#   3. shoots preview.png (frame 1), docs/panels.png (fixture Changes panel),
#      docs/overworld.png (Hidden panes / overworld emotes), docs/dialogue.png (bottom greeting),
#      docs/sprites.png (Agent Sprites picker), docs/fly.png (Hoenn Town Map with Sootopolis),
#      docs/sanctuary.png (Pokémon Sanctuary meadow), docs/emulator.png (GB/GBC/GBA emulator
#      launcher), docs/sootopolis.png (Playable Sootopolis demo), docs/rayquaza.png (frame 5 with
#      Rayquaza's flyover), docs/rayquaza.gif, docs/scenes.gif (activity scenes),
#      and docs/demo.gif (full walkthrough);
#   4. builds/optimizes the GIFs and shrinks PNGs when ImageMagick `magick` is available;
#   5. closes that space, deletes the demo layouts, and restores your layout and space.
#
# Run the layout once first (tools/install.sh). Notes:
#   - HERDR_APP_HOME alone doesn't isolate herdr-core spaces. For isolated GUI captures, launch
#     the app and these commands with the same separate HC_SESSION and no inherited HC sockets.
#     The offline field-demo command above doesn't require a running app at all.
#   - Frame numbers and scripted weather are fixture-only props/state, not shared preferences.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
HOME_DIR=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
OUT=${1:-}
DOCS=${OUT:-"$REPO/docs"}
mkdir -p "$DOCS"
DOCS=$(cd "$DOCS" && pwd)
# Stage on the destination filesystem. A missing meadow or greeting cannot
# replace the last usable stills, or put a bad frame into the published GIF.
STAGE=$(mktemp -d "$DOCS/.herdrmon-shots.XXXXXX")
HERO="$STAGE/preview.png"
OVERWORLD="$STAGE/overworld.png"
DIALOGUE="$STAGE/dialogue.png"
PANELS="$STAGE/panels.png"
RAY="$STAGE/rayquaza.png"
RAY_GIF="$STAGE/rayquaza.gif"
SCENES_GIF="$STAGE/scenes.gif"
SPRITES="$STAGE/sprites.png"
FLY="$STAGE/fly.png"
SANCTUARY="$STAGE/sanctuary.png"
EMULATOR="$STAGE/emulator.png"
SOOTOPOLIS="$STAGE/sootopolis.png"
DEMO="$HOME_DIR/layouts/Herdrmon-Demo.json"
SCENE_LAYOUT_PREFIX="$HOME_DIR/layouts/Herdrmon-Demo-Scene"
FRAMES_DIR=$(mktemp -d /tmp/herdrmon-frames.XXXXXX)
DEMO_DIR=$(mktemp -d /tmp/herdrmon-demo.XXXXXX)
FIXTURE_DIR=$(mktemp -d /tmp/herdrmon-fixture.XXXXXX)
LAYOUT_BACKUP_DIR=$(mktemp -d /tmp/herdrmon-layouts.XXXXXX)

nap() { perl -e "select(undef,undef,undef,$1)"; }
field() { herdr-app status | sed -n "s/.*\"$1\": \"\\([^\"]*\\)\".*/\\1/p"; }
checked_shot() (
  kind=$1; dest=$2
  # Rendering a shot itself can start image loading. Never publish this first frame.
  herdr-app shot "$FRAMES_DIR/warm-$kind.png" >/dev/null
  for attempt in 1 2 3 4 5 6 7 8; do
    nap 0.4
    shot="$FRAMES_DIR/$kind-$attempt.png"
    if herdr-app shot "$shot" >/dev/null &&
       herdr-app status | node "$REPO/tools/capture-ready.mjs" "$kind" "$shot" --status; then
      mv "$shot" "$dest"
      exit 0
    fi
  done
  echo "No usable $kind frame after 8 attempts. Check the installed mod and baked art. No captures published." >&2
  exit 1
)
shrink_png() {
  if command -v magick >/dev/null 2>&1; then
    magick "$1" -strip -colors 256 PNG8:"$1.tmp" && mv "$1.tmp" "$1"
  fi
}
was_layout=$(field layout); was_space=$(field space)
demo_space=""
restore() {
  status=$?
  trap - EXIT
  rm -rf "$FRAMES_DIR" "$DEMO_DIR" "$FIXTURE_DIR" "$STAGE"
  herdr-app do overlay.close >/dev/null 2>&1 || true
  herdr-app do layout.switch "{\"name\":\"$was_layout\"}" >/dev/null 2>&1 || true
  [ -n "$demo_space" ] && herdr-app do space.close "{\"id\":\"$demo_space\",\"confirmed\":true}" >/dev/null 2>&1 || true
  herdr-app do space.select "{\"id\":\"$was_space\"}" >/dev/null 2>&1 || true
  rm -f "$DEMO" "${SCENE_LAYOUT_PREFIX}-"*.json
  for backup in "$LAYOUT_BACKUP_DIR"/*.json; do
    [ -f "$backup" ] && cp "$backup" "$HOME_DIR/layouts/"
  done
  rm -rf "$LAYOUT_BACKUP_DIR"
  exit "$status"
}
trap restore EXIT

[ -f "$DEMO" ] && cp "$DEMO" "$LAYOUT_BACKUP_DIR/"
for layout_backup in "${SCENE_LAYOUT_PREFIX}-"*.json; do
  [ -f "$layout_backup" ] && cp "$layout_backup" "$LAYOUT_BACKUP_DIR/"
done

# shellcheck disable=SC2016 # JavaScript template literals are evaluated by Node.
node -e '
const fs = require("fs"), [src, dst, prefix] = process.argv.slice(1), l = JSON.parse(fs.readFileSync(src));
const walk = (n, frame) => {
  for (const p of [n.content?.props, n.content?.pane?.header?.content?.props]) {
    if (!p?.role) continue;
    if (["bar", "party-head", "party", "pane", "world"].includes(p.role)) p.demo = true;
    if (p.role === "bar" || p.role === "world") p.demoCapture = true;
    p.demoFrame = frame;
  }
  for (const child of n.children ?? []) walk(child, frame);
};
walk(l, 1);
fs.writeFileSync(dst, JSON.stringify(l, null, 2));
for (const scene of ["dialogue", "gym", "center", "house", "arena", "legends"]) {
  const sceneLayout = JSON.parse(JSON.stringify(l));
  (function setScene(n) {
    if (scene === "dialogue") {
      if (n.id === "middle") n.hidden = true;
      if (n.id === "world") n.size = { weight: 1 };
    }
    for (const p of [n.content?.props, n.content?.pane?.header?.content?.props]) {
      if (p?.role !== "world") continue;
      if (scene === "dialogue") p.demoGreet = true;
      else p.demoScene = scene;
    }
    (n.children || []).forEach(setScene);
  })(sceneLayout);
  const name = scene[0].toUpperCase() + scene.slice(1);
  fs.writeFileSync(`${prefix}-${name}.json`, JSON.stringify(sceneLayout, null, 2));
}
walk(l, 5);
fs.writeFileSync(`${prefix}-Rayquaza.json`, JSON.stringify(l, null, 2));
' "$REPO/layouts/herdrmon.json" "$DEMO" "$SCENE_LAYOUT_PREFIX"

mkdir -p "$FIXTURE_DIR/src/auth" "$FIXTURE_DIR/docs"
git -C "$FIXTURE_DIR" init -q
git -C "$FIXTURE_DIR" symbolic-ref HEAD refs/heads/main
git -C "$FIXTURE_DIR" config user.name "May"
git -C "$FIXTURE_DIR" config user.email "may@example.invalid"
git -C "$FIXTURE_DIR" config core.hooksPath /dev/null
git -C "$FIXTURE_DIR" config commit.gpgsign false
printf '%s\n' '# Potion Shop' > "$FIXTURE_DIR/README.md"
printf '%s\n' 'export const refreshSession = () => "old";' > "$FIXTURE_DIR/src/auth/session.ts"
git -C "$FIXTURE_DIR" add README.md src/auth/session.ts
git -C "$FIXTURE_DIR" commit -q -m "feat: open the potion shop"
printf '%s\n' 'Remember-me sessions last seven days.' > "$FIXTURE_DIR/docs/sessions.md"
git -C "$FIXTURE_DIR" add docs/sessions.md
git -C "$FIXTURE_DIR" commit -q -m "docs: explain session refresh"
printf '%s\n' 'export const refreshSession = () => "remembered";' > "$FIXTURE_DIR/src/auth/session.ts"
printf '%s\n' 'fixture-only notes' > "$FIXTURE_DIR/NOTES.md"

fixture_name=$(basename "$FIXTURE_DIR")
made=$(herdr-app do space.new "{\"name\":\"$fixture_name\",\"folder\":\"$FIXTURE_DIR\",\"tab\":\"fix login\"}")
demo_space=$(echo "$made" | sed -n 's/.*"space": "\([^"]*\)".*/\1/p')
term=$(echo "$made" | sed -n 's/.*"terminal": "\([^"]*\)".*/\1/p')
herdr-app do layout.switch '{"name":"Herdrmon-Demo"}' >/dev/null
nap 1
cat > "$DEMO_DIR/session.sh" <<'DEMO_SESSION'
#!/bin/sh
clear
printf '%b' '\033[1;38;5;209m ▐▛███▜▌\033[0m  \033[1mClaude Code\033[0m \033[2mv2.1.0\033[0m\n\033[1;38;5;209m▝▜█████▛▘\033[0m \033[2mOpus 4.5 · ~/code/potion-shop\033[0m\n\033[1;38;5;209m  ▘▘ ▝▝\033[0m\n\n\033[1;37m❯ fix login: keep session cookie on token refresh\033[0m\n\n\033[32m●\033[0m \033[1mRead\033[0m(\033[36msrc/auth/session.ts\033[0m)\n  \033[2m⎿  Read 84 lines\033[0m\n\n\033[32m●\033[0m \033[1mUpdate\033[0m(\033[36msrc/auth/login.ts\033[0m)\n  \033[2m⎿  Updated src/auth/login.ts with 2 additions and 1 removal\033[0m\n     \033[2m42\033[0m    export async function refreshSession(req: Request) {\n     \033[2m43\033[0m \033[48;5;52m\033[31m-   return issueCookie(req.userId, { maxAge: 0 });\033[0m\n     \033[2m43\033[0m \033[48;5;22m\033[32m+   const ttl = req.remember ? 604800 : 86400;\033[0m\n     \033[2m44\033[0m \033[48;5;22m\033[32m+   return issueCookie(req.userId, { maxAge: ttl, httpOnly: true });\033[0m\n     \033[2m45\033[0m    }\n\n\033[33m●\033[0m \033[1mBash\033[0m(npm test -- auth/login.test.ts)\n  \033[2m⎿  Running…\033[0m\n\n\033[38;5;209m✻\033[0m \033[1;38;5;209mTesting session refresh…\033[0m \033[2m(esc to interrupt)\033[0m\n'
sleep 120
DEMO_SESSION
hc send "$term" "sh '$DEMO_DIR/session.sh'" >/dev/null
# Wait until the simulated Claude Code session is drawn.
i=0
until hc read "$term" 2>/dev/null | grep -q "Testing session refresh"; do
  if [ "$i" -ge 30 ]; then echo "Fixture terminal was not drawn. No captures published." >&2; exit 1; fi
  nap 0.3; i=$((i + 1))
done

# 1. Split mode hero (Frame 1)
nap 3.5
herdr-app shot "$HERO" >/dev/null
cp "$HERO" "$DEMO_DIR/01-hero-a.png"
nap 0.25; herdr-app shot "$DEMO_DIR/01-hero-b.png" >/dev/null
nap 0.25; herdr-app shot "$DEMO_DIR/01-hero-c.png" >/dev/null
nap 0.25; herdr-app shot "$DEMO_DIR/01-hero-d.png" >/dev/null
shrink_png "$HERO"

# 2. Side panels. Files and Changes only ever see the isolated fixture.
herdr-app do layout.select '{"stack":"utility-stack","child":"utility-changes"}' >/dev/null
herdr-app do layout.show '{"id":"utility-panel"}' >/dev/null
nap 2.0
herdr-app shot "$PANELS" >/dev/null
cp "$PANELS" "$DEMO_DIR/02-changes.png"
shrink_png "$PANELS"
herdr-app do layout.select '{"stack":"utility-stack","child":"utility-files"}' >/dev/null
nap 1.5
herdr-app shot "$DEMO_DIR/02-files.png" >/dev/null
herdr-app do layout.hide '{"id":"utility-panel"}' >/dev/null
nap 0.3

# 3. Overworld-only mode (Hidden panes + small actor emotes)
herdr-app do layout.hide '{"id":"middle"}' >/dev/null
herdr-app do layout.resize '{"id":"world","weight":1}' >/dev/null
checked_shot overworld "$OVERWORLD"
cp "$OVERWORLD" "$DEMO_DIR/02-overworld-a.png"
nap 0.25; herdr-app shot "$DEMO_DIR/02-overworld-b.png" >/dev/null
nap 0.25; herdr-app shot "$DEMO_DIR/02-overworld-c.png" >/dev/null
nap 0.25; herdr-app shot "$DEMO_DIR/02-overworld-d.png" >/dev/null
shrink_png "$OVERWORLD"

# 4. Quick Reply popup in Overworld-only mode
herdr-app do herdrmon.reply >/dev/null
nap 0.6
herdr-app shot "$DEMO_DIR/03-reply.png" >/dev/null
herdr-app do overlay.close >/dev/null

# The separate layout opts into the static shell greeting; the ordinary town
# above should have only small emotes. Neither needs a click or live shell input.
herdr-app do layout.switch '{"name":"Herdrmon-Demo-Scene-Dialogue"}' >/dev/null
checked_shot dialogue "$DIALOGUE"
cp "$DIALOGUE" "$DEMO_DIR/03-dialogue.png"
shrink_png "$DIALOGUE"
herdr-app do layout.switch '{"name":"Herdrmon-Demo"}' >/dev/null
herdr-app do layout.resize '{"id":"world","px":340}' >/dev/null
herdr-app do layout.show '{"id":"middle"}' >/dev/null
nap 0.6

# 5. Herdrmon settings menu (Look, Work, Tools)
herdr-app do herdrmon.options:look >/dev/null
nap 0.6
herdr-app shot "$DEMO_DIR/04-options-look.png" >/dev/null
herdr-app do overlay.close >/dev/null
nap 0.2
herdr-app do herdrmon.options:work >/dev/null
nap 0.5
herdr-app shot "$DEMO_DIR/04-options-work.png" >/dev/null
herdr-app do overlay.close >/dev/null
nap 0.2
herdr-app do herdrmon.options:tools >/dev/null
nap 0.5
herdr-app shot "$DEMO_DIR/04-options-tools.png" >/dev/null
herdr-app do overlay.close >/dev/null
nap 0.25

# 6. Agent Sprites picker
herdr-app do herdrmon.sprites >/dev/null
nap 0.8
herdr-app shot "$SPRITES" >/dev/null
cp "$SPRITES" "$DEMO_DIR/05-sprites.png"
shrink_png "$SPRITES"
herdr-app do overlay.close >/dev/null
nap 0.3

# 7. Hoenn Town Map (Fly)
herdr-app do herdrmon.fly >/dev/null
nap 0.8
herdr-app shot "$FLY" >/dev/null
cp "$FLY" "$DEMO_DIR/06-fly.png"
shrink_png "$FLY"
herdr-app do overlay.close >/dev/null
nap 0.3

# 8. Pokémon Sanctuary meadow
herdr-app do herdrmon.sanctuary >/dev/null
checked_shot sanctuary "$SANCTUARY"
cp "$SANCTUARY" "$DEMO_DIR/07-sanctuary.png"
shrink_png "$SANCTUARY"
herdr-app do overlay.close >/dev/null
nap 0.3

# 9. Optional GB / GBC / GBA Emulator launcher
herdr-app do herdrmon.emulator >/dev/null
nap 0.8
herdr-app shot "$EMULATOR" >/dev/null
cp "$EMULATOR" "$DEMO_DIR/08-emulator.png"
shrink_png "$EMULATOR"
herdr-app do overlay.close >/dev/null
nap 0.3

# 9b. Sootopolis demo keyframes (Groudon & Kyogre clash -> Rayquaza clears the sky)
herdr-app do herdrmon.capture_sootopolis_duel >/dev/null
nap 0.6
herdr-app shot "$SOOTOPOLIS" >/dev/null
cp "$SOOTOPOLIS" "$DEMO_DIR/08b-sootopolis-duel-a.png"
shrink_png "$SOOTOPOLIS"
nap 0.5
herdr-app shot "$DEMO_DIR/08b-sootopolis-duel-b.png" >/dev/null
herdr-app do herdrmon.capture_sootopolis_ray >/dev/null
nap 0.6
herdr-app shot "$DEMO_DIR/08b-sootopolis-ray-a.png" >/dev/null
nap 0.5
herdr-app shot "$DEMO_DIR/08b-sootopolis-ray-b.png" >/dev/null
herdr-app do herdrmon.capture_sootopolis_stop >/dev/null
nap 0.3

# 10. Gym, Pokémon Center, Rest House, Battle Arena, and Legends activity scenes.
for scene in Gym Center House Arena Legends; do
  herdr-app do layout.switch "{\"name\":\"Herdrmon-Demo-Scene-$scene\"}" >/dev/null
  herdr-app do layout.hide '{"id":"middle"}' >/dev/null 2>&1 || true
  herdr-app do layout.hide '{"id":"utility-panel"}' >/dev/null 2>&1 || true
  herdr-app do layout.show '{"id":"world"}' >/dev/null 2>&1 || true
  herdr-app do layout.resize '{"id":"world","weight":1}' >/dev/null 2>&1 || true
  nap 1.8
  lower=$(printf '%s' "$scene" | tr '[:upper:]' '[:lower:]')
  herdr-app shot "$FRAMES_DIR/warm-scene-$lower.png" >/dev/null
  nap 0.8
  herdr-app shot "$DEMO_DIR/09-scene-$lower.png" >/dev/null
done

# 11. Frame 5 + Rayquaza flyover (GIF + still)
herdr-app do layout.switch '{"name":"Herdrmon-Demo-Scene-Rayquaza"}' >/dev/null
nap 0.8
if command -v magick >/dev/null 2>&1; then
  progress=10
  for idx in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do
    herdr-app do "herdrmon.capture_rayquaza:0.$progress" >/dev/null
    nap 0.12
    herdr-app shot "$FRAMES_DIR/f-$idx.png" >/dev/null
    [ "$idx" = "08" ] && cp "$FRAMES_DIR/f-$idx.png" "$RAY"
    progress=$((progress + 5))
  done
  shrink_png "$RAY"
  magick -delay 18 -loop 0 "$FRAMES_DIR"/f-*.png -filter Point -resize 1280x720 -layers OptimizeFrame -layers OptimizeTransparency "$RAY_GIF"

  magick -delay 150 -loop 0 \
    "$DEMO_DIR/09-scene-gym.png" "$DEMO_DIR/09-scene-center.png" "$DEMO_DIR/09-scene-house.png" "$DEMO_DIR/09-scene-arena.png" "$DEMO_DIR/09-scene-legends.png" \
    -filter Point -resize 1280x720 -layers OptimizeFrame -layers OptimizeTransparency "$SCENES_GIF"

  magick -loop 0 \
    -delay 28 "$DEMO_DIR"/01-hero-*.png \
    -delay 110 "$DEMO_DIR/02-files.png" "$DEMO_DIR/02-changes.png" \
    -delay 30 "$DEMO_DIR"/02-overworld-*.png \
    -delay 110 "$DEMO_DIR/03-dialogue.png" "$DEMO_DIR/03-reply.png" "$DEMO_DIR/04-options-look.png" "$DEMO_DIR/04-options-work.png" "$DEMO_DIR/04-options-tools.png" \
    -delay 130 "$DEMO_DIR/05-sprites.png" "$DEMO_DIR/06-fly.png" "$DEMO_DIR/07-sanctuary.png" "$DEMO_DIR/08-emulator.png" \
    -delay 45 "$DEMO_DIR/08b-sootopolis-duel-a.png" "$DEMO_DIR/08b-sootopolis-duel-b.png" "$DEMO_DIR/08b-sootopolis-ray-a.png" "$DEMO_DIR/08b-sootopolis-ray-b.png" \
    -delay 140 "$DEMO_DIR/09-scene-gym.png" "$DEMO_DIR/09-scene-center.png" "$DEMO_DIR/09-scene-house.png" "$DEMO_DIR/09-scene-arena.png" "$DEMO_DIR/09-scene-legends.png" \
    -delay 18 "$FRAMES_DIR/f-02.png" "$FRAMES_DIR/f-04.png" "$FRAMES_DIR/f-06.png" "$FRAMES_DIR/f-08.png" "$FRAMES_DIR/f-10.png" "$FRAMES_DIR/f-12.png" "$FRAMES_DIR/f-14.png" "$FRAMES_DIR/f-16.png" \
    -filter Point -resize 1280x720 -layers OptimizeFrame -layers OptimizeTransparency "$DEMO_DIR/walkthrough.gif"
  node "$REPO/tools/field-demo.mjs" "$STAGE" "$DEMO_DIR/walkthrough.gif"
else
  echo "warning: ImageMagick not found; PNGs were captured but GIFs were not regenerated" >&2
  herdr-app do herdrmon.capture_rayquaza:0.45 >/dev/null
  nap 0.3
  herdr-app shot "$RAY" >/dev/null
fi

for asset in "$STAGE"/*; do
  dest="$DOCS/${asset##*/}"
  if [ "$asset" = "$HERO" ] && [ -z "$OUT" ]; then dest="$REPO/preview.png"; fi
  mv "$asset" "$dest"
done
