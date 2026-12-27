# State & Invariants

## Persistent State

### `shared.json` Keys

| Key | Type / Shape | Owner / Purpose |
|---|---|---|
| `herdrmon.levels` | `{ [address]: number }` | Written exclusively by `Bar.observeLevels()`, in every pane mode and for every space (`START_LEVEL = 5`, +1 per `working → done \| idle`). |
| `herdrmon.partners` | `{ [programKey]: { kind: "mon", species, evolve? } \| { kind: "custom", file, name } }` | Custom per-agent sprites set in `Sprites`. |
| `herdrmon.evolving` | `{ version: 1, entries: { [address]: { from, to, fromLevel, partnerKey, lineKey, at, cancelledAt? } } }` \| `null` | Short-lived tokens. Bar publishes before updating levels and prunes expiry; World records cancellation. `cast()` accepts only identity- and level-matched entries and does not write state. |
| `herdrmon.everstone` | `{ version: 1, entries: { [address]: { species, partnerKey, lineKey, evolve: false, at } } }` \| `null` | Persistent per-terminal cancellation; Sprites clears affected entries when changing, toggling, or resetting a partner. |
| `herdrmon.towns` | `{ [spaceId]: townKey }` | Stable town assignments managed by `towns()` / `assignTowns()`. |
| `herdrmon.shut` | `string[]` | Collapsed worktree group keys (`w:<id>` or `g:<repo>`). |
| `herdrmon.pinned` | `string[]` | Pinned space/repo keys shown first regardless of sort mode. |
| `herdrmon.sort` | `"manual" \| "recent" \| "name" \| "status"` | `SPACES` / `Fly` sort order (`Options`). |
| `herdrmon.recent` | `{ [spaceId]: timestampMs }` | Last-focused timestamps recorded by `Party`. |
| `herdrmon.net` | `boolean` (default `false`) | Explicitly enables direct `gh pr view` and periodic non-interactive `git fetch`; existing `true` remains opted in. |
| `herdrmon.worktrees` | `boolean` (default `false`) | Opt-in worktree policy for agents (`agent-policy.js`). Mirrored to `<herdr-home>/herdrmon/agent-policy.json` on toggle and once per start by `Bar`, because the agent hooks run outside Herdr; read at session start by `tools/subagents-hook.mjs`. |
| `herdrmon.hookApprovalNotified` | `{ [agent]: changedAt }` | The pending hook approval (Codex) Herdrmon already announced with `notify()`, so each change of that agent's hooks is announced once (`agent-policy.js` `notifyPendingApprovals()`, run from `syncAgentPolicy()`). |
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
| `herdrmon.sanctuaryGroup` | `"none" \| "space" \| "town"` | Route 117 Sanctuary pasture grouping; also one PC Box per space or town. |
| `herdrmon.globalView` | `"sanctuary" \| "pc"` | What the `N working` pill and `herdrmon.sanctuary` open: the Route 117 Sanctuary (default) or the PC Boxes. |
| `herdrmon.fontRegion` | `string` (default `"Silkscreen"`) | Font family for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontRegionSize` | `number` (default `15`, range `8..28`) | Font size for `PartyHead` region header (`HOENN`). |
| `herdrmon.fontPixel` | `string` (default `"Silkscreen"`) | Pixel display font for `txt()` and `HP` badges. |
| `herdrmon.fontPixelSize` | `number` (default `13`, range `10..24`) | Base pixel display font size scaled from the stable 16 px authored design size across `txt()`. |
| `herdrmon.fontUi` | `string` (default `"JetBrains Mono"`) | UI font for spaces, tabs, menus, track lists, and settings. |
| `herdrmon.fontUiSize` | `number` (default `10`, range `9..20`) | Base UI font size scaled from the stable 12 px authored design size across sidebar, bar, and menus. |
| `herdrmon.shinyOdds` | `number` (default `128`) | Live PID shininess odds; `0` hides shinies without stopping rolls, `1` makes every PID shiny. Tools cycles `128 → 8192 → 0`. |
| `herdrmon.rolls` | `{ version: 1, salt, migrated, entries, wild: { minute, by } }` | Bar owns the rolls in every pane mode; `reconcileRolls()` updates entries and wild rolls, and `flySky()` may initialize salt before its first flight. `entries` holds `{ pid, ball, space, at, frame }` (the `ball` field may be absent on older saves) or `{ legacy: true, shiny, at, space? }`; `wild.by` holds `{ pid, draw16, spaceKey, frame }` separately. Salt is private and may be zero. |
| `herdrmon.rngReport` | `{ tid, frame, seed, at, announce }` | Bar's latest public RNG sample; sampled on command or when opening Options. World displays announced samples for a short window; while World is hidden, Bar sends a toast. |
| `herdrmon.skyFlight` | `{ token, at, pid, frame, spaceKey, weatherKind }` | Last transient Rayquaza flyover, written only by Bar. World and Sanctuary accept it once within 2.5 seconds and never replay a token older than the view. |
| `herdrmon.rayquazaAfterWork` | `boolean` (default `false`) | Optional Tools preference for an additional flyover when the last regional agent stops working and none are blocked. |
| `herdrmon.music` | `{ playing, n, at, since, vol, muted }` | Clock-based playback state shared across all roles. |
| `herdrmon.emu` | `{ terminal, rom, name, system, overlayId, mode, muted, speed, paused }` \| `null` | Active `herdrmon-emu` session (`emu.js`), synced with `.status.json` and `hc get herdrmon-emu --json`. |
| `herdrmon.emuRecent` | `Array<{ path, name, system, at }>` | Up to 10 recently launched absolute ROM paths shown in the Emulator dialog. |
| `herdrmon.emuPrefs` | `{ palette, colorCorrect, swapAB, muted, keys }` | User preferences for `herdrmon-emu` (GB palette, GBA color correction, A/B swap, start muted, custom key map). |
| `herdrmon.emuPausedMusic` | `boolean` \| `null` | Tracks whether Herdrmon auto-paused the soundtrack for unmuted emulator gameplay so stopping restores it. |
| `herdrmon.emuRestore` | `{ paneMode, anim }` \| `null` | Snapshot of `paneMode()` and `herdrmon.animations` before window-mode emulation hides panes and pauses overworld animations; restored on stop or `dockToTab()`. |
| `herdrmon.flyDestination` | `{ kind: "sootopolis", spaceId, at }` \| `null` | Transient ambient Sootopolis City Fly visit scoped to `spaceId`; cleared when flying to or selecting another space/town. |
| `herdrmon.sootopolisDemo` | `{ action: "play", token, restorePaneMode }` \| `null` | One-shot playable Sootopolis demo trigger (`options.js` / `herdrmon.sootopolis_demo`); `World` records `ignoredDemoToken` on `init()` so stale startup tokens never auto-play and cancels timers via `sootopolisDemoGen`. |
| `herdrmon.evolutionDemo` | `{ action: "play", token, restorePaneMode }` \| `null` | Options starts a deterministic fixture in World. `ignoredEvoDemoToken` prevents startup replay. World clears its command on expiry; fixture playback does not read or write levels, partners, everstones, or live evolution tokens. |
| `herdrmon.fieldPresence` | `{ v: 1, entries }` | World and Sanctuary share each actor's field status, appearance generation and locked ball. Recall hides a field sprite, not a Team/inspector entry. No terminal text or map coordinates are stored. |

### Other Local Storage

- `localStorage["herdrmon.git.v2"]`: Versioned, stale-while-revalidate `git rev-parse` /
  porcelain-v2 status metadata, canonical checkout aliases, and PR snapshots keyed by
  repository/branch. The loader imports legacy `herdrmon.git.v1`; live cache and associated
  per-checkout/per-repository maps are pruned with the same 200-entry stale-cache policy while all
  currently referenced checkouts survive.
- `localStorage["herdrmon.sections"]`: `{ team, folk, spaces }` collapsed state in `Party`.
- `sessionStorage["herdrmon.greeted"]`: `{ v: 1, known: string[], greeted: string[] }` in World, with a module-memory fallback if session storage is unavailable. The synchronous merge survives a layout reload, but process exit clears it. `known` tracks the regional cast with at most 512 stale, non-live addresses from ready machines; live addresses and addresses on non-ready machines are never evicted. `greeted` retains actual greeting addresses for the entire session. Neither list stores terminal text.
- `<herdr-home>/herdrmon/sprites/`: User-uploaded custom sprite images.
- `<herdr-home>/herdrmon/music/`: User soundtrack audio files and `<edition>.json` index (preserved across layout updates).
- `<herdr-home>/herdrmon/bin/`: Optional compiled `herdrmon-emu` binary installed by `tools/install.sh --emulator`.
- `<herdr-home>/herdrmon/saves/`: Per-ROM `.sav` battery saves, `.ss0`–`.ss9` save states (+ `.thumb`), `images/`, `clips/`, `.ctrl`, and `.status.json` written by `herdrmon-emu` (never beside ROMs or inside the repo).

## Runtime Invariants & Gotchas

- `<herdr-home>/herdrmon-subagents/<terminal>/<subagent>.json`: Per-terminal, per-subagent state written atomically by `tools/subagents-hook.mjs` (and its `tools/cursor-subagents-hook.mjs` compat wrapper) for Cursor, Claude Code, Codex, OpenCode, or custom agent hooks (`$HC_TERMINAL_ID` scoped) and watched by `subagentsStore` (`subagents.js`). See [Subagents & Agent Hook Integration](cursor-and-subagents.md) for the full contract and tracked follow-ups ([#95](https://github.com/rbobillot/herdrmon/issues/95), [#96](https://github.com/rbobillot/herdrmon/issues/96)).
- `<herdr-home>/herdrmon-talk/<safeTermId>/<eventId>.json`: Atomic metadata-only `hc send`
  delivery records (v2). Old v1 attempts do not create links. See [the hook and native adapter contract](cursor-and-subagents.md). One shared expiry timer
  invalidates the earliest 30-second edge even in a quiet view; closing the last subscriber
  cancels both folder watches and the timer. `World` uses a separate bounded 1.2-second wake
  for its entry `!` cues. Check/demo start neither path.
- **QuickJS step budget in `herdr-app check`:** `herdr-app check mods/herdrmon` renders every one of the 19 role roots synchronously in a tight QuickJS step budget. Stable `hm-check-role-<name>` wrappers prove the inventory, while heavy roles use compact `checking()` fixtures; never remove a role merely to recover budget. `Sprites.filteredMons()` remains memoized and renders at most `4` check cards.
- **Focused `blocked` alert acknowledgment (`blocked-seen.js`):** `cast()` and `effectiveSpaces()` (`model.js`) mark a `"blocked"` `(address, seq, since)` turn as seen (`"idle"`) when that agent is focused or refocused (or clicked via `hm-wait`). This prevents stale `"1 needs you!"` / `!` alerts after `Ctrl-C` while preserving background alerts. `cast()` also carries the unmasked `rawStatus` so dialogue and `Reply.send()` know when `hc send --force` is required.
- **`checking()` guards:** Never spawn background `cx.timer`, `cx.spawn`, `gitStore.subscribe`, `subagentsStore.subscribe`, `music.loadIndex`, or `nextCommand()` loops when `checking()` is true.
- **Evolution wakes:** `evolution.js` is host- and clock-free. World uses `evoNextDelay()` and includes a final expiry redraw. Visible Team, pane headers, and Sanctuary keep one cancelable `syncEvolutionWake()` per view (flash/reveal/expiry boundaries for compact views; frame deadlines for Sanctuary). Animation-off and `demo: true`/check paths do not schedule evolution wakes or write evolution state. The interactive Options preview is a separate live-World command with a local clock.
- **`demo: true` parity:** Roles with `demo: true` (`bar`, `party-head`, `party`, `pane`, `world`, `fly`, `sanctuary`, `options`, `emulator`, `emu-bar`) must never leak real user spaces, Git paths, or terminals, execute background Git/terminal reads, or mutate `herdrmon.levels` / `herdrmon.recent`. The Emerald RNG starts no timers and reads/writes no live roll state in demo/check mode; the Trainer Card shows one fixed sample. A validated `world.props.demoScene` may select a static cloned Gym/Center/House/Arena/Legends cast; it must remain timer-free and never read or write terminal labels. `tools/screenshots.sh` opens panels only on an isolated temporary fixture repository.
- **Roll migration and pruning:** Before its first PID batch, Bar snapshots pre-upgrade levels and
  the old shiny-odds rule. If odds were explicitly configured, it freezes the old address-hash
  result for current terminal Pokémon and existing level addresses. Unset odds disabled the old
  hash, so they create no legacy entries. The one-time `migrated` flag stops new level writes from
  triggering migration. A synchronous read–merge–write flushes only when data changes. The
  512-entry cap evicts the oldest unprotected stale entries; confirmed live keys and entries
  on loading/unavailable machines survive even when they exceed the cap. Wild minute buckets
  advance only if a working Pokémon needs a draw, after all new PID and ball draws in that batch.
- **Surf is render-local:** `waterWild` does not add a roll key, extra draw, persistence field or
  timer. World and Sanctuary use the shared species draw and PID; only the opponent tile
  determines which pool is indexed. Evolution pins keep `{ x, y, terrain, presentation, token }`
  in view memory, not shared state, and rederive the wet presentation at reveal. Water
  arrivals for shells reuse the existing World arrival ticker and greeting gate.
- **Ball animation is render-local; presence is not:** World and Sanctuary use `balls.js` and machine readiness to distinguish spawns, exits and explicit backgrounding from turn changes and rescans. Placement and the 500 ms effects stay in view memory. The shared ledger remembers the hook signal/revision and whether a terminal last had a pane (parking); a live terminal recalled solely by v0.21.1's turn logic is restored without advancing its generation or changing its ball. Draw identities are `mon:<addr>`, `sub:<parent>:<subAddr>`, and `ko:<addr>`, never a placement index. A missing first ball uses a fallback after `BALL_WAIT_MS` (320 ms); the appearance keeps its ball without mutating its PID or shiny roll. Demo/check write no ledger. Timers run only while a travel or ball effect needs another frame.
- **Flyover state:** `rayquaza.js` is host-free. Bar holds the countdown and updates its work-state
  baseline even with the after-work setting off or no eligible sky. Ineligible ticks spend no sky
  RNG draws. Hidden intervals are discarded and clock deltas clamp to 0–1,000 ms on active ticks.
  Published flights block additional starts for the seven-second display plus the 2.5-second
  acceptance window. View callbacks check the accepted token before advancing or clearing it;
  shiny state and announcement are snapshotted together. Static demo/check never consume live
  flights or schedule them; screenshot commands stage view-local fixtures without shared writes.
- **Appearance compatibility:** Keep persisted `herdrmon.trainerColor` values as `"green" | "red" | "blue"` because baked trainer sprite keys use those names; `appearance.js` owns their Emerald/Ruby/Sapphire labels and chrome colors. Explicit saved font family/size preferences remain authoritative, while missing/null values receive the current Silkscreen 15/13 and JetBrains Mono 10 defaults.
- **Cross-space observer state:** `World.render()` observes only the focused space. Do not prune `prev`, `prevKind`, `speech`, or the tracked `shellState` against the current map: doing so loses level-up, KO, reply, and shell-result continuity in other open spaces.
- **Hidden-pane terminal reads:** While `"middle"` is hidden, `World.pollSpeech()` reads up to 160 lines per non-idle agent and `World.pollShells()` reads up to 80 lines per tracked shell command. `Reply.send()` captures the up-to-40-line shell baseline described above.
- **Dialogue scope and focus:** `World` snapshots speech, `rawStatus`, shell runs and outcomes before a sprite click selects the terminal. The pending intent waits for its own facing arrival; it and open dialogue are cleared when their actor/map/selection becomes stale, panes reopen, or a scripted scene takes over. The `dialogueFocus` handle exists only at runtime, is tracked only on `#hm-dialogue`, and handles unmodified GPUI keys only while focused. Only a user-initiated sprite arrival may defer focus (`20 ms`); passive facing/queue entries never take it. `B`/`Esc` restores the prior terminal for actor conversations when the box held focus. A mouse reply uses the choice's window-space bounds; keyboard reply uses the popup's default position.
- **Programmatic dialogue:** `World.showDialogue(spec, cx)` replaces the current entry; `enqueueDialogue(spec, cx)` queues a passive FIFO entry; `closeDialogue(cx)` clears it. A spec has `text`, optional `target`, `choices` (e.g. `DEFAULT_CHOICES`), `expiresAt`, and `allowInSplit` (default `false`). A scripted scene still takes priority in live mode. The queue is render-local, not persisted. Transient non-demo notices resume with only the portion of their display interval that overlapped the dialogue added back. Demo actor clicks use `demoSelectedAddr`. Default demo and check never use greeting storage, timers, or terminal reads; `demo: true, demoGreet: true` opts into one static greeting fixture.
- **Greeting baselines and input:** `syncGreetings()` silently absorbs addresses on startup, machine reconnect and return to visibility. Local readiness uses a nonempty `spaces()` result or no machines still loading; remote readiness uses `machines().layout === "ready"`. Tracking across spaces prevents a space switch from looking like an arrival. A pending welcome expires after six seconds or is dropped on a space/map/scene/visibility change or competing talk. If the host exposes the [per-view input counter](../compat/terminal-input.md), World checks it at discovery, before opening after travel, and every 120 ms while the box is passive. A nonzero value means the new view already received input; this includes echo-off typing and needs no screen reads, key contents, or focus changes.
- **Stock Herdr 0.1.20 fallback:** The released host exposes only terminal output. World captures the attached prompt at discovery; while the welcome is open it compares the last four nonempty lines after 250 ms and then at 450 ms intervals (up to 14 polls). `hc read --lines 12 --json` is used only without attached rows. The first prompt on a blank screen and transitions between output sources establish baselines, not input. A redraw can look like typing, and a key that produces no output cannot be detected this way. Samples are discarded when the greeting closes or is engaged; none go into greeting history. Clicking the text is the only way the greeting takes keyboard focus.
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
  selecting Arena/Legends. A real arbiter is distinct from a synthetic parent referee; an
  active local pair stays in Town instead of losing one actor to inferred solo activity.
- **Scene animation and collision contract:** Ordinary actor/effect bases come from generated
  `map.walk` or the separate `map.surf` graph; visiting trainer paths never use `surfSet`.
  Shore reservations commit only when dry approaches, party tiles and required encounter
  targets are complete. Explicitly terrain-native actors and the scene player come from compiled
  `terrainAnchors` validated against baked ground/water/air metadata. Required choreography fails
  closed instead of duplicating or dropping participants. Footprints may overlap only when their
  scene phases are mutually exclusive.
  Center/House/Legends redraw through the existing `420 ms` timer only while visible and
  `animOn("world")`; disabled, hidden, demo, and check paths use static frames and start no scene
  loop. Legends phase time begins when that scene is entered, rather than at an arbitrary
  wall-clock offset. Interior map changes add only a brief fade and entrance run while animation
  is enabled;
  deterministic paths snap to the final pose. All scripted interiors suppress ordinary
  encounters. In Town/Route only placed endpoints of an active interaction suppress their wild
  encounters; other working agents and sub-agents retain independent reserved targets.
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
