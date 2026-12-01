#!/bin/sh
# Herdrmon's music player (macOS).
#   play.sh ranges   <file.mp3> <vol> <from> <to> [<from> <to> ...]
#   play.sh segments <file>     <vol> <start> <dur> [<start> <dur> ...]
#   play.sh files    <vol>      <at> <file> [<at> <file> ...]
# Backwards compatible with legacy: play.sh <file.mp3> <vol> <from> <to> [...]
tmp=""
trap '[ -n "$tmp" ] && rm -f "$tmp"' EXIT
trap 'exit 0' INT TERM HUP

play_segment() {
  osascript -l JavaScript - "$1" "$2" "$3" "$4" >/dev/null <<'JXA'
ObjC.import("AVFoundation");
ObjC.import("Foundation");
function run(argv) {
  const file = argv[0], vol = Number(argv[1]), start = Number(argv[2]), dur = Number(argv[3]);
  const url = $.NSURL.fileURLWithPath(file);
  const err = Ref();
  const p = $.AVAudioPlayer.alloc.initWithContentsOfURLError(url, err);
  if (!p) $.exit(1);
  p.volume = Math.max(0, Math.min(1, vol));
  if (start > 0) p.currentTime = start;
  p.prepareToPlay;
  p.play;
  const limit = dur > 0 ? Date.now() + dur * 1000 : Infinity;
  while (p.playing && Date.now() < limit) {
    $.NSThread.sleepForTimeInterval(0.1);
  }
  p.stop;
}
JXA
}

mode=$1
case "$mode" in
  ranges)
    f=$2; vol=$3; shift 3
    tmp="${TMPDIR:-/tmp}/herdrmon-track-$$.mp3"
    while [ $# -ge 2 ]; do
      tail -c +"$(($1 + 1))" "$f" | head -c "$(($2 - $1))" > "$tmp"
      afplay -v "$vol" "$tmp"
      shift 2
    done
    ;;
  segments)
    f=$2; vol=$3; shift 3
    while [ $# -ge 2 ]; do
      play_segment "$f" "$vol" "$1" "$2"
      shift 2
    done
    ;;
  files)
    vol=$2; shift 2
    while [ $# -ge 2 ]; do
      at=$1; f=$2; shift 2
      if awk "BEGIN { exit !($at < 0.5) }"; then
        afplay -v "$vol" "$f"
      else
        play_segment "$f" "$vol" "$at" "0"
      fi
    done
    ;;
  *)
    f=$1; vol=$2; shift 2
    tmp="${TMPDIR:-/tmp}/herdrmon-track-$$.mp3"
    while [ $# -ge 2 ]; do
      tail -c +"$(($1 + 1))" "$f" | head -c "$(($2 - $1))" > "$tmp"
      afplay -v "$vol" "$tmp"
      shift 2
    done
    ;;
esac
