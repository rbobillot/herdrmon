# Art & Music Pipeline

No copyrighted Pokémon art or audio lives in the repository (`mods/herdrmon/art/` and `mods/herdrmon/music/` are gitignored). Local tools bake and index them on the user's machine.

## Art Baking (`tools/build-art.mjs`, `tools/editions/emerald.mjs`, `tools/lib/png.mjs`)

- Sparse-clones `pret/pokeemerald` (blob-less `--depth 1 --filter=blob:none --sparse`) into `.cache/pokeemerald` (or `--decomp <path>`).
- Includes `normal.pal` and `shiny.pal` (excludes `footprint.png`, `back.png`, extra Unown forms).
- Bakes at `K = 4` nearest-neighbor scale (rendered at `D = 2` logical px on screen):
  - **Town maps:** Composes primary/secondary tilesets, metatiles, and `map.bin` into PNGs + exports walkable tile coordinates (`WALK_BEHAVIORS`: normal ground, tall/short grass, sand, and wooden/log bridges, excluding water, warps/doors, and `ltype === 0` Layer-1 foreground overhangs such as roofs, tree tops, bushes, and behind-signs, keeping only the largest 4-connected walkable component, `walkVer: 2`) and `town` bounds.
  - **Overworld walkers:** Mirrors left-facing frames into 12-frame sheets (`down`, `up`, `left`, `right`) for townsfolk, gym leaders, big walkers (`rayquaza`, `kyogre`, `groudon`, `wingull`), plus `brendan` / `may` walking and running sheets in `red` (`ruby_sapphire_*.pal`), `green`, and `blue` outfits alongside per-type Running Shoes overlays (`*_shoes_<type>`).
  - **Pokémon (`386` species):** `icon` (2-column left+right facing sheet via `bakeIconSheet()`, `iconCols: 2`), `front`, `iconShiny`, and `frontShiny` (with `TYPES` / `monTypes()` baked into `mods/herdrmon/editions/pokedex.js` from `species_info.h`). Because `pokeemerald` shares 3 `icon_palette_0..2` palettes across all icons, `shinyIconPal(iconPal, normalPal, shinyPal, front)` weights RGB distance by opaque pixel frequency in `front.png` so dominant body colors (e.g., Charizard's charcoal body, Mudkip's purple body) remap accurately.
  - **Frames & Effects:** 20 window frames (`tl/tr/bl/br` + 256:1 edge strips) and 7 field effects (`exclamation`, `question`, `heart`, `tall_grass`, `sparkle`, `pokeball_glow`, `fly_bird`).
- Outputs `mods/herdrmon/art/<edition>/manifest.json` and `manifest.js`.

## Music Indexing & Playback (`tools/music-index.mjs`, `tools/lib/music.mjs`, `mods/herdrmon/music.js`, `mods/herdrmon/play.sh`, `mods/herdrmon/play.ps1`)

Soundtracks and indexes live in `<herdr-home>/herdrmon/music/` (right beside `herdrmon/sprites/`, surviving layout updates). `music.loadIndex(edition)` checks `${appHome()}/herdrmon/music/${edition}.json` first and falls back to `${appHome()}/mods/herdrmon/music/${edition}.json`.

Supports three soundtrack formats:

1. **`ranges` (single `.mp3`):** Uses built-in `editions/<key>.js` `soundtrack.tracks` or `--tracks <file>` / sibling `<name>.tracks`. Walks MPEG-1 Layer III `part2_3_length` side-info bits to snap track starts to preceding silence gaps (`±3s`), and cuts byte ranges at runtime.
2. **`segments` (single `.m4a`, `.wav`, `.aiff`, `.aif`, `.flac`, `.aac`, `.caf`):** Uses `--tracks` or sibling `<name>.tracks` (YouTube-chapter `MM:SS Title` / `H:MM:SS Title` parsed by `parseTracksFile()`, no `editions/*.js` edit required) with exact unsnapped timestamps; duration is probed via `afinfo` (macOS), `ffprobe`, or pure-JS `probeHeaderDuration()` (`.wav`/`.aiff`/`.flac`) + MP3 frame count.
3. **`files` (`--music <folder>`):** Matches per-track audio files via `matchTrackFiles()` (strict leading track number first → exact normalized name → unambiguous Jaccard >= 0.6 token match; lists unmatched files and missing tracks instead of guessing) and measures durations cross-platform.

- `music.js` drives playback via a hidden `herdr-core` terminal (`hc run --name herdrmon-music`) and calculates live track position from `shared("herdrmon.music")` and `Date.now()`. `music.sync(index)` reconciles `shared("herdrmon.music")` via `hc get herdrmon-music --json` (on load, track transitions, and periodically in `Bar`, plus on open in `Options`/`Tracks`) so `playing` resets to `false` if the player exits or is killed. `music.trackIndex(ix, num)` maps 1-based edition track numbers (`herdrmon.theme`) even for partial track folders.
- Cross-platform players: `play.sh` runs `afplay` / JXA `AVAudioPlayer` on macOS and `ffplay` / `mpv` / `cvlc` / `mpg123` on Linux (`play_file()` scopes `_pf_*` variables so `ranges` loops never overwrite `src_file`); `play.ps1` runs PowerShell WPF `PresentationCore` `MediaPlayer` on Windows.
- Missing-soundtrack hints appear in `Bar` (`♪ no soundtrack: see README`), `Options` (`No soundtrack: see README ›`), `Tracks` (setup instructions pointing to `${appHome()}/herdrmon/music/`), and `tools/install.mjs`.

## Install & Screenshots (`tools/install.mjs`, `tools/install.sh`, `tools/screenshots.sh`)

- `tools/install.mjs` (wrapped by `tools/install.sh`): cross-platform Node installer (`--rebuild`, `--decomp <path>`, `--music <file-or-dir>`, `--tracks <file>`, `--edition <key>`, `--emulator`). Auto-bakes art if `manifest.js` is missing or lacks `iconShiny`, `iconCols`, `walkVer`, `brendan_red`, or `fly_bird`; checks `<herdr-home>/herdrmon/music/` first (then `~/Music` and `~/Downloads`) for `*Emerald*Soundtrack*` or track folders and writes the index to `<herdr-home>/herdrmon/music/<edition>.json`; copies `mods/herdrmon/`, `layouts/`, and `themes/` into `$HERDR_APP_HOME` (`~/.config/herdr-app` or `%APPDATA%\herdr-app`), and with `--emulator` builds and installs `tools/emulator/` (`herdrmon-emu`) into `<herdr-home>/herdrmon/bin/`.
- `tools/screenshots.sh`: Injects `demo: true` into `bar`, `party-head`, `party`, `pane`, and `world` in a temporary `Herdrmon-Demo.json` layout, stages a simulated Claude Code session, shoots `preview.png`, `docs/overworld.png` (`Hidden` panes speech-bubble view), `docs/sprites.png`, `docs/fly.png`, `docs/sanctuary.png`, `docs/emulator.png`, `docs/rayquaza.png`, `docs/rayquaza.gif`, and `docs/demo.gif` (full multi-scene walkthrough), then restores the user's layout, space, and frame.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
