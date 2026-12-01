#!/bin/sh
# Install (or update) Herdrmon into the Herdr app's home.
#
#   tools/install.sh                     bake the art if needed, then copy the layouts, themes and mod
#   tools/install.sh --rebuild           bake the art again first
#   tools/install.sh --decomp <path>     use a pokeemerald checkout you already have
#   tools/install.sh --music <file.mp3>  index this full-soundtrack MP3 for the music player
#                                        (else the first "*Emerald*Soundtrack*.mp3" in ~/Downloads or ~/Music)
#
# The art isn't in this repo: tools/build-art.mjs bakes it from the pret decompilation (fetched once
# into .cache/). Herdr loads images and hot-reloads mods only from real files inside its home, so
# this copies (rsync) rather than links. Edit the repo and run this again; don't edit the copy.
# HERDR_APP_HOME picks another Herdr home (default ~/.config/herdr-app).
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
DEST=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
REBUILD=0
DECOMP=""
MUSIC=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rebuild) REBUILD=1 ;;
    --decomp) DECOMP="$2"; shift ;;
    --music) MUSIC="$2"; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

command -v node >/dev/null || { echo "node is needed to bake the art (https://nodejs.org)" >&2; exit 1; }
[ -d "$DEST" ] || { echo "Herdr home not found: $DEST (start the Herdr app once first)" >&2; exit 1; }

if [ "$REBUILD" = 1 ] || [ ! -f "$REPO/mods/herdrmon/art/emerald/manifest.js" ] || ! grep -q "iconShiny" "$REPO/mods/herdrmon/art/emerald/manifest.js"; then
  if [ -n "$DECOMP" ]; then node "$REPO/tools/build-art.mjs" --decomp "$DECOMP"; else node "$REPO/tools/build-art.mjs"; fi
fi

# The soundtrack (optional): you bring the MP3, the index says where each track is in it.
if [ -z "$MUSIC" ] && [ ! -f "$REPO/mods/herdrmon/music/emerald.json" ]; then
  MUSIC=$(find "$HOME/Downloads" "$HOME/Music" -maxdepth 2 -iname '*emerald*soundtrack*.mp3' 2>/dev/null | head -n 1)
fi
if [ -n "$MUSIC" ]; then node "$REPO/tools/music-index.mjs" "$MUSIC"
elif [ ! -f "$REPO/mods/herdrmon/music/emerald.json" ]; then
  echo "No soundtrack found: the player stays empty. Bring a full Emerald soundtrack MP3 and run:"
  echo "  tools/install.sh --music <file.mp3>     (README, Music)"
fi

mkdir -p "$DEST/mods" "$DEST/layouts" "$DEST/themes"
rsync -a --delete --exclude '.DS_Store' "$REPO/mods/herdrmon/" "$DEST/mods/herdrmon/"
rsync -a "$REPO/layouts/" "$DEST/layouts/"
rsync -a "$REPO/themes/" "$DEST/themes/"
echo "Herdrmon installed in $DEST"
echo "Switch to it: herdr-app do layout.switch '{\"name\":\"Herdrmon-Emerald\"}'  (ctrl-shift-l cycles back)"
