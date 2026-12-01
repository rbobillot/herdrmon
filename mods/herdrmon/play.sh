#!/bin/sh
# Herdrmon's music player (macOS: afplay / AVAudioPlayer; Linux: ffplay / mpv / cvlc / mpg123).
#   play.sh ranges   <file.mp3> <vol> <from> <to> [<from> <to> ...]
#   play.sh segments <file>     <vol> <start> <dur> [<start> <dur> ...]
#   play.sh files    <vol>      <at> <file> [<at> <file> ...]
# Backwards compatible with legacy: play.sh <file.mp3> <vol> <from> <to> [...]
tmp=""
trap '[ -n "$tmp" ] && rm -f "$tmp"' EXIT
trap 'exit 0' INT TERM HUP

pct_vol() {
  awk -v v="$1" 'BEGIN { p = int(v * 100 + 0.5); if (p < 0) p = 0; if (p > 100) p = 100; print p }'
}

play_macos_segment() {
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

play_file() {
  _pf_file=$1; _pf_vol=$2; _pf_start=${3:-0}; _pf_dur=${4:-0}
  if command -v afplay >/dev/null 2>&1; then
    if awk "BEGIN { exit !($_pf_start < 0.5 && $_pf_dur <= 0) }"; then
      afplay -v "$_pf_vol" "$_pf_file"
    else
      play_macos_segment "$_pf_file" "$_pf_vol" "$_pf_start" "$_pf_dur"
    fi
    return
  fi
  _pf_pct=$(pct_vol "$_pf_vol")
  if command -v ffplay >/dev/null 2>&1; then
    set -- ffplay -nodisp -autoexit -loglevel quiet -volume "$_pf_pct"
    awk "BEGIN { exit !($_pf_start > 0) }" && set -- "$@" -ss "$_pf_start"
    awk "BEGIN { exit !($_pf_dur > 0) }" && set -- "$@" -t "$_pf_dur"
    "$@" "$_pf_file"
  elif command -v mpv >/dev/null 2>&1; then
    set -- mpv --no-video --really-quiet "--volume=$_pf_pct"
    awk "BEGIN { exit !($_pf_start > 0) }" && set -- "$@" "--start=$_pf_start"
    awk "BEGIN { exit !($_pf_dur > 0) }" && set -- "$@" "--length=$_pf_dur"
    "$@" "$_pf_file"
  elif command -v cvlc >/dev/null 2>&1; then
    set -- cvlc --play-and-exit --quiet "--gain=$_pf_vol"
    awk "BEGIN { exit !($_pf_start > 0) }" && set -- "$@" "--start-time=$_pf_start"
    awk "BEGIN { exit !($_pf_dur > 0) }" && set -- "$@" "--run-time=$_pf_dur"
    "$@" "$_pf_file"
  elif command -v mpg123 >/dev/null 2>&1 && awk "BEGIN { exit !($_pf_dur <= 0 && $_pf_start < 0.5) }"; then
    mpg123 -q "$_pf_file"
  else
    echo "No supported audio player found (macOS: afplay; Linux: install ffplay, mpv, or vlc)" >&2
    exit 1
  fi
}

mode=$1
case "$mode" in
  ranges)
    src_file=$2; src_vol=$3; shift 3
    tmp="${TMPDIR:-/tmp}/herdrmon-track-$$.mp3"
    while [ $# -ge 2 ]; do
      len=$(($2 - $1))
      if [ "$len" -gt 0 ]; then
        tail -c +"$(($1 + 1))" "$src_file" | head -c "$len" > "$tmp"
        play_file "$tmp" "$src_vol" 0 0
      fi
      shift 2
    done
    ;;
  segments)
    src_file=$2; src_vol=$3; shift 3
    while [ $# -ge 2 ]; do
      play_file "$src_file" "$src_vol" "$1" "$2"
      shift 2
    done
    ;;
  files)
    src_vol=$2; shift 2
    while [ $# -ge 2 ]; do
      play_file "$2" "$src_vol" "$1" 0
      shift 2
    done
    ;;
  *)
    src_file=$1; src_vol=$2; shift 2
    tmp="${TMPDIR:-/tmp}/herdrmon-track-$$.mp3"
    while [ $# -ge 2 ]; do
      len=$(($2 - $1))
      if [ "$len" -gt 0 ]; then
        tail -c +"$(($1 + 1))" "$src_file" | head -c "$len" > "$tmp"
        play_file "$tmp" "$src_vol" 0 0
      fi
      shift 2
    done
    ;;
esac
