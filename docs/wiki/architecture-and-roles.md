# Architecture & UI Roles

Herdrmon is a single Herdr mod (`mods/herdrmon/main.js`) paired with the canonical `layouts/herdrmon.json` layout and `layouts/herdrmon.svg` preview, plus one theme (`themes/Herdrmon-Emerald.json`). `layouts/Herdrmon-Emerald.json` / `.svg` remain source-compatible aliases for existing installs and rollback paths. Every UI surface is a role class instantiated by `Herdrmon` based on `props.role` (defaulting to `PaneHead` when `props.pane` is set).

When `herdr-app check mods/herdrmon` runs with no `role`, `Herdrmon` instantiates **all 20 roles at once** with `{ demo: true }`. `ROLE_NAMES` exposes the canonical inventory and each rendered root is wrapped in a stable `hm-check-role-<name>` ID. Heavy views (`Party`, `Fly`, `Keys`, `World`, `Options`, `TabsMenu`, `Sanctuary`, and `Emulator`) select compact `checking()` fixtures that still render their role roots and representative states without cumulatively exhausting QuickJS; normal and screenshot demo rendering are unchanged.

## Layout Grid (`layouts/herdrmon.json`)

- **Root**: horizontal row (neutral `#303030` gutter, `titlebar: "none"`, traffic lights at `[16, 19]`); mod-rendered chrome uses the selected Emerald/Ruby/Sapphire palette.
- **Left column (`party`)**: `340 px` (`240–460` resizable bounds):
  - `party-head` (`40 px`, `window_drag: true`): `PartyHead`
  - `party-body`: `Party`
- **Right column (`workspace`)**:
  - `bar` (`40 px`, `window_drag: true`): `Bar`
  - `middle`: `arena` (`frame-top`, `arena-row` with `frame-left`, `main` active tab + `pane.header` `30 px` `PaneHead`, `frame-right`, then `frame-bottom`) plus the initially hidden, resizable `utility-panel` (`368 px`, `280–900`) whose `utility-stack` contains Herdr `files` and Herdr `changes`.
  - `world` (`340 px`, `min: 160`, expandable to `weight: 1` in overworld-only mode): `World`

## Mod Roles (`mods/herdrmon/main.js`)

| Role (`props.role`) | File | Kind | Purpose |
|---|---|---|---|
| `bar` | `bar.js` | Block | Map sign (toggles Fly, displays `SOOTOPOLIS CITY` / `SOOTOPOLIS · LEGENDS` when active), overflow-clipped tab strip (`planBarTabs()` in `panels.js`) with drag-to-reorder (`tab.move`) and browser-style left-adjacent `+` button that switches to active-tab + `Tabs (N)` chevron dropdown + `+` as soon as tabs exceed available width, optional/default-off per-space Files/Changes knobs that compact or hide before tabs are crowded, weather text, pulsing `N needs you!` chip (clicking focuses & acknowledges), active emulator pill (`▶`/`🔇 GB\|GBC\|GBA`, toggles launcher), clickable `N working` pill (toggles `Sanctuary`), missing-soundtrack chip (toggles `Tracks`), clock, `Herdrmon` chevron menu (toggles `Options`, also accepts `herdrmon.options:<section>`), `Settings` (leaves OS window management to the system). |
| `party-head` | `party.js` (`PartyHead`) | Block | Centered `HOENN` header (`Silkscreen` 15 px by default, customizable family & size) with macOS non-fullscreen traffic-light clearance (`platform === "macos" && titlebar === "none" && !fullscreen`); shows `Fly` (toggle) and `+ New` buttons when `spaces().length === 0`. |
| `party` | `party.js` (`Party`) | Block | Collapsible `TEAM` (compact agent cards using overworld status animations instead of status tags: `heart` / `exclamation` bubbles, `zZz`, and type-based attack animations from `attacks.js`, plus split-pane `tabGroup` and interactive nested sub-agent rows with `Pane`, `Chat`, and `Stop` actions), `TOWNSFOLK` (shells, with fainted `KO` Pokémon indicator after an agent crash), and `SPACES` (worktree tree with left-side SVG chevron disclosure icons, single-click collapse/expand when already focused with worktrees, PR badges, pins, animated `spaceStatus()` sprites, semantic Git chips—green clean, sky-blue ahead, amber dirty/behind/diverged, red conflict—with detailed hover status, sort indicator, larger orange `Fly` toggle / `+ New` actions with dark high-contrast labels, keyboard nav, drag-reorder in `Manual` sort, right-click menu). |
| `world` | `world.js` | Block | Town, ambient Fly destination (`Sootopolis City`), playable Sootopolis demo (`SOOTOPOLIS · LEGENDS (DEMO)` with `Replay`/`Exit` HUD), or activity scene. Uses `field.js` collision-safe placement/BFS for the player trainer (`Brendan`/`May`), agents, sub-agents, townsfolk/KO Pokémon, and wild encounters. Renders regional weather, Rayquaza, level-up notices, terminal emotes and the paged bottom dialogue (`dialogue.js`) with `REPLY` / `OPEN PANES` in Hidden panes mode. Sub-agent `Inspect` / `Pane ▸` / `Reply…` / `Stop` remain separate. `scenes.js` resolves metadata and travel modes. |
| `pane` | `pane.js` (`PaneHead`) | Pane header | Battle name box: partner icon, `★` if shiny, species + `Lv`, status chip (or townsperson + shell + `KO` badge after crash), tab/folder, split/zoom/close buttons; when hosting the active `herdrmon-emu` terminal in Tab mode, renders the emulator controls (`ROM`, `Save`, `Load`, speed, mute, `Keys`, `⧉ Win`, zoom, `✕`) via `emu.renderEmuControls()`. Supports `demo: true` for screenshots. |
| `frame` | `main.js` (`Frame`) | Block | Crops one side (`top`/`bottom`/`left`/`right`) of the active text window frame (`1–20`). |
| `options` | `options.js` | Popup | `HERDRMON SETTINGS`, a concise `440×420` menu navigated with meaningful Pokémon sprites from `settings-model.js`: `LOOK` (Trainer, responsive Game color, agent sprites, fonts, frame), `WORK` (panes, sort, animations, network, default-off Files/Changes top-bar shortcuts), `SOUND` (soundtrack + effects), and `TOOLS` (Trainer Card, shiny odds, Rayquaza after work, Sootopolis demo, emulator, keys). Selected orange controls use dark labels rather than low-contrast white/gold text. |
| `fonts` | `fonts.js` | Dialog | Font customizer for Region title (`Silkscreen` 15 px default), Pixel text (`Silkscreen` 13 px), UI text (`JetBrains Mono` 10 px), and layout Terminal font (`JetBrains Mono` 14 px) — both font families and editable sizes, backed by Herdr's `fonts()` picker. |
| `tracks` | `tracks.js` | Popup | Full soundtrack list, transport/volume controls, town theme button, and setup instructions when no soundtrack is indexed. |
| `fly` | `fly.js` | Popup | Hoenn Town Map with interactive town badges plus the eastern Sootopolis crater-island destination (`flyDestinations()`), a town-grouped list (`flyTownGroups()` / `townTarget()` in `spaces.js`): each town row flies on click and folds out its indented spaces (▸/▾, `←`/`→`, closed by default, open while filtering); town pins and rows land on the shown space, else the main checkout, else any open space, else a ghost checkout opened with `space.new`; a space with no tab gets `tab.new` (focused, so the trainer flies to the new townsperson). Also search (space, town, branch, PR), keyboard selection, animated `spaceStatus()` badges, and `space.select` (clearing `herdrmon.flyDestination`). |
| `sprites` | `sprites.js` | Dialog | Gen 1–3 Pokémon picker (#001–#386, memoized filter deferring `monLabel()` regex formatting to visible page cards when unfiltered, paginated `24/page`, capped to `4` during `checking()`) and custom sprite uploader. |
| `space-menu` | `menu.js` | Popup | Right-click context menu for spaces/ghosts: pin/unpin, collapse/expand worktrees, open PR, new/open/remove worktree, rename, `PRs & git fetch` toggle, two-click close. |
| `tabs` | `tabs.js` | Popup | `Tabs (N) ▾` overflow list with active/status indicators, running agent/shell details, drag-to-reorder (`tab.move`), `+ New`, and close `×`. |
| `reply` | `reply.js` | Popup | Quick-reply popup opened from the World dialogue's `REPLY` choice, the reply command, or other roles' reply controls. Shows optional `subagentNote` and `lastSaid` context, `InputState` message box, `Cancel`, and `Send` (`hc send`, with `--force` when `rawStatus` or `status` is `blocked`). |
| `subagent` | `subagent.js` (`SubagentView`) | Window / Split Pane | Live sub-agent inspector for both `hc run` child terminals (`hc read`) and hook-reported Cursor in-process `Task` subagents (`parseSubagentTranscript()` over `agent_transcript_path`): displays sprite, type/name, elapsed time, task prompt, scrollable tool/response feed, and `Open pane ▸`, `Parent`, `Reply…`, `Stop` / `Kill`, and `Hide` / `Close` controls. |
| `sanctuary` | `sanctuary.js` | Dialog / Tab | Route 117 Sanctuary showing the unfiltered regional herd on a baked walk grid with collision-safe multi-pasture pages, filters/grouping, spatial keyboard navigation, battles/facing/KO, a bottom Emerald dialogue box with `REPLY` / `OPEN PANES` choices, trainer BFS/camera, full-region Groudon/Kyogre/Rayquaza weather, Pokéball arrival/departure effects, Wingull label messages, and a `⧉ Space` / `↩ Back` button. Speech reads are bounded and run only while visible. With **Global view: PC** the same role renders the PC Boxes (`pc.js`). |
| `emulator` | `emu.js` (`Emulator`) | Dialog | Optional GB / GBC / GBA emulator launcher: detects `herdrmon-emu` (or shows `sh tools/install.sh --emulator` setup hint), picks `.gb`/`.gbc`/`.gba` ROMs (`pickFiles`), lists recent ROMs, edits preferences (`palette`, `swapAB`, `colorCorrect`, `muted`), and launches into a `Frame N` floating window or a tab. Supports `demo: true` via `openEmulatorLauncher(X, { demo })`. |
| `bag` | `bag.js` | Block | Files / Changes as an Emerald Bag (`props.pocket`), shown in `utility-stack` when `herdrmon.panelStyle` is `bag-list` or `bag`; see [Spaces, Git & PRs](spaces-git-and-prs.md). Check runs render a compact fixture with no inputs or timers. |
| `emu-bar` | `emu.js` (`EmuBar`) | Block | Draggable `Frame N` title bar (`34 px`) at the top of the floating emulator window overlay: auto-focuses via `FocusHandle` on open, forwards `on_key_down`/`on_key_up` (`key_down:`/`key_up:`/`release_all` in `--ctrl`) while focused, yields focus when the user clicks an agent or another window, shows a `"Click to focus"` badge when neither `EmuBar` nor its terminal is focused, and hosts `renderEmuControls()` (`ROM`, `Save`, `Load`, speed `1×`, mute `🔊`/`🔇`, `Keys` via `openEmuKeys()`, `⧉ Tab` `dockToTab`, and `✕` `stopEmulator`). |
| `keys` | `keys.js` | Dialog | Large centered `900×640` dialog grouping current live bindings (`keys()`) into Navigation & Focus, World & Layout, Music & Sound, and Settings & Tools, followed by emulator Movement, Buttons, and Save/Speed/Capture cards. `scope: "emu"` opens the centered `660×560` emulator-only form. Both use compact one-row-per-group `checking()` fixtures. |

`Bar` stays mounted in Max panes, so it alone acquires Pokémon rolls and answers
`herdrmon.rng`. The visible `World` displays the sample in its message box; Max panes uses a toast.
Bar also owns the [regional Rayquaza scheduler](overworld-and-weather.md#rayquaza-flyovers) and is
the only live handler of `herdrmon.rayquaza`. Eligible World and Sanctuary copies render the same
published flight independently; Sanctuary can be a dialog or a tab.

World owns [partner evolutions](overworld-and-weather.md#overworld-evolutions): World and Sanctuary render the full effect, while Team and pane headers share the compact flash-and-swap. Options → Tools includes a deterministic evolution preview.

## Shared UI Kit (`mods/herdrmon/kit.js`)

- Scale constants: `D = 2` (art is baked `×4` in `tools/build-art.mjs` and drawn at `×2` logical px for Retina sharpness).
- Palette `P`, including dynamic `version` / `versionLo` / `versionDim` getters backed by `appearance.js`, and status condition tags `COND` (`PAR`, `SLP`, `LV↑`).
- Overlay toggle & SVG helpers: `chevron()` (`icons/chevron-right.svg` / `chevron-down.svg`), plus `registerOverlay()`, `unregisterOverlay()`, `armOverlayToggle()`, and `toggleOverlay()` backed by `overlay-toggle.js` (`createOverlayTracker()`) so `main.js` lifecycle hooks keep top-bar/sidebar overlay triggers (`hm-sign`, `Fly`, `Herdrmon`, `Tabs (N)`, `N working`, `hm-no-music`, `hm-emu-pill`, and key commands) working as true open/close toggles across both `dialog` and `mouse_down_out`-dismissed `popup` overlays.
- Sprite helpers: `cell()`, `flick()` (clamped opacity loops `on`/`off` — no timers), `walker()`, `icon(X, species, hop, id, scale, shiny, face)`, `front(X, species, size, shiny)`, `customSprite()`, `partnerIcon()`, `effect()`, `spaceStatus()`, `renderAttack()` (`attacks.js` `MOVES_BY_TYPE` / `pickAttack()`), `koStars()`, `shinySparkle()`.
- Frame helpers: `frameT()` (zoom-snapped `8 * D` thickness so `256:1` edge strips don't drift), `frame()`, `textWindow()`.
- Platform helper: `openUrl(url)` (`window()?.platform` → `open` on macOS, `xdg-open` on Linux, `cmd /c start` on Windows).
- Animation gating: `animPref()`, `blockShown(id)`, `animOn(block)`, `shouldHop(p, anim)`.
  `blockShown("sanctuary")` checks for the tracked overlay or the visible dedicated tab; a missing
  World or Sanctuary layout node is not treated as an open sky.
- Pane-mode layout helpers: `findLayoutNode()`, `paneMode()`, `setPaneMode(mode)` (`"hidden" | "split" | "maximized"`), `cyclePaneMode()` (switches `"middle"` / `"world"` visibility and resizes `"world"` between `weight: 1` and its saved `herdrmon.worldPx` height).
- Pure settings inventory: `settings-model.js` defines `OPTION_SECTIONS`, `KEY_GROUPS`, and `EMULATOR_KEY_GROUPS` so navigation labels, sprite affordances, and grouped binding coverage remain testable without Herdr imports.

## Related Pages

- [Model & Cast](model-and-cast.md)
- [Overworld & Weather](overworld-and-weather.md)
- [State & Invariants](state-and-invariants.md)
