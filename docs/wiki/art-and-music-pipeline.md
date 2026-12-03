# Art & Music Pipeline

No reusable Pokémon runtime art pack or audio index is tracked (`mods/herdrmon/art/` and `mods/herdrmon/music/` are gitignored). Local tools bake and index them on the user's machine; promotional screenshots/GIFs do depict locally generated game-derived art as disclosed in `NOTICE.md`.

## Art Baking (`tools/build-art.mjs`, `tools/editions/emerald.mjs`, `tools/lib/png.mjs`)

- Creates an empty managed repository in `.cache/pokeemerald`, adds and verifies the declared `pret/pokeemerald` remote, fetches exactly `3dfc6a03000c10c66923850a0e8b38539349a284` with `--depth 1 --filter=blob:none --no-tags`, verifies `FETCH_HEAD`, writes sparse rules before detached checkout, verifies `HEAD`, and records URL/revision provenance in the generated manifest. It never clones or checks out unpinned upstream `HEAD`, does not execute upstream files, and does not change sparse settings in an explicit `--decomp <path>` checkout. Existing managed caches repeat the remote/fetch/commit verification; trusted local overrides only report and record their actual revision.
- Includes `normal.pal` and `shiny.pal` (excludes `footprint.png`, `back.png`, extra Unown forms).
- Bakes at `K = 4` nearest-neighbor scale (rendered at `D = 2` logical px on screen):
  - **Town and scene maps:** Composes primary/secondary tilesets, metatiles, and block data into PNGs + exports walkable tile coordinates (`WALK_BEHAVIORS`: normal ground, tall/short grass, sand, and wooden/log bridges, excluding water, warps/doors, and `ltype === 0` Layer-1 foreground overhangs such as roofs, tree tops, bushes, and behind-signs, keeping only the largest 4-connected walkable component, `walkVer: 2`), in-bounds scripted `ground` terrain (including collision-blocking landmarks such as Groudon's rock), separate behavior-classified `water` terrain (including blocked event tiles), and `town` bounds. Besides 12 towns, `sceneVer: 5` adds Route 117, Rustboro Gym, Pokémon Center 1F, a real House with Bed, Birch's Lab, Mart, Battle Arena room, and Sootopolis Legends under `manifest.locations`, with edition-local choreography entrances, anchors/zones, and validated ground/water/air terrain anchors. Ordinary placement remains on the largest connected land component. Small activity maps use compact canvases so transparent border padding cannot hide their useful pixels in GPUI; Route 117 retains its padded outdoor field.
  - **Overworld walkers:** Mirrors left-facing frames into 12-frame sheets (`down`, `up`, `left`, `right`) for townsfolk, gym leaders, big walkers (`rayquaza`, `kyogre`, `groudon`, `wingull`), plus `brendan` / `may` walking and running sheets in `red` (`ruby_sapphire_*.pal`), `green`, and `blue` outfits alongside per-type Running Shoes overlays (`*_shoes_<type>`).
  - **Pokémon (`386` species):** `icon` (2-column left+right facing sheet via `bakeIconSheet()`, `iconCols: 2`), `front`, `iconShiny`, and `frontShiny` (with `TYPES` / `monTypes()` baked into `mods/herdrmon/editions/pokedex.js` from `species_info.h`). Because `pokeemerald` shares 3 `icon_palette_0..2` palettes across all icons, `shinyIconPal(iconPal, normalPal, shinyPal, front)` weights RGB distance by opaque pixel frequency in `front.png` so dominant body colors (e.g., Charizard's charcoal body, Mudkip's purple body) remap accurately.
  - **Frames & Effects:** 20 window frames (`tl/tr/bl/br` + 256:1 edge strips) and 7 field effects (`exclamation`, `question`, `heart`, `tall_grass`, `sparkle`, `pokeball_glow`, `fly_bird`).
- `sparseMapPaths()` derives every required layout directory from upstream
  `data/layouts/layouts.json` `blockdata_filepath` / `border_filepath` metadata after the pinned
  checkout, while the base sparse set includes both primary `general` and `building` tilesets.
  `bakeMap()` rejects an empty largest walk component; `compileSceneGeometry()` rejects non-walk
  actor/effect anchors, duplicate required anchors, and undersized zones after coordinate
  compilation.
  `assertRequiredMapWalks()` revalidates every declared town/location and every compiled scene
  land anchor, zone member, effect base, and terrain anchor before output.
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

- `tools/install.mjs` (wrapped by `tools/install.sh`): cross-platform, re-runnable same-name installer/updater (`--rebuild`, `--decomp <path>`, `--music <file-or-dir>`, `--tracks <file>`, `--edition <key>`, `--emulator`, `--permissions`). Auto-bakes art if `manifest.js` is missing or lacks `sceneVer: 5`, any declared location (including House), compiled scene/terrain geometry, entrance anchors, or ground/water metadata, forwarding the selected edition to `build-art.mjs`; soundtrack discovery is limited to explicit `--music` or `<herdr-home>/herdrmon/music/` (never implicit `~/Music` / `~/Downloads`). Before any package mutation, it preflights all package targets and rejects destination symlinks (including roots and nested sync/merge targets). It synchronizes only `mods/herdrmon/`, canonical `layouts/herdrmon.json` / `.svg`, and `themes/Herdrmon-Emerald.json` into `$HERDR_APP_HOME`; compatibility `layouts/Herdrmon-Emerald.json` / `.svg` are copied only when already installed, preventing duplicate layouts on fresh installs. Unrelated targets and `<herdr-home>/herdrmon/{music,sprites,saves,bin}` are preserved. `--permissions` also discloses repository-local `.cache/`, generated art, optional `tools/emulator/target/`, user music-index, and installed-binary writes. The optional emulator uses `cargo build --locked --release`. The updater remains headless-compatible and prints the canonical `herdrmon` switch command plus an old-key-scope migration notice when applicable; the gallery installing agent separately performs first-install conflict refusal, mod check, key merge, and switch as documented in `RECIPE.md`.
- `tools/gallery-audit.mjs` verifies required gallery paths (including the layout SVG), layout/theme JSON, preview metadata, exact `RECIPE.md` heading order and first-install conflict target list, all 18 canonical roles, CRLF-safe canonical MIT licensing, bundled font licenses, and the absence of tracked generated art/music/cache/emulator output. `tools/install.test.mjs` protects same-name update, neighboring-target preservation, destination symlink refusal/containment, destination resolution, argument policy, and private soundtrack discovery.
- `tools/screenshots.sh`: Builds an isolated temporary two-commit Git fixture, opens the throwaway
  demo space there (never in the source or another real repository), and injects `demo: true` into
  `bar`, `party-head`, `party`, `pane`, and `world`. It also creates five temporary
  world-layout variants with a static `demoScene` prop; it never writes labels to any terminal. It
  shoots `preview.png`, `docs/panels.png`, `docs/overworld.png`, `docs/sprites.png`,
  `docs/fly.png`, `docs/sanctuary.png`, `docs/emulator.png`, `docs/sootopolis.png`,
  `docs/rayquaza.png`, `docs/rayquaza.gif`, `docs/scenes.gif`, and `docs/demo.gif` (GIF
  generation requires ImageMagick; `demo.gif` includes Look/Work/Tools Settings tabs and the
  playable Sootopolis demo sequence), then restores the user's layout, selected space, per-layout
  visibility, frame, and any pre-existing same-name demo layouts.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
