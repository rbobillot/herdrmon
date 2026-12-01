#!/bin/sh
# Herdrmon's music player: plays byte ranges of one MP3, in turn, with afplay (macOS).
#   play.sh <file.mp3> <vol> <from> <to> [<from> <to> …]
# The mod runs it as a hidden herdr-core terminal (hc run --name herdrmon-music) and stops it with
# hc kill. Each range is a whole track (the first may start mid-track, to resume after a pause).
f=$1; vol=$2; shift 2
tmp="${TMPDIR:-/tmp}/herdrmon-track-$$.mp3"
# Stopped (hc kill hangs up, then escalates): end here, or the loop would start the next track.
trap 'rm -f "$tmp"' EXIT
trap 'exit 0' INT TERM HUP
while [ $# -ge 2 ]; do
  tail -c +"$(($1 + 1))" "$f" | head -c "$(($2 - $1))" > "$tmp"
  afplay -v "$vol" "$tmp"
  shift 2
done
