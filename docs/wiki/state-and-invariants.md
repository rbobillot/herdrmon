# State & Invariants

## Persistent State

### `shared.json` Keys

| Key | Type / Shape | Owner / Purpose |
|---|---|---|
| `herdrmon.levels` | `{ [address]: number }` | Written exclusively by `World.observe()` (`START_LEVEL = 5`, +1 per `working → done \| idle`). |
| `herdrmon.partners` | `{ [programKey]: { kind: "mon", species, evolve? } \| { kind: "custom", file, name } }` | Custom per-agent sprites set in `Sprites`. |
| `herdrmon.towns` | `{ [spaceId]: townKey }` | Stable town assignments managed by `towns()` / `assignTowns()`. |
| `herdrmon.shut` | `string[]` | Collapsed worktree group keys (`w:<id>` or `g:<repo>`). |
| `herdrmon.pinned` | `string[]` | Pinned space/repo keys shown first regardless of sort mode. |
| `herdrmon.sort` | `"manual" \| "recent" \| "name" \| "status"` | `SPACES` / `Fly` sort order (`Options`). |
| `herdrmon.recent` | `{ [spaceId]: timestampMs }` | Last-focused timestamps recorded by `Party`. |
| `herdrmon.net` | `boolean` (default `true`) | Enables `gh pr view` and periodic `git fetch`. |
| `herdrmon.frame` | `1..20` | Active Emerald text window frame. |
| `herdrmon.animations` | `boolean` (default `true`) | Global animations preference. |
| `herdrmon.sfx` | `boolean` (default `false`) | Optional mod-driven `playSound("done" \| "blocked")` on agent transitions in `World.observe()`. |
| `herdrmon.trainerGender` | `"brendan" \| "may"` (default `"brendan"`) | Overworld player trainer choice in `Options`. |
| `herdrmon.trainerColor` | `"green" \| "red" \| "blue"` (default `"green"`) | Overworld trainer outfit color choice in `Options`. |
| `herdrmon.worldPx` | `number` (default `340`) | Saved `"world"` block height restored when exiting overworld-only mode (`kit.js`). |
| `herdrmon.shellRuns` | `{ [address]: { cmd, sentAt, baseline, tagged } }` | Active/recent townsperson shell commands launched from `Reply…` (`reply.js`), tracked in `World.pollShells()`. |
| `herdrmon.sanctuaryBack` | `string` (space ID) | Last active space remembered before switching to the pinned `"Pokemons"` Sanctuary space (`sanctuary.js`). |
| `herdrmon.sanctuaryBusy` | `number` (epoch ms) | Short debounce/creation lock preventing duplicate `"Pokemons"` spaces across roles (`sanctuary.js`). |
| `herdrmon.fontRegion` | `string` (default `"Silkscreen"`) | Font family for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontRegionSize` | `number` (default `15`, range `8..28`) | Font size for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontPixel` | `string` (default `"Pixelify Sans"`) | Pixel display font for `txt()` and `HP` badges. |
| `herdrmon.fontPixelSize` | `number` (default `16`, range `10..24`) | Base pixel display font size scaled across `txt()`. |
| `herdrmon.fontUi` | `string` (default `"Geist"`) | UI font for spaces, tabs, menus, track lists, and settings. |
| `herdrmon.fontUiSize` | `number` (default `12`, range `9..20`) | Base UI font size scaled across sidebar, bar, and menus. |
| `herdrmon.shinyOdds` | `number` (default `128`) | Optional override for `isShiny()` odds (`<= 0` disables shinies, `1` makes all shiny). |
| `herdrmon.music` | `{ playing, n, at, since, vol, muted }` | Clock-based playback state shared across all roles. |
| `herdrmon.emu` | `{ terminal, rom, name, system, overlayId, mode, muted, speed, paused }` \| `null` | Active `herdrmon-emu` session (`emu.js`), synced with `.status.json` and `hc get herdrmon-emu --json`. |
| `herdrmon.emuRecent` | `Array<{ path, name, system, at }>` | Up to 10 recently launched ROM paths shown in the Emulator dialog. |
| `herdrmon.emuPrefs` | `{ palette, colorCorrect, swapAB, muted, keys }` | User preferences for `herdrmon-emu` (GB palette, GBA color correction, A/B swap, start muted, custom key map). |
| `herdrmon.emuPausedMusic` | `boolean` \| `null` | Tracks whether Herdrmon auto-paused the soundtrack for unmuted emulator gameplay so stopping restores it. |
| `herdrmon.emuRestore` | `{ paneMode, anim }` \| `null` | Snapshot of `paneMode()` and `herdrmon.animations` before window-mode emulation hides panes and pauses overworld animations; restored on stop or `dockToTab()`. |

### Other Local Storage

- `localStorage["herdrmon.git.v1"]`: Cached `git rev-parse` / `git status` metadata (capped at 200 entries).
- `localStorage["herdrmon.sections"]`: `{ team, folk, spaces }` collapsed state in `Party`.
- `<herdr-home>/herdrmon/sprites/`: User-uploaded custom sprite images.
- `<herdr-home>/herdrmon/music/`: User soundtrack audio files and `<edition>.json` index (preserved across layout updates).
- `<herdr-home>/herdrmon/bin/`: Optional compiled `herdrmon-emu` binary installed by `tools/install.sh --emulator`.
- `<herdr-home>/herdrmon/saves/`: Per-ROM `.sav` battery saves, `.ss0`–`.ss9` save states (+ `.thumb`), `images/`, `clips/`, `.ctrl`, and `.status.json` written by `herdrmon-emu` (never beside ROMs or inside the repo).

## Runtime Invariants & Gotchas

- **QuickJS step budget in `herdr-app check`:** `herdr-app check mods/herdrmon` renders every role synchronously in a tight QuickJS step budget. Never add unbounded loops or unmemoized sorting over all 386 Pokémon during `checking()` — e.g., `Sprites.filteredMons()` is memoized and `checking()` caps rendered sprite cards to `8`.
- **`checking()` guards:** Never spawn background `cx.timer`, `cx.spawn`, `gitStore.subscribe`, `music.loadIndex`, or `nextCommand()` loops when `checking()` is true.
- **`demo: true` parity:** Roles with `demo: true` (`bar`, `party-head`, `party`, `pane`, `world`, `fly`, `sanctuary`, `emulator`, `emu-bar`) must never leak real user spaces, git paths, or terminals, and must not mutate `herdrmon.levels` or `herdrmon.recent`.
- **Read-modify-write on `shared.json`:** `setShared` overwrites the key; avoid firing rapid bursts of `herdrmon.frame` or `herdrmon.levels` updates faster than one frame.
- **Herdr gallery compatibility:** Keep `layouts/Herdrmon-Emerald.json`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, and `preview.png` paths intact.

## Verification & Release Workflow

1. Syntax check & unit tests: `node --test tools/spaces.test.mjs` (plus `cargo test --manifest-path tools/emulator/Cargo.toml` when editing `tools/emulator/`)
2. Wiki lint: `node tools/wiki-lint.mjs`
3. Install & runtime check: `sh tools/install.sh && herdr-app check mods/herdrmon` (add `--emulator` to build/install `herdrmon-emu`)
4. Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`); merging to `main` triggers `.github/workflows/release-please.yml` to open/update a release PR.
5. Contributor setup, edition guide, and screenshot workflow live in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Spaces, Git & PRs](spaces-git-and-prs.md)
- [Overworld & Weather](overworld-and-weather.md)
