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
| `herdrmon.net` | `boolean` (default `false`) | Explicitly enables direct `gh pr view` and periodic non-interactive `git fetch`; existing `true` remains opted in. |
| `herdrmon.frame` | `1..20` | Active Emerald text window frame. |
| `herdrmon.animations` | `boolean` (default `true`) | Global animations preference. |
| `herdrmon.sfx` | `boolean` (default `false`) | Optional mod-driven `playSound("done" \| "blocked")` on agent transitions in `World.observe()`. |
| `herdrmon.trainerGender` | `"brendan" \| "may"` (default `"brendan"`) | Overworld player trainer choice in `Options`. |
| `herdrmon.trainerColor` | `"green" \| "red" \| "blue"` (default `"green"`) | Game color in `Options`: persisted sprite-compatible keys map to user-facing Emerald/Ruby/Sapphire and recolor both the trainer outfit and Herdrmon chrome. |
| `herdrmon.worldPx` | `number` (default `340`) | Saved `"world"` block height restored when exiting overworld-only mode (`kit.js`). |
| `herdrmon.panels` | `{ version: 1, spaces: { [spaceId]: "files" \| "changes" \| null } }` | Per-space utility-panel choice. `panels.js` reads the legacy flat object shape, keeps explicit closed choices, drops removed legacy `git` selections to closed, and prunes only against a confirmed loaded live-space list. |
| `herdrmon.panelShortcuts` | `{ files: boolean, changes: boolean }` (both default `false`) | Independently shows Files/Changes controls in the top bar. Keyboard commands remain available when controls are hidden. |
| `herdrmon.shellRuns` | `{ [address]: { cmd, sentAt, baseline, tagged } }` | Active/recent townsperson shell commands launched from `Reply…` (`reply.js`). `baseline` contains up to 40 terminal lines; completed records currently remain until a later shell send ages out entries older than 10 minutes so `World.pollShells()` keeps cross-space result semantics. |
| `herdrmon.sanctuaryBack` | `string` (space ID) | Last active space remembered before switching to the pinned `"Pokemons"` Sanctuary space (`sanctuary.js`). |
| `herdrmon.sanctuaryBusy` | `number` (epoch ms) | Short debounce/creation lock preventing duplicate `"Pokemons"` spaces across roles (`sanctuary.js`). |
| `herdrmon.sanctuaryFilter` | `"all" \| "blocked" \| "working"` | Route 117 Sanctuary display filter; does not alter unfiltered weather/arrival tracking. |
| `herdrmon.sanctuaryGroup` | `"none" \| "space" \| "town"` | Route 117 Sanctuary pasture grouping. |
| `herdrmon.fontRegion` | `string` (default `"Silkscreen"`) | Font family for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontRegionSize` | `number` (default `15`, range `8..28`) | Font size for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontPixel` | `string` (default `"Silkscreen"`) | Pixel display font for `txt()` and `HP` badges. |
| `herdrmon.fontPixelSize` | `number` (default `13`, range `10..24`) | Base pixel display font size scaled from the stable 16 px authored design size across `txt()`. |
| `herdrmon.fontUi` | `string` (default `"JetBrains Mono"`) | UI font for spaces, tabs, menus, track lists, and settings. |
| `herdrmon.fontUiSize` | `number` (default `10`, range `9..20`) | Base UI font size scaled from the stable 12 px authored design size across sidebar, bar, and menus. |
| `herdrmon.shinyOdds` | `number` (default `128`) | Optional override for `isShiny()` odds (`<= 0` disables shinies, `1` makes all shiny). |
| `herdrmon.music` | `{ playing, n, at, since, vol, muted }` | Clock-based playback state shared across all roles. |
| `herdrmon.emu` | `{ terminal, rom, name, system, overlayId, mode, muted, speed, paused }` \| `null` | Active `herdrmon-emu` session (`emu.js`), synced with `.status.json` and `hc get herdrmon-emu --json`. |
| `herdrmon.emuRecent` | `Array<{ path, name, system, at }>` | Up to 10 recently launched absolute ROM paths shown in the Emulator dialog. |
| `herdrmon.emuPrefs` | `{ palette, colorCorrect, swapAB, muted, keys }` | User preferences for `herdrmon-emu` (GB palette, GBA color correction, A/B swap, start muted, custom key map). |
| `herdrmon.emuPausedMusic` | `boolean` \| `null` | Tracks whether Herdrmon auto-paused the soundtrack for unmuted emulator gameplay so stopping restores it. |
| `herdrmon.emuRestore` | `{ paneMode, anim }` \| `null` | Snapshot of `paneMode()` and `herdrmon.animations` before window-mode emulation hides panes and pauses overworld animations; restored on stop or `dockToTab()`. |
| `herdrmon.flyDestination` | `{ kind: "sootopolis", spaceId, at }` \| `null` | Transient ambient Sootopolis City Fly visit scoped to `spaceId`; cleared when flying to or selecting another space/town. |
| `herdrmon.sootopolisDemo` | `{ action: "play", token, restorePaneMode }` \| `null` | One-shot playable Sootopolis demo trigger (`options.js` / `herdrmon.sootopolis_demo`); `World` records `ignoredDemoToken` on `init()` so stale startup tokens never auto-play and cancels timers via `sootopolisDemoGen`. |

### Other Local Storage

- `localStorage["herdrmon.git.v2"]`: Versioned, stale-while-revalidate `git rev-parse` /
  porcelain-v2 status metadata, canonical checkout aliases, and PR snapshots keyed by
  repository/branch. The loader imports legacy `herdrmon.git.v1`; live cache and associated
  per-checkout/per-repository maps are pruned with the same 200-entry stale-cache policy while all
  currently referenced checkouts survive.
- `localStorage["herdrmon.sections"]`: `{ team, folk, spaces }` collapsed state in `Party`.
- `<herdr-home>/herdrmon/sprites/`: User-uploaded custom sprite images.
- `<herdr-home>/herdrmon/music/`: User soundtrack audio files and `<edition>.json` index (preserved across layout updates).
- `<herdr-home>/herdrmon/bin/`: Optional compiled `herdrmon-emu` binary installed by `tools/install.sh --emulator`.
- `<herdr-home>/herdrmon/saves/`: Per-ROM `.sav` battery saves, `.ss0`–`.ss9` save states (+ `.thumb`), `images/`, `clips/`, `.ctrl`, and `.status.json` written by `herdrmon-emu` (never beside ROMs or inside the repo).

## Runtime Invariants & Gotchas

- **QuickJS step budget in `herdr-app check`:** `herdr-app check mods/herdrmon` renders every one of the 18 role roots synchronously in a tight QuickJS step budget. Stable `hm-check-role-<name>` wrappers prove the inventory, while heavy roles use compact `checking()` fixtures; never remove a role merely to recover budget. `Sprites.filteredMons()` remains memoized and renders at most `4` check cards.
- **Focused `blocked` alert acknowledgment (`blocked-seen.js`):** Matching Herdr's `seen` semantics for `"done"`, `cast()` and `effectiveSpaces()` (`model.js`) mark a `"blocked"` `(address, seq, since)` turn as seen (`"idle"`) when that agent is focused or refocused (or clicked via `hm-wait`), preventing stale `"1 needs you!"` / `!` alerts after `Ctrl-C` interrupts while preserving background `"blocked"` alerts until looked at or superseded by a new `seq`.
- **`checking()` guards:** Never spawn background `cx.timer`, `cx.spawn`, `gitStore.subscribe`, `music.loadIndex`, or `nextCommand()` loops when `checking()` is true.
- **`demo: true` parity:** Roles with `demo: true` (`bar`, `party-head`, `party`, `pane`, `world`, `fly`, `sanctuary`, `emulator`, `emu-bar`) must never leak real user spaces, Git paths, or terminals, execute background Git/terminal reads, or mutate `herdrmon.levels` / `herdrmon.recent`. A validated `world.props.demoScene` may select a static cloned Gym/Center/House/Arena/Legends cast; it must remain timer-free and never read or write terminal labels. `tools/screenshots.sh` opens panels only on an isolated temporary fixture repository.
- **Appearance compatibility:** Keep persisted `herdrmon.trainerColor` values as `"green" | "red" | "blue"` because baked trainer sprite keys use those names; `appearance.js` owns their Emerald/Ruby/Sapphire labels and chrome colors. Explicit saved font family/size preferences remain authoritative, while missing/null values receive the current Silkscreen 15/13 and JetBrains Mono 10 defaults.
- **Cross-space observer state:** `World.render()` casts only the focused space. Do not prune `prev`, `prevKind`, `speech`, shell maps, or dismissed bubbles against that focused list: doing so loses level-up, KO, reply, and shell-result continuity in other open spaces. The release audit found no safe focused-list bound and intentionally left these maps unchanged.
- **Hidden-pane terminal reads:** While `"middle"` is hidden, `World.pollSpeech()` reads up to 160 lines per non-idle agent and `World.pollShells()` reads up to 80 lines per tracked shell command. `Reply.send()` captures the up-to-40-line shell baseline described above.
- **Keep-alive utility panels:** Herdr's `files` / `changes` mods may continue scanning after their
  first open even when `utility-panel` is hidden; Changes can mutate Git when its add/commit
  actions are clicked. Their top-bar controls default off and may disappear responsively, but
  `herdrmon.files` / `.changes` remain available.
- **Sanctuary visibility:** Its 2.5 s speech polling is capped at four concurrent 160-line reads and
  requires the overlay or active dedicated Herdrmon tab plus a visible window. Filters/grouping
  never feed arrival tracking or region-wide weather.
- **Scene signal conservatism:** Generic status (`working`, `done`, `blocked`, `idle`) remains in
  town. Only explicit `herdrmon.*` labels or specific activity words select a location; terminal
  labels are read from `terminals()[].labels` and capped in `model.js`. Explicit
  `herdrmon.activity=idle|rest|sleep` selects House, but title-only `idle` does not. Exact
  interaction cardinality and focused-root ownership prevent stale or ambiguous groups from
  selecting Arena/Legends.
- **Scene animation and collision contract:** Ordinary actor/effect bases come from generated
  `map.walk`; explicitly terrain-native actors and the scene player come from compiled
  `terrainAnchors` validated against baked ground/water/air metadata. Required choreography fails
  closed instead of duplicating or dropping participants. Footprints may overlap only when their
  scene phases are mutually exclusive.
  Center/House/Legends redraw through the existing `420 ms` timer only while visible and
  `animOn("world")`; disabled, hidden, demo, and check paths use static frames and start no scene
  loop. Legends phase time begins when that scene is entered, rather than at an arbitrary
  wall-clock offset. Interior map changes add only a brief fade and entrance run while animation
  is enabled;
  deterministic paths snap to the final pose. All scripted interiors/interactions suppress
  ordinary encounters, while each working town/route sub-agent owns a distinct reserved wild target.
- **Updater contract:** `tools/install.mjs` is a re-runnable same-name v0.15.0-compatible updater, not the gallery agent's first-install conflict policy. It replaces only `mods/herdrmon/`, canonical `layouts/herdrmon.json` / `.svg`, and `themes/Herdrmon-Emerald.json`; compatibility `layouts/Herdrmon-Emerald.json` / `.svg` are updated only when either is already installed, so fresh installs expose one layout. It removes stale mod package files, preserves unrelated targets and `<herdr-home>/herdrmon/{music,sprites,saves,bin}`, and prints rather than executes `layout.switch` for headless use. A complete preflight rejects destination-root/target-tree symlinks before any package mutation; recursive writes remain within their resolved package roots. Implicit soundtrack discovery is confined to Herdrmon's own music directory.
- **Layout identity and cycle keys:** New installs switch to canonical `herdrmon`; the old `Herdrmon-Emerald` layout remains as a compatibility alias so existing installs and v0.15.0 rollback paths keep working. Herdr's default cycle key is `cmd-shift-l` on macOS and `ctrl-shift-l` on Linux/Windows. Merging optional `KEYS.json` deliberately overrides `ctrl-shift-l` in both Herdrmon scopes with `herdrmon.tabs`, so portable install/reload instructions use explicit `herdr-app do layout.switch`.
- **Release policy:** Runtime networking is opt-in, repository environments are never executed through `direnv`, managed art is pinned and recorded in the generated manifest, all declared town/location walk grids and compiled scene anchors/zones/effect bases must validate, and generated art/music/cache/emulator targets must remain untracked.
- **Read-modify-write on `shared.json`:** `setShared` overwrites the key; avoid firing rapid bursts of `herdrmon.frame` or `herdrmon.levels` updates faster than one frame.
- **Herdr gallery compatibility:** Keep canonical `layouts/herdrmon.json` / `.svg`, compatibility `layouts/Herdrmon-Emerald.json` / `.svg`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, and `preview.png` paths intact.

## Verification & Release Workflow

1. Syntax, metadata, and Node tests: run the JavaScript syntax loop, `node tools/gallery-audit.mjs`, `node --test tools/spaces.test.mjs`, and `node --test tools/install.test.mjs tools/gallery.test.mjs`.
2. Wiki lint: `node tools/wiki-lint.mjs` plus `node tools/wiki-lint.mjs --diff --strict` before committing (CI supplies an explicit base SHA).
3. Emulator: format, locked tests at Rust 1.85, strict Clippy, and dependency audit.
4. Install & runtime check: `sh tools/install.sh && herdr-app check mods/herdrmon` (add `--emulator` to build/install `herdrmon-emu`).
5. The immutable-action `quality` workflow adds macOS/Linux/Windows installer policy, secret scanning, and Linux native audio dependencies. It does not replace the real-host Herdr gate.
6. Commits follow Conventional Commits; merging to `main` triggers `.github/workflows/release-please.yml` to open/update a release PR. Contributor setup, rollback rehearsal, edition guide, and screenshot workflow live in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Spaces, Git & PRs](spaces-git-and-prs.md)
- [Overworld & Weather](overworld-and-weather.md)
