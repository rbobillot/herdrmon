#!/bin/sh
# Install (or update) Herdrmon into the Herdr app's home (delegates to cross-platform tools/install.mjs).
#
#   tools/install.sh                        bake the art if needed, then sync layouts, themes and mod
#   tools/install.sh --rebuild              re-bake the art first
#   tools/install.sh --decomp <path>        use a pokeemerald checkout you already have
#   tools/install.sh --music <file-or-dir>  index a soundtrack file or folder of track files
#   tools/install.sh --tracks <file>        YouTube-chapter timestamps file for --music <file>
#   tools/install.sh --edition <key>        edition key for --music (default: emerald)
#   tools/install.sh --emulator             build and install the optional GB/GBC/GBA emulator
#   tools/install.sh --permissions          print access and subprocess disclosures only
#   tools/install.sh --progress-json        report progress as one JSON object per line (for agents)
set -eu
REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v node >/dev/null || { echo "node is needed to install Herdrmon (https://nodejs.org)" >&2; exit 1; }
exec node "$REPO/tools/install.mjs" "$@"
