# Overworld & Weather

`mods/herdrmon/world.js` renders the active space's Hoenn town map, places every agent Pokémon, sub-agent, wild encounter, townsperson, and the player trainer on verified walkable blocks, observes task completions for leveling, and renders region-wide weather.

## Overworld Rules (Pokémon Game Logic Baseline)

These core rules govern the overworld and are kept consistent across enhancements (see also [DESIGN.md](../../DESIGN.md) and [issue #18](https://github.com/rbobillot/herdrmon/issues/18)):

1. **Agents & sub-agents are Pokémon alone:** Agents and sub-agents appear on the map as Pokémon without per-agent random trainers. Plain shells remain townsfolk.
2. **One player trainer (`Brendan` / `May`):** Only one human player trainer (chosen with sprite buttons, with the `Emerald` / `Ruby` / `Sapphire` palette chosen in **Herdrmon ▾ → Trainer / Game color**) represents the user.
3. **Instant terminal switch, authentic Run / Fly:** Switching focus updates the terminal and map immediately while `World` animates the trainer's travel: BFS running along walkable tiles in the same town/road, Gen 3 Fly (`effects.fly_bird`) across outdoor maps, and a brief doorway fade followed by a run from a validated entrance anchor for interiors where Fly is invalid.
4. **Collision-free placement:** Ordinary Pokémon, wild encounters + tall grass, sub-agents, townsfolk, and trainer standing tiles must sit on verified `town.walk` land (never over buildings, bushes, trees, water, doors, or signs). Scripted terrain-native legendary anchors are separately validated against baked `water` or `air` terrain metadata.

## Placement & Camera

- Shared `field.js` `placeCast(list, map, seed, { demo, strict })` hashes each entity's address (`seed` uses `spaceId` for linked worktrees so worktrees stay distinct) into `map.walk` inside `map.town`, reserving verified tiles for every agent Pokémon (plus adjacent `trainerSpot`, `battleTrainerSpot`, `wildSpot`, BFS-collected `subSpots`, and one distinct `subWildSpots[i]` per working sub-agent) and every townsperson (plus `trainerSpot`/optional `koSpot`). An active parent/sub encounter requires complete, non-aliasing placement or returns the parent in `overflow`; it never reuses a trainer/party tile or silently drops a required attacker. `reserveAnchor()`, `reserveZone()`, and `disjointWalkPaths()` support scene planning. `placePastures()` repeats strict placement on additional pages for dense Sanctuary herds; every rendered entity tile is unique and walkable.
- Camera centers on the focused person/target (`me`), clamping to map bounds and gliding with a `700 ms` `ease-out` transition on `left`/`top`.
- Ground entities (and the grounded player trainer) sort by `y` so lower sprites overlap upper ones cleanly; the Fly bird renders above ground entities during flights.

## Player Trainer (`Brendan` / `May`), Running & Gen 3 Fly

- **Single player trainer:** Agents appear as Pokémon alone on the map; a single player trainer (`herdrmon.trainerGender`, `"brendan"` or `"may"` in `Options`) travels to the focused agent Pokémon or focused townsperson (`shell`).
- **Game color (`Emerald` / `Ruby` / `Sapphire`):** `playerLook()` dresses Brendan/May from the user's chosen `herdrmon.trainerColor` (`"green"`, `"red"`, or `"blue"`, default `"green"` for sprite-key compatibility, pickable in **Herdrmon ▾ → Game color**). The same preference drives dynamic Herdrmon chrome through `P.version*`; semantic status colors such as HP, working, and blocked stay fixed. When visiting a townsperson, the townsperson turns to face them when greeted.
- **Same-map running, outdoor Fly, interior doors:** Switching to another agent or townsperson on the same map runs a shortest-path `bfsPath()` over `walkSet` (preferring paths around `entityTiles` occupied by other Pokémon and townsfolk, falling back to plain `walkSet` if a chokepoint is blocked) using the `*_run_*` sheets (`~125 ms/tile`, capped around 2s). Because `town.walk` excludes `ltype === 0` Layer-1 foreground overhangs (roofs, tree tops, bushes, behind-signs) and disconnected water/cliff pockets, the trainer never walks over buildings, trees, signs, or water. `sceneTransitionMode()` plays Fly only when both old and new maps are outdoors. On entry to Gym, Center, House, Lab, Mart, or Arena, `World` applies a short dark fade and runs a bounded path from the scene's compiled `entrance` anchor to the target; missing paths fall back to the destination without Fly. Leaving an interior also uses the fade. Disabled animations, demo, and check modes resolve immediately to deterministic final positions.
- **Townsfolk Fly-In & Fly-Out (`syncTownsfolkFlies()`, `renderTownspersonFly()`):** When a townsperson (`kind === "shell"`) appears in or leaves the currently viewed space (opening/closing a shell pane, or converting between shell and agent), `World` plays the `1650 ms` Gen 3 Fly animation (`effects.fly_bird`): swooping down from the upper-right to drop off arriving townsfolk, or swooping in to pick up departing townsfolk and flying off toward the upper-left. Space switches reset `prevTownsfolk` without flying pre-existing residents.

## Pokémon, Wild, Crashed KO & Sub-agent Rendering

- **Facing direction (`icon()` `face`):** Agent Pokémon and sub-agents face their wild Pokémon opponent when `working` (and the wild Pokémon faces back toward the partner), or else face the player trainer (`Brendan`/`May` when grounded, else `trainerSpot`).
- **Working agent:** `tryAgentAnchor()` places `wildSpot` first with horizontal battle-lane preference (`[±2, 0]` with an unobstructed midpoint tile, falling back to `[±1, 0]`, diagonals, and vertical tiles), and computes separate idle (`trainerSpot`, always preferring the same horizontal row `[±1, 0]` like townsfolk) and fighting (`battleTrainerSpot`, horizontal behind the Pokémon when open, stepping above `[0, -1]` only when left and right are blocked by walls/battle) trainer spots so Brendan/May runs between them when battles start and finish. The partner Pokémon hops (`shouldHop` = `"fast"`, `260 ms` period) and renders the exact same deterministic type attack (`pickAttack()` + `renderAttack()` at `1.6×–1.9×` scale with `#303030` outline, `minSize: 7`, `minOpacity: 0.4`, horizontal mirroring or vertical transposition) aimed at the fast-hopping wild Pokémon (`pick(X.wild, "${p.address}:${minute}")`) in animated `tall_grass`, plus a pulsing impact cross-flash on the opponent. If `isShiny("wild:" + wildKey, shinyOdds())` is true, the wild sprite uses its shiny variant and `shinySparkle()`.
- **Working sub-agent:** Every working party member attacks independently from its verified `subSpot` toward its own reserved, verified `subWildSpot`; target species/move IDs are keyed by the sub-agent address. Idle/done/blocked sub-agents render without attack effects. A working sub-agent activates encounter placement even when its parent is idle.
- **Blocked agent:** `!` (`exclamation`) bobs above the Pokémon; partner hops (`540 ms`) when focused; `observe()` queues `"<SPECIES> is waiting for your command…"`.
- **Done agent:** `♥` (`heart`) and `sparkle` frames `2↔3` render on the Pokémon; `observe()` increments `herdrmon.levels` on `working → done | idle` and queues level-up + evolution messages (`MSG_MS = 5000`, capped to 4 messages).
- **Idle agent:** Static Pokémon + floating/fading `zZz` (synced with the left-panel card); plain shells render as townsfolk walkers.
- **Townsfolk shell job emote bubbles (`syncShellStatus()`, `person()`):** Townsfolk (`kind === "shell"`) show small Gen 3-style emote bubbles above their head when a shell job runs or finishes (and nothing when idle):
  - **Working:** Mini pixel speech bubble cycling `["", ".", "..", "..."]` every `420 ms` while the townsperson walks in place (`p.status === "working"` or active `shellState`).
  - **Success:** Green checkmark (`✓`) pixel emote bubble + twinkling `sparkle` (on exit `0`, or when a direct terminal job finishes `working → idle`).
  - **Failure:** Bobbing `exclamation` (`!`) emote bubble (when a tracked `Reply…` shell command exits non-`0`).
  - **Clear to idle:** Focus transitions onto the townsperson's pane (`!prev.focused && p.focused`), `×` dismiss, `Open panes ▸`, starting a new job, or auto-expiry (`4 s` when already focused in `Split` mode, `45 s` otherwise) clear the outcome back to `idle` (no bubble).
- **Crashed agent (`p.ko`):** When an agent session crashes back into a shell (`p.kind === "shell"` with `p.ko`), `place()` reserves an adjacent walkable `koSpot` beside the newcomer townsperson and renders the fainted partner Pokémon facing the townsperson with pulsing low opacity, circling `koStars()`, and a `KO` badge; `observe()` queues `"Oh no! <SPECIES> fainted!"` on transition.
- **Shinies:** Any shiny partner or sub-agent renders `shinySparkle(X, id, anim)` at `(px - 2, py)` so it never collides with the `done` sparkle at `(px + 18*D, py + 4)`.

## Region-Wide Weather

Computed by `weather(list)` across **all** agents in every space:

- **Drought (`working >= 3`):** Amber tint + animated `groudon` in the top-right.
- **Rain (`blocked >= 2`, takes precedence over drought):** Blue tint + falling rain drops + animated `kyogre` in the bottom-right.
- **Rayquaza flyover (`this.ray`):** Triggered automatically when `wasBusy && !busy && blocked === 0`, or manually via `herdrmon.rayquaza`. Overlays a dark sky (`#06101c68`) and glides `front(X, "rayquaza", 64 * D)` across the sky in `6500 ms` while queuing `"RAYQUAZA flew across the sky. The weather cleared!"`.

## Activity & Interaction Scenes (`scenes.js`, `scene-choreography.js`)

- `sceneSignal()` first accepts an explicit `herdrmon.scene` label (`town`, `route`, `gym`,
  `center`, `house`, `lab`, `mart`, `arena`, `legends`), then maps explicit
  `herdrmon.activity` or specific name/title words (tests/CI/review → Gym,
  compaction/recovery/failure → Center, explicit idle/rest/sleep → House,
  reading/search/research → Lab, install/setup/configure → Mart). House words win mixed fallback
  titles such as `rest after review`; title-only `idle` and generic status remain in the assigned
  town. The signal includes its cue and source; `sceneForPerson()` remains the string wrapper.
- `herdrmon.interaction=challenge:<group>` and `arbitrate:<group>` bind actors across the regional
  cast through identity-preserving descriptors (`rootAddress`, `source`, role, group). Exactly two
  challengers plus one arbitrator select Sootopolis Legends; three or more challengers select Battle
  Arena only when the focused root owns a challenger. Working sub-agent names containing
  reviewer/challenger or arbiter/judge provide a conservative fallback; multiple child groups are
  ambiguous and do not auto-select.
- `World.stableScene()` debounces map switches for 300 ms while retaining the complete resolved
  participant binding, selects the corresponding baked `X.art.locations` map (`route` → `route117`),
  and gives travel logic a stable map key. `X.locations[].interior` marks Gym, Center, House, Lab,
  Mart, and Arena; `sceneTransitionMode()` returns `same`, `door`, or `fly`.
- The pure `compileSceneGeometry()` / `planScene()` / `sceneFrame()` pipeline keeps geometry and cue
  policy in edition data and the generated manifest. Gym uses Roxanne's pinned walk base plus
  adjacent platform tiles; Center keeps Nurse/effect bases on the first verified counter-front
  floor tile while applying visual offsets to the pinned post/machine; House reserves disjoint
  rest/roam paths; Arena places every grouped challenger and optional neutral arbitrator with one
  focused-side player; Legends maps the two challengers and arbitrator to identity-labeled
  Groudon/Kyogre/Rayquaza roles on validated terrain anchors. The duel phase uses Emerald's event
  coordinates: Groudon on the isolated rock, Kyogre and the surfing player on water under rain.
  The later intervention phase hides the duel and player, clears the rain, and shows Rayquaza in
  the air.
- Gym, Center, House, Lab, Mart, Arena, and Legends disable ordinary wild encounters. Required
  choreography that cannot place every actor fails closed to the assigned town rather than
  duplicating or omitting participants. Legends suppresses region weather overlays so role
  legendaries never duplicate weather Groudon/Kyogre/Rayquaza; the duel's rain is scene-owned.

## Playable Sootopolis Demo & Fly Destination (`demo-scenes.js`, `scenes.js`, `fly.js`, `world.js`)

- **Hoenn Town Map Sootopolis destination:** `HOENN_MAP.destinations.sootopolis` (`spaces.js`,
  `x: 13, y: 5`) adds the eastern Sootopolis crater island and connecting sea routes to the Town
  Map without changing the 12 assigned `HOENN_MAP.towns`. `flyDestinations()` (`spaces.js`, `fly.js`)
  exposes `SOOTOPOLIS CITY [DESTINATION]` as a clickable map pin and keyboard-navigable row. Flying
  to Sootopolis sets `shared("herdrmon.flyDestination", { kind: "sootopolis", spaceId, at })`; flying
  to any space/town or picking a space in `Party` clears `herdrmon.flyDestination` to `null`.
- **Ambient visit vs live Legends (`resolveWorldView()`, `resolveWorldWeather()`):** When
  `flyDestination.kind === "sootopolis"` matches the active `spaceId` and no live `2+1` Legends
  interaction is active, `resolveWorldView()` returns an ambient Sootopolis visit
  (`ambientSootopolis: true`, `locationKey: "legends"`, `suppressWeather: true`) using clear skies,
  no Groudon/Kyogre/Rayquaza role actors, and `allowEncounters: false`, with normal outdoor trainer
  Fly transitions and live space agents preserved on walkable ground.
- **Playable Sootopolis Demo (`sootopolisDemoStage()`, `World.startSootopolisDemo`):** Triggered from
  **Herdrmon ▾ → TOOLS → Play Sootopolis demo** (`options.js`) or `herdr-app do herdrmon.sootopolis_demo`,
  temporarily switching `maximized` panes to `split` when needed and restoring on exit.
  `sootopolisDemoStage()` (`demo-scenes.js`) drives a deterministic sequence (`12 × 420 ms` duel
  frames → `6 × 420 ms` Rayquaza intervention clamped to ticks `12..15` via
  `sceneFrame(..., { forceRay })`, or `2400 ms` / `4800 ms` static keyframes when animations are
  disabled). `World` isolates playback with `ignoredDemoToken` (stale startup tokens never
  auto-play), cancels pending timers via `sootopolisDemoGen` on stop/replay/`close()`, renders
  synthetic `demoSceneCast(demoCast(X), "legends")` with `SOOTOPOLIS · LEGENDS (DEMO)` and
  `Replay` / `Exit` HUD controls, and never calls `observe()`, `setAgentOrder()`, or terminal
  mutations.

## Route 117 Sanctuary (`sanctuary.js`, `sanctuary-model.js`)

- Uses `X.art.locations[X.sanctuaryLocation]` and `placePastures()` for real-map,
  collision-safe pages. Filters (`all`, `blocked`, `working`) and grouping (`none`, `space`,
  `town`) affect display only; arrival tracking and `weather(fullHerd)` always use the unfiltered
  regional cast.
- Supports arrow/Home/End spatial selection, Enter focus, `R` Reply, `O` Open panes, persistent
  filter/group choices, trainer BFS and camera gliding, parent/sub-agent facing, wild battles and
  attack effects, KO Pokémon, non-overlapping dismissible bubbles, Pokéball arrivals/departures,
  label-driven Wingull mail, and Groudon/Kyogre/Rayquaza regional weather.
- Speech polling uses at most four concurrent `hc read --lines 160 --json` calls only while the
  Sanctuary overlay or active dedicated tab is visible. Demo/check paths use fixtures and never
  call live Herdr data or start timers.

## Animation Gating (`kit.js`)

`animOn("world")` requires all three: `shared("herdrmon.animations") !== false`, `window()?.visible !== false`, and `blockShown("world")` (not hidden via `layout.toggle`). When false, sprites, rain, emotes, sparkles, camera transitions, Center balls, House roaming, and Rayquaza arbitration render as deterministic static frames with zero running loops. The existing bounded `420 ms` world timer requests scene redraws only while a visible animated plan reports `motionActive`; demo/check/hidden paths do not run the choreography ticker.

## Pane Modes & Overworld Speech Bubbles (`options.js`, `world.js`, `speech.js`)

- **Panes setting (`Hidden` / `Split` / `Max`):** `Options` (`Herdrmon ▾ → Panes`) switches between `hidden` (hides `"middle"`, expands `"world"` to `weight: 1`, saves `herdrmon.worldPx`), `split` (restores both `"middle"` and `"world"` at `herdrmon.worldPx`), and `maximized` (shows `"middle"`, hides `"world"`), via `setPaneMode()` in `kit.js` (`herdrmon.overworld` / `ctrl-shift-h` toggles `hidden ↔ split`, and `herdrmon.panes` cycles all three).
- **Entity clicks & bubble `Reply…` / `Open panes ▸` buttons:** When panes are hidden, clicking any Pokémon, sub-agent, KO Pokémon, townsperson, or player trainer focuses them in the overworld (animating Brendan/May over to them) **without** reopening panes. Each bubble (on every non-idle agent with speech, and on the focused idle Pokémon or townsperson) includes two buttons: `Reply…` (opens the `Reply` popup (`reply.js`) with an input field and `Send` / `Cancel` buttons to submit text directly via `hc send`, using `--force` when `blocked`) and `Open panes ▸` (switches back to `split` mode and focuses that terminal/pane via `focusEntity(p, cx, { reopen: true })`).
- **Last-said speech bubbles:** Only while `!blockShown("middle")`, `!this.demo`, `!checking()`, and `window()?.visible !== false`, `World.pollSpeech()` polls `hc(["read", address, "--lines", "160", "--json"])` every `2.5 s` (max 4 concurrent) for non-idle agents (`working`, `blocked`, `done`) in the shown space. `extractLastAgentMessage()` (`speech.js`) strips TUI footers, braille spinners, shell commands, and tool blocks (parsing Claude Code `⏺` prose blocks, Cursor Agent 2-space prose, `blocked` confirmation questions, and a `working` activity fallback) and `renderSpeechBubbles()` renders non-overlapping Emerald speech balloons around each speaker.
- **Townsfolk shell command tracking (`reply.js`, `world.js`, `speech.js`):** When `Reply…` sends a command to an idle shell (`zsh`, `bash`, `sh`, `fish`, `nu`, etc.) in `Hidden` mode, `Reply` snapshots up to 40 terminal lines as the baseline, appends an exit-code tag (`; echo "[exit:$?]"`), and records the run in `herdrmon.shellRuns` (completed entries age out on a later send). `World.pollShells()` polls `hc get` plus up to 80 lines from `hc read` every `450 ms` while running, displaying an animated progress bar and streaming output inside the townsperson's bubble until `extractShellCommandResult()` captures the exit code, then strips the tag and tints the bubble green (`✓ exit 0`) or red (`✕ exit N`) with the command output and a `×` dismiss button. Agent speech polling separately reads up to 160 terminal lines while panes remain `Hidden`.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Model & Cast](model-and-cast.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
