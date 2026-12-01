# Art & Music Pipeline

No copyrighted Pokémon art or audio lives in the repository (`mods/herdrmon/art/` and `mods/herdrmon/music/` are gitignored). Local tools bake and index them on the user's machine.

## Art Baking (`tools/build-art.mjs`, `tools/editions/emerald.mjs`, `tools/lib/png.mjs`)

- Sparse-clones `pret/pokeemerald` (blob-less `--depth 1 --filter=blob:none --sparse`) into `.cache/pokeemerald` (or `--decomp <path>`).
- Includes `normal.pal` and `shiny.pal` (excludes `footprint.png`, `back.png`, extra Unown forms).
- Bakes at `K = 4` nearest-neighbor scale (rendered at `D = 2` logical px on screen):
  - **Town maps:** Composes primary/secondary tilesets, metatiles, and `map.bin` into PNGs + exports walkable tile coordinates and `town` bounds.
  - **Overworld walkers:** Mirrors left-facing frames into 12-frame sheets (`down`, `up`, `left`, `right`) plus big walkers (`rayquaza`, `kyogre`, `groudon`, `wingull`).
  - **Pokémon (`386` species):** `icon`, `front`, `iconShiny`, and `frontShiny`. Because `pokeemerald` shares 3 `icon_palette_0..2` palettes across all icons, `shinyIconPal(iconPal, normalPal, shinyPal, front)` weights RGB distance by opaque pixel frequency in `front.png` so dominant body colors (e.g., Charizard's charcoal body, Mudkip's purple body) remap accurately.
  - **Frames & Effects:** 20 window frames (`tl/tr/bl/br` + 256:1 edge strips) and 6 field effects (`exclamation`, `question`, `heart`, `tall_grass`, `sparkle`, `pokeball_glow`).
- Outputs `mods/herdrmon/art/<edition>/manifest.json` and `manifest.js`.

## Music Indexing & Playback (`tools/music-index.mjs`, `tools/lib/music.mjs`, `mods/herdrmon/music.js`, `mods/herdrmon/play.sh`)

Supports three soundtrack formats written to `mods/herdrmon/music/<edition>.json`:

1. **`ranges` (single `.mp3`):** Uses built-in `editions/<key>.js` `soundtrack.tracks` or `--tracks <file>` / sibling `<name>.tracks`. Walks MPEG-1 Layer III `part2_3_length` side-info bits to snap track starts to preceding silence gaps (`±3s`), and `play.sh` cuts byte ranges via `tail`/`head` into `$TMPDIR` for `afplay`.
2. **`segments` (single `.m4a`, `.wav`, `.aiff`, `.aif`, `.flac`, `.aac`, `.caf`):** Uses `--tracks` or sibling `<name>.tracks` (YouTube-chapter `MM:SS Title` / `H:MM:SS Title` parsed by `parseTracksFile()`, no `editions/*.js` edit required) with `afinfo` total duration and exact unsnapped timestamps; `play.sh` plays timed slices via JXA `AVAudioPlayer`.
3. **`files` (`--music <folder>`):** Matches per-track audio files via `matchTrackFiles()` (strict leading track number first → exact normalized name → unambiguous Jaccard ≥ 0.6 token match; lists unmatched files and missing tracks instead of guessing) and measures durations via `afinfo`. `play.sh` plays with `afplay` (`at < 0.5s`) or JXA `AVAudioPlayer` when resuming mid-track.

- `music.js` drives playback via a hidden `herdr-core` terminal (`hc run --name herdrmon-music`) and calculates live track position from `shared("herdrmon.music")` and `Date.now()`. `music.trackIndex(ix, num)` maps 1-based edition track numbers (`herdrmon.theme`) even for partial track folders.
- Missing-soundtrack hints appear in `Bar` (`♪ no soundtrack: see README`), `Options` (`No soundtrack: see README ›`), `Tracks` (setup instructions), and `tools/install.sh`.

## Install & Screenshots (`tools/install.sh`, `tools/screenshots.sh`)

- `tools/install.sh`: `--rebuild`, `--decomp <path>`, `--music <file-or-dir>`, `--tracks <file>`, `--edition <key>`. Automatically triggers `build-art.mjs` if `manifest.js` is missing or lacks `iconShiny`; auto-detects `*Emerald*Soundtrack*` in `~/Downloads` or `~/Music`; `rsync`s `mods/herdrmon/`, `layouts/`, and `themes/` into `$HERDR_APP_HOME` (`~/.config/herdr-app`).
- `tools/screenshots.sh`: Injects `demo: true` into `bar`, `party-head`, `party`, `pane`, and `world` in a temporary `Herdrmon-Demo.json` layout, stages a simulated Claude Code session, shoots `preview.png`, `docs/sprites.png`, `docs/fly.png`, `docs/rayquaza.png`, and `docs/rayquaza.gif`, then restores the user's layout, space, and frame.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
