# Art & Music Pipeline

No reusable Pokémon runtime art pack or audio index is tracked (`mods/herdrmon/art/` and `mods/herdrmon/music/` are gitignored). Local tools bake and index them on the user's machine; promotional screenshots/GIFs do depict locally generated game-derived art as disclosed in `NOTICE.md`.

## Art Baking (`tools/build-art.mjs`, `tools/editions/emerald.mjs`, `tools/lib/png.mjs`)

- Creates an empty managed repository in `.cache/pokeemerald`, adds and verifies the declared `pret/pokeemerald` remote, fetches exactly `3dfc6a03000c10c66923850a0e8b38539349a284` with `--depth 1 --filter=blob:none --no-tags`, verifies `FETCH_HEAD`, writes sparse rules before detached checkout, verifies `HEAD`, and records URL/revision provenance in the generated manifest. It never clones or checks out unpinned upstream `HEAD`, does not execute upstream files, and does not change sparse settings in an explicit `--decomp <path>` checkout. Existing managed caches repeat the remote/fetch/commit verification; trusted local overrides only report and record their actual revision.
- Includes `normal.pal` and `shiny.pal` (excludes `footprint.png`, `back.png`, extra Unown forms).
- Bakes at `K = 4` nearest-neighbor scale (rendered at `D = 2` logical px on screen):
  - **Town and scene maps:** Composes primary/secondary tilesets, metatiles, and block data into PNGs, exporting `town` bounds and the largest cardinally connected `walk` component. `walk` excludes water, warps, doors and foreground overhangs. Scripted `ground` and `water` retain landmarks such as Groudon's rock and collision-blocking event tiles. An interior split by warps keeps the component holding its `walkFrom` tile instead (each Gym's leader room), and `crop` keeps one room of a stacked layout (Petalburg Gym). `sceneVer: 5` covers 12 towns and 18 locations including Route 117, eight Gyms, four Arena rooms and Sootopolis Legends, with compiled entrances, anchors/zones, and effect bases. Small interiors use compact canvases; Route 117 retains its padded outdoor field.
  - **Surf maps (`surfVer: 1`):** `map.surf` is `[x,y,shore]` from in-bounds tiles with `collision === 0` and behavior `16`, `17`, `18`, `20`, or `21` (not shallow water or waterfalls). It is disjoint from `walk` and keeps only cardinal components of at least six tiles with a cardinal land approach; `shore` flags that adjacency. This graph is distinct from scripted `water`. `readWaterWild()` reads `gWildMonHeaders` in `src/data/wild_encounters.json` for towns and locations (including `MAP_ROUTE117` and `MAP_SOOTOPOLIS_CITY`), preserving five `{species,min,max,rate}` slots at `60/30/5/4/1`. Every imported species must be Water-type with baked art.
  - **Overworld walkers (`walkVer: 3`):** `walkerSheet()` mirrors left-facing frames into 12-column trainer sheets (`down`, `up`, `left`, `right`) and supports edition-defined `faces` for short sheets. Groudon and Kyogre have four original frames and six columns: front `[0,1]`, left `[2,3]`, right `[4,5]` (mirrored from left). Pure `walker-frames.js` shares crop rules between `kit.js`, World weather (front), and the 1× Options trainer preview. Brendan/May walk and run sprites retain red (`ruby_sapphire_*.pal`), green, and blue outfits and per-type Running Shoes overlays (`*_shoes_<type>`).
  - **Pokémon (`386` species):** `icon` (2-column left+right facing sheet via `bakeIconSheet()`, `iconCols: 2`), `front`, `iconShiny`, and `frontShiny` (with `TYPES` / `monTypes()` baked into `mods/herdrmon/editions/pokedex.js` from `species_info.h`). Because `pokeemerald` shares 3 `icon_palette_0..2` palettes across all icons, `shinyIconPal(iconPal, normalPal, shinyPal, front)` weights RGB distance by opaque pixel frequency in `front.png` so dominant body colors (e.g., Charizard's charcoal body, Mudkip's purple body) remap accurately.
  - **Poké Balls and silhouettes:** `bakeBall()` keys out palette index 0 from each of Emerald's 11 non-Safari `graphics/balls/` sheets. It transposes the three vertical 16×16 frames (closed, half-open, open) into a horizontal 48×16 strip before scaling so `kit.js` `cell()` can crop it. `bakeMon()` whitens the first icon frame to `#f8f8f8`, preserves alpha, and mirrors it to a one-row `64×32` `iconWhite` sheet before scaling.
    `renderBallFx()` reuses these sheets at the last drawn spot on exit or explicit backgrounding;
    no extra bake is needed for renewed appearances. Draw selection and reduced-motion behavior
    are covered in [Poké Ball send-out & recall](overworld-and-weather.md#poké-ball-send-out--recall).
  - **Surf sprites:** `swimmer_m`/`swimmer_f` use their object-event palettes and the standard 9-to-12 frame walker layout. Brendan/May `*_surf_{red,green,blue}` use `playerPalette()` and eight baked columns (six originals and two right-facing mirrors for riding/mounting). `surf_blob` keeps its original navy palette and uses three original directions plus the right mirror; `ripple` and `water_surfacing` each have five 16×16 frames.
  - **Bag & items:** `bakeBag()` recolours `graphics/bag/bag_male.png` (six 64×64 frames: closed, Items, Key Items, Poké Balls, TMs & HMs, Berries) with `bag.pal`; `bakeItem()` recolours each 24×24 `graphics/items/icons/*.png` with its `icon_palettes/*.pal` (Potion, Poké Ball, Escape Rope, Full Heal, TM Case, and a TM per type). The manifest gains `itemVer: 1`, `items`, and `bag`.
  - **PC Boxes (`pcVer: 1`):** `bakeWallpaper()` draws each of Emerald's sixteen standard wallpapers from `graphics/pokemon_storage/wallpapers/<name>/`: a 20 × 18 tilemap over `frame.png`'s first tiles then `bg.png`'s (counts from `graphics_file_rules.mk`'s `-num_tiles`, kept in `tools/editions/emerald.mjs`), palette 1 from `frame.png` and 2 from `bg.png`. `hand_cursor.png` (four 32 × 32 frames) is keyed out. The manifest gains `pcVer: 1` and `pc.wallpapers` / `pc.hand`.
  - **Frames & Effects:** 20 window frames (`tl/tr/bl/br` + 256:1 edge strips) and 11 effects. `bakeBallOpen()` verifies `graphics/balls/open.png` is a single 16×16 flash with transparent and painted pixels after keying out the backdrop.
- `sparseMapPaths()` derives every required layout directory from upstream
  `data/layouts/layouts.json` `blockdata_filepath` / `border_filepath` metadata after the pinned
  checkout, while the base sparse set includes both primary `general` and `building` tilesets.
  `bakeMap()` rejects an empty largest walk component; `compileSceneGeometry()` rejects non-walk
  actor/effect anchors, duplicate required anchors, and undersized zones after coordinate
  compilation.
  `assertRequiredMapWalks()` revalidates every declared town/location and every compiled scene
  land anchor, zone member, effect base, and terrain anchor before output.
- The bake stages all required PNG, JSON, palette and map inputs before promoting `mods/herdrmon/art/<edition>/` with `manifest.json` and `manifest.js`. An incomplete explicit `--decomp` leaves any previous bake intact.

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

- `tools/install.mjs` (wrapped by `tools/install.sh`): cross-platform, re-runnable same-name installer/updater (`--rebuild`, `--decomp <path>`, `--music <file-or-dir>`, `--tracks <file>`, `--edition <key>`, `--emulator`, `--permissions`, `--progress-json`). Progress goes through `tools/lib/progress.mjs`: numbered phases `check` → `art` → `music` → `copy` (→ `emulator`), printed as `[i/n] Label: step done/of` lines, or with `--progress-json` as one `{"event":"phase"|"step"|"info"|"done"}` object per stdout line. Child tools (`build-art.mjs`, `music-index.mjs`) inherit the mode and phase through `HERDRMON_PROGRESS` / `HERDRMON_PROGRESS_PHASE`; `build-art.mjs` reports each town and location, and Pokémon every 50. A non-zero exit emits `{"event":"done","ok":false}`. The installer never downloads audio; the agent-run, opt-in soundtrack step (`yt-dlp --newline`, then `--music`) lives in `RECIPE.md`. The recipe runs long steps (install, download) as named herdr-core terminals followed with `hc wait --timeout 15 --json` (`timeout` → post `hc read`'s last line; `exit` → `exit_code`, then `hc rm`), so progress works with any agent. **Windows/WSL:** `resolveInstallDest({ wsl, windowsAppData })` prefers Herdr's Windows home (`%APPDATA%\herdr-app` via `cmd.exe` + `wslpath`) when `isWsl()`, and `windowsMusicIndex()` rewrites the index's audio paths with `wslpath -w`. `player-runner.js` (`playerRunner(platform, wsl, home)`) starts `play.ps1` as `powershell.exe` under WSL. `play.ps1` prefers `ffplay` / `mpv` on PATH, else MediaPlayer, whose ended/failed flags go through `-MessageData` and whose wait is capped by the media duration; `ranges` slices with `[Array]::Resize`. `tools/silent-mp3.mjs` writes a silent MP3 fixture; the `windows-install` CI job runs the full install, indexes the fixture, and plays it with MediaPlayer and `ffplay`. Auto-bakes art if `manifest.js` is missing or lacks `sceneVer: 5`, any declared location (including House), compiled scene/terrain geometry, entrance anchors, or ground/water metadata, forwarding the selected edition to `build-art.mjs`; soundtrack discovery is limited to explicit `--music` or `<herdr-home>/herdrmon/music/` (never implicit `~/Music` / `~/Downloads`). Before any package mutation, it preflights all package targets and rejects destination symlinks (including roots and nested sync/merge targets). It synchronizes only `mods/herdrmon/`, canonical `layouts/herdrmon.json` / `.svg`, and `themes/Herdrmon-Emerald.json` into `$HERDR_APP_HOME`; compatibility `layouts/Herdrmon-Emerald.json` / `.svg` are copied only when already installed, preventing duplicate layouts on fresh installs. Unrelated targets and `<herdr-home>/herdrmon/{music,sprites,saves,bin}` are preserved. `--permissions` also discloses repository-local `.cache/`, generated art, optional `tools/emulator/target/`, user music-index, and installed-binary writes. The optional emulator uses `cargo build --locked --release`. The updater remains headless-compatible and prints the canonical `herdrmon` switch command plus an old-key-scope migration notice when applicable; the gallery installing agent separately performs first-install conflict refusal, mod check, key merge, and switch as documented in `RECIPE.md`.
- `tools/gallery-audit.mjs` verifies required gallery paths (including the layout SVG), layout/theme JSON, preview metadata, exact `RECIPE.md` heading order and first-install conflict target list, all 19 canonical roles, CRLF-safe canonical MIT licensing, bundled font licenses, and the absence of tracked generated art/music/cache/emulator output. `tools/install.test.mjs` protects same-name update, neighboring-target preservation, destination symlink refusal/containment, destination resolution, argument policy, and private soundtrack discovery.
- The installer rebakes Emerald art when the manifest lacks `itemVer: 1` or any `items/*.png` / `bag/bag.png`, or `pcVer: 1` or any `pc/*.png`.
- The installer also rebakes Emerald art when `artManifestCurrent()` cannot find `ballVer: 1`, `ballFrame`, `iconWhite`, `ball_open`, or any declared ball sheet, or if a ball sheet or flash PNG is missing on disk.
- Emerald art must have `walkVer: 3` and six-column facing metadata and PNGs for **both** Groudon
  and Kyogre; older bakes are stale. Tests check the sheet and mirrored PNG crops.
- For editions with `surfVariants`, `artManifestCurrent()` requires `surfVer: 1`, shore arrays and
  the declared encounter pools, as well as Swimmer, rider, blob and water effect metadata and PNGs.
- `tools/screenshots.sh`: Builds an isolated temporary two-commit Git fixture, opens the throwaway
  demo space there (never in the source or another real repository), and injects `demo: true` into
  `bar`, `party-head`, `party`, `pane`, and `world`. It creates five temporary world-layout
  variants with a static `demoScene` prop, a Hidden-pane `demoGreet` layout, and a frame-five Rayquaza variant. With `demoCapture`,
  Bar opens fixture overlays and World stages fixed Sootopolis and Rayquaza keyframes on command,
  with no shared writes, RNG draws, or timers. Frame numbers are fixture props. It never writes
  labels to any terminal and
  shoots `preview.png`, `docs/panels.png`, `docs/overworld.png`, `docs/dialogue.png`, `docs/sprites.png`,
  `docs/fly.png`, `docs/sanctuary.png`, `docs/emulator.png`, `docs/sootopolis.png`,
  `docs/rayquaza.png`, `docs/rayquaza.gif`, `docs/scenes.gif`, and `docs/demo.gif` (GIF
  generation requires ImageMagick; `demo.gif` includes Look/Work/Tools Settings tabs and the
  shell greeting, quick reply and Sootopolis keyframes), then restores the user's layout, selected space, and any pre-existing
  same-name demo layouts. The active frame preference is left unchanged.
- For the emote-only town, bottom greeting and Sanctuary, the script discards a warm-up shot
  and retries up to eight times. `tools/capture-ready.mjs` samples rendered pixels: a loaded town
  must not be hidden behind old speaker cards or a welcome window, and only the greeting fixture
  should have a broad bottom text box. The Sanctuary check samples the **middle of the modal**:
  bright town art behind it, a floating card and a few sprites do not prove Route 117 was drawn.
  The driver checks modal state too. A failed check exits before publishing staged PNGs or GIFs;
  pass an output directory for visual review. See [Contributing](../../CONTRIBUTING.md#screenshots--demo-mode).
- `node tools/field-demo.mjs [output-dir] [source-walkthrough.gif]` builds the
  [field-presence chapter](../../docs/field-presence.gif) offline with baked Emerald art and
  ImageMagick 7. A fixed sequence drives `trackBallActors()` and `ballFxFrame()` through spawn,
  focus, done/idle, park, return and exit. On reruns the tool replaces its marked opener in
  `docs/demo.gif` and keeps the remaining tour frames and timings. `tools/screenshots.sh` passes
  its freshly captured walkthrough into the same generator.
- The [editable English film](../../production/demo/README.md) cuts live window and emulator recordings to locally measured narration. The script, source trims, captions, and music break can be revised independently of the gallery assets. `production/demo/walkthrough.py` can rebuild the README walkthrough from the same approved takes plus freshly captured activity scenes and Rayquaza. It checks the town, dialogue and meadow **after decoding the video**, then adds the field opener.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
