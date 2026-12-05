# Overworld & Weather

`mods/herdrmon/world.js` renders the active space's Hoenn map, places the cast on verified land or Surf tiles, observes task completions for leveling, and renders region-wide weather.

## Overworld Rules (Pokémon Game Logic Baseline)

These core rules govern the overworld and are kept consistent across enhancements (see also [DESIGN.md](../../DESIGN.md) and [issue #18](https://github.com/rbobillot/herdrmon/issues/18)):

1. **Agents & sub-agents are Pokémon:** Normally they appear without a rider. On water, Water types swim; other agents ride on a Surf stack. Plain shells are townsfolk on land and Swimmers on water.
2. **One player trainer (`Brendan` / `May`):** Only one human player trainer (chosen with sprite buttons, with the `Emerald` / `Ruby` / `Sapphire` palette chosen in **Herdrmon ▾ → Trainer / Game color**) represents the user.
3. **Instant terminal switch, authentic Run / Fly:** Switching focus updates the terminal and map immediately while `World` animates the trainer's travel: BFS running along walkable tiles in the same town/road, Gen 3 Fly (`effects.fly_bird`) across outdoor maps, and a brief doorway fade followed by a run from a validated entrance anchor for interiors where Fly is invalid.
4. **Collision-free placement:** Ordinary actors and encounters use `map.walk` or the separate passable `map.surf` graph; visiting trainers always stand on `map.walk`. Scripted legendary anchors, including the Sootopolis Surf rider, use separate terrain metadata.

## Placement & Camera

- Shared `field.js` `placeCast(list, map, seed, { demo, strict, pinned, water })` hashes addresses into the town band (`seed` uses `spaceId` for linked worktrees). `tryAgentWaterAnchor()` and `tryShellWaterAnchor()` only probe shore tiles when the map has both `surf` and `waterWild`; preference is proportional to available shore, capped at 40% for shells/non-Water agents, and doubled for Water types. Demo can explicitly choose land or water. Every candidate is reachable by the deterministic probe; incomplete wet placements leave no reservations and retry before falling back to land.
- Wet placements reserve an unused cardinal dry approach first. Two trainer spots may share the same dry tile when there is only one approach because they are mutually exclusive states. Wet wild spots and horizontal jump midpoints must stay in `surfSet`. Water-type subs and KO Pokémon can swim or stand on dry tiles; non-Water subs and KOs stay dry. A working sub gets a distinct same-terrain wild target unless it can reach the same-terrain target of an idle parent. `placePastures()` repeats strict placement on additional pages for dense Sanctuary herds; active evolution pins stay with their pasture. `reserveAnchor()`, `reserveZone()`, and `disjointWalkPaths()` support scripted land choreography.
- Camera centers on the focused person/target (`me`), clamping to map bounds and gliding with a `700 ms` `ease-out` transition on `left`/`top`.
- Ground entities (and the grounded player trainer) sort by `y` so lower sprites overlap upper ones cleanly; the Fly bird renders above ground entities during flights.

## Player Trainer (`Brendan` / `May`), Running & Gen 3 Fly

- **Single player trainer:** Agents appear as Pokémon alone on the map; a single player trainer (`herdrmon.trainerGender`, `"brendan"` or `"may"` in `Options`) travels to the focused agent Pokémon or focused townsperson (`shell`).
- **Game color (`Emerald` / `Ruby` / `Sapphire`):** `playerLook()` dresses Brendan/May from the user's chosen `herdrmon.trainerColor` (`"green"`, `"red"`, or `"blue"`, default `"green"` for sprite-key compatibility, pickable in **Herdrmon ▾ → Game color**). The same preference drives dynamic Herdrmon chrome through `P.version*`; semantic status colors such as HP, working, and blocked stay fixed. When visiting a townsperson, the townsperson turns to face them when greeted.
- **Same-map running, outdoor Fly, interior doors:** Switching to another agent or townsperson on the same map runs a shortest-path `bfsPath()` over `walkSet` (preferring paths around `entityTiles` occupied by other Pokémon and townsfolk, falling back to plain `walkSet` if a chokepoint is blocked) using the `*_run_*` sheets (`~125 ms/tile`, capped around 2s). Because `town.walk` excludes `ltype === 0` Layer-1 foreground overhangs (roofs, tree tops, bushes, behind-signs) and disconnected water/cliff pockets, the trainer never walks over buildings, trees, signs, or water. `sceneTransitionMode()` plays Fly only when both old and new maps are outdoors. On entry to Gym, Center, House, Lab, Mart, or Arena, `World` applies a short dark fade and runs a bounded path from the scene's compiled `entrance` anchor to the target; missing paths fall back to the destination without Fly. Leaving an interior also uses the fade. Disabled animations, demo, and check modes resolve immediately to deterministic final positions.
- **Shore and scripted Surf travel:** Visiting shore actors still routes over `walkSet`; if another entity blocks the dry corridor, the trainer snaps to the dry destination without traversing water. A scripted Sootopolis water arrival uses a short fade and the selected Brendan/May Surf rider, never Fly, and neither trainer sprite draws during `playerHidden`.
- **Townsfolk arrivals (`syncTownsfolkFlies()`, `renderTownspersonFly()`):** Dry shells still use the `1650 ms` Gen 3 Fly sequence; wet shells fade with `water_surfacing` for `480 ms`. Both gate greetings until arrival, or complete immediately with reduced motion. Space switches baseline pre-existing residents.

## Pokémon, Wild, Crashed KO & Sub-agent Rendering

- **Facing direction (`icon()` `face`):** Agent Pokémon and sub-agents face their wild Pokémon opponent when `working` (and the wild Pokémon faces back toward the partner), or else face the player trainer (`Brendan`/`May` when grounded, else `trainerSpot`).
- **Working agent:** `tryAgentAnchor()` places `wildSpot` first with horizontal battle-lane preference (`[±2, 0]` with an unobstructed midpoint tile, falling back to `[±1, 0]`, diagonals, and vertical tiles), and computes separate idle (`trainerSpot`, always preferring the same horizontal row `[±1, 0]` like townsfolk) and fighting (`battleTrainerSpot`, horizontal behind the Pokémon when open, stepping above `[0, -1]` only when left and right are blocked by walls/battle) trainer spots so Brendan/May runs between them when battles start and finish. The partner hops and renders its deterministic type attack (`pickAttack()` + `renderAttack()`) toward the wild Pokémon in animated `tall_grass`. World and Sanctuary use the same read-only minute roll from [Bar's Emerald RNG](model-and-cast.md#emerald-rng--shiny-pokémon) for the opponent's species and shininess; a shiny opponent also shows `shinySparkle()`.
- **Working sub-agent:** Every working party member attacks independently from its verified `subSpot` toward its own reserved, verified `subWildSpot`. The encounter belongs to the sub-agent's canonical roll key; its type attack still uses its address. Idle/done/blocked sub-agents render without attack effects. A working sub-agent activates encounter placement even when its parent is idle.
- **Water encounters and sprites:** World and Sanctuary choose the encounter pool by the opponent tile, not the attacker: wet targets use the active map's weighted `waterWild` and `water_surfacing`, dry targets use `X.wild` and `tall_grass`. A wet target without a pool produces no encounter. `fieldPartner()` draws swimming Pokémon with a ripple and non-Water partners on the bobbing `surfStack()`; non-player riders use a deterministic game color different from the player's. Interaction links and Poké Ball flashes use the same front-partner geometry.
- **Blocked agent:** `!` (`exclamation`) bobs above the Pokémon, or `?` (`question`) in Hidden mode if the prompt is a question or contains a yes/no marker. `observe()` queues `"<SPECIES> is waiting for your command…"`. Acknowledged prompts stay readable without reviving the status alert.
- **Done agent:** `♥` (`heart`) and `sparkle` frames `2↔3` render on the Pokémon; `observe()` increments `herdrmon.levels` on `working → done | idle` and queues a level-up notice (`MSG_MS = 5000`, capped to 4 messages). Crossings also publish a timed evolution.
- **Idle agent:** Static Pokémon + floating/fading `zZz` (synced with the left-panel card); plain shells render as townsfolk walkers.
- **Townsfolk shell job emotes (`syncShellStatus()`, `renderActorEmote()`):** Townsfolk (`kind === "shell"`) show small Gen 3-style emotes when a job runs or finishes (and nothing when idle):
  - **Working:** Mini pixel speech bubble cycling `["", ".", "..", "..."]` every `420 ms` while the townsperson walks in place (`p.status === "working"` or active `shellState`).
  - **Success:** Green checkmark (`✓`) pixel emote bubble + twinkling `sparkle` (on exit `0`, or when a direct terminal job finishes `working → idle`).
  - **Failure:** Bobbing `exclamation` (`!`) emote for a tracked shell command with a nonzero exit.
  - **Clear to idle:** A new command, focus entering the pane in Split, or auto-expiry clears unheld outcomes. An outcome captured for travel or open dialogue stays readable until the dialogue closes.
- **Crashed agent (`p.ko`):** When an agent session crashes back into a shell (`p.kind === "shell"` with `p.ko`), placement reserves an adjacent walkable `koSpot` beside the newcomer townsperson. The partner faces the townsperson with pulsing low opacity, `koStars()`, and a `KO` badge; `observe()` queues `"Oh no! <SPECIES> fainted!"`. Clicking the KO sprite in Hidden mode talks to the owning shell.
- **Shinies:** Any shiny partner or sub-agent renders `shinySparkle(X, id, anim)` at `(px - 2, py)` so it never collides with the `done` sparkle at `(px + 18*D, py + 4)`.

### Poké Ball send-out & recall

- A new visible agent or sub-agent arcs onto its tile in a closed Poké Ball. The half-open and open frames lead into a white flash and sparkles, then a growing silhouette crossfades to the full sprite. A departure triggers a red beam at the last drawn spot; the same ball closes, wobbles, and fades. Both effects run for 500 ms. Custom or missing white art scales and fades the regular icon instead.
- `trackBallActors()` follows **session presence, not task status**. Working, blocked, done and idle terminals keep their Pokémon, ball and interaction target across turns, focus changes and level-ups. Removal, a terminal exit, or explicitly settling its tab recalls it. An `hc` child starts out beside its parent even without a pane; parking a previously kept child recalls it, and keeping it again sends it out. A kept child follows its own tab; other children follow the parent tab. A [hook child](cursor-and-subagents.md) also recalls on its own background or finish event. Finishing off-field or expiry from TEAM doesn't replay the recall.
- World and Sanctuary share `herdrmon.fieldPresence` (version, actor identity, status, appearance generation, locked ball and, for hooks, the last lifecycle revision). An older hook snapshot in another view cannot revive a finished job. Per-view effects and placement never enter shared storage. Space changes and machine reconnections establish silent animation baselines; page/filter changes discard old-surface effects. With reduced motion or in a static demo the final field state is immediate; demo/check never write this key.
- A new visible Pokémon waits at most 320 ms for Bar's ball roll, then locks a deterministic fallback. Returning to the field after backgrounding or exit advances the appearance generation and sends out once. Redraws, new turns and moving between views never reroll. Changing representation alone is silent; an explicitly marked fainting and revival preserve the ball, and a visible KO can be recalled at its KO spot.
- Placement, the player's path, and independent sub-agent/wild spots do not wait. World delays facing dialogue and disables sprite/emote clicks for the sending-out Pokémon. Townsfolk still use their own Fly choreography, and Rayquaza's flyover does not suppress recalls.

### Overworld evolutions

- [#100](https://github.com/rbobillot/herdrmon/issues/100) uses a five-second level-up lead, then an intro, whitening, 26 accelerating silhouette holds, and a final flash. At 4520 ms the evolved sprite appears with a 500 ms burst (and shiny sparkle when applicable); the congratulations notice remains until 6500 ms. The shared clock drives both sprite and `#hm-dialogue`.
- In World and Sanctuary the active evolution token pins position and terrain; wet actors also retain their swim/Surf presentation through the morph. Partner hopping, stack bobbing and the parent's wild attack stop while other actors and the trainer keep moving. Reveal recomputes presentation for the new form in place, and cancellation restores normal placement for the retained form. A missing or still-arriving actor settles without a World announcement. Same-tick evolutions start in parallel with a combined notice and staggered congratulations.
- The bottom evolution box is passive and yields to a focus-owned conversation. **Stop (B)** can be clicked without taking focus; users can also focus the box by clicking the evolving sprite and press B or Esc. Cancellation leaves a 2200 ms notice and a terminal-specific override, as described in [Model & Cast](model-and-cast.md#levels--evolutions).
- **Herdrmon → Tools → Play evolution demo** uses a private, deterministic shiny Treecko → Grovyle fixture on a town map, even without live agents. It reveals World from Max panes and restores the previous pane mode on exit. Reduced motion shows the evolved form immediately.

## Region-Wide Weather

Computed by `weather(list)` across **all** agents in every space:

- **Drought (`working >= 3`):** Amber tint + animated `groudon` in the top-right.
- **Rain (`blocked >= 2`, takes precedence over drought):** Blue tint + falling rain drops + animated `kyogre` in the bottom-right.

### Rayquaza flyovers

- [#99](https://github.com/rbobillot/herdrmon/issues/99) schedules flyovers uniformly every 20–60
  minutes of eligible visible time (mean 40 minutes, about 1–2 flyovers per visible hour).
  `Bar.skyTick()` pauses the countdown when no eligible surface is visible, the window is hidden,
  the emulator is running, or Sootopolis is being visited or demoed. A visible Sanctuary qualifies
  even in Max panes; World qualifies only in an ordinary outdoor town with weather allowed.
- Bar alone handles `herdrmon.rayquaza` and publishes `herdrmon.skyFlight`; manual requests
  without an eligible sky do not queue a flight. **Herdrmon ▾ → TOOLS → Rayquaza after work**
  (default Off) also triggers when the last regional working agent stops and nobody is blocked.
  Manual and after-work flights leave at least 20 eligible minutes before the next random one.
- World and Sanctuary consume the same token within 2.5 seconds of publication, excluding tokens
  older than each view. Each snapshots shininess from the shared Method 1 PID and active-space
  Trainer IDs at acceptance; a shiny flight uses the baked black-and-gold battle sprite and a
  sparkle. The announcement says the weather cleared only for a non-shiny flight published during
  rain or drought. Weather effects clear during the flight and resume if regional conditions persist.
- The sprite travels right to left over 6.5 seconds within its seven-second display lifetime.
  Reduced motion instead shows a centered static sprite and sparkle. The flyover neither stops
  normal actor animation nor interrupts Poké Ball send-outs and recalls.

## Activity & Interaction Scenes (`scenes.js`, `interactions.js`, `scene-choreography.js`)

- `sceneSignal()` first accepts an explicit `herdrmon.scene` label (`town`, `route`, `gym`,
  `center`, `house`, `lab`, `mart`, `arena`, `legends`), then maps explicit
  `herdrmon.activity` or specific name/title words (tests/CI/review → Gym,
  compaction/recovery/failure → Center, explicit idle/rest/sleep → House,
  reading/search/research → Lab, install/setup/configure → Mart). House words win mixed fallback
  titles such as `rest after review`; title-only `idle` and generic status remain in the assigned
  town. The signal includes its cue and source; `sceneForPerson()` remains the string wrapper.
- Status-independent `herdrmon.interaction=propose:<group>`, `challenge:<group>`, and
  `arbitrate:<group>` bind actors across the regional cast. Working children can infer a role
  from an unambiguous name or the first 160 title characters; multiple child groups without a
  directly focused member do not auto-select. Exactly two duelists and one real arbiter select
  Sootopolis Legends. Battle Arena takes at least three duelists in a focused group or
  proposer/challenger siblings with their parent as a synthetic referee. That referee never
  counts toward Legends. A local pair keeps Town ahead of an inferred solo activity.
- Recent `hc send` edges form a separate graph. Every connected focused component of at least
  three actors can stage in Arena. A fitting bipartite graph keeps its sides; triangles and
  skewed fleets use deterministic, capacity-aware sides with the focus on the first page.
  Oversized fleets have clickable pages, including in reduced motion; declared fleets page
  without changing which side a role belongs to. The page label lists
  crossing endpoints on hover. Same-side links remain real links. In Town
  and scripted scenes, only visible peers face each other horizontally; linked actors in one
  column are staggered within their tiles, without moving collision anchors. Recent talk
  wins ties against declared links, and equally recent peers sort by address. Interacting actors
  skip their own wild encounter and use ordinary trainer routing. Dots link the final sprite
  centers under the sprites and entering a visible group shows `!` for 1.2 seconds.
- `World.stableScene()` debounces ordinary map switches for 300 ms (talk expiry is immediate)
  while retaining the complete resolved
  participant binding, selects the corresponding baked `X.art.locations` map (`route` → `route117`),
  and gives travel logic a stable map key. `X.locations[].interior` marks Gym, Center, House, Lab,
  Mart, and Arena; `sceneTransitionMode()` returns `same`, `door`, or `fly`.
- **Gym and Arena variants ([#101](https://github.com/rbobillot/herdrmon/issues/101)):** the edition
  declares eight Gyms (Rustboro `gym`, Petalburg, Dewford, Mauville, Lavaridge, Fortree, Mossdeep,
  Sootopolis; each with `town` and `leader`) and four Arena rooms (Battle Arena `arena`, Battle
  Dome, Battle Factory, Battle Tower). `sceneLocationFor()` (`scenes.js`) picks among those present
  in the bake: a Gym prefers the focused agent's town's own Gym, otherwise an FNV hash of the
  terminal address chooses one, and an Arena hashes the conversation group, so different agents and
  fleets visit different maps while each keeps the same one. `World` then casts that Gym's
  `leader` (and Mossdeep's `coLeader`, Liza). An older bake that only has `gym` and `arena` still
  works.
- The pure `compileSceneGeometry()` / `planScene()` / `sceneFrame()` pipeline keeps geometry and cue
  policy in edition data and the generated manifest. Each Gym uses its leader's pinned walk base
  (from the map's object events) plus adjacent floor tiles; Tate and Liza's bases sit one tile below
  their platform with a one-tile visual offset; Center keeps Nurse/effect bases on the first verified counter-front
  floor tile while applying visual offsets to the pinned post/machine; House reserves disjoint
  rest/roam paths; Arena stages the left/right sides on matching rows when available, with
  neutral arbiters/referee and a camera centered on the duel. Legends maps the two duelists and
  arbiter to identity-labeled Groudon/Kyogre/Rayquaza roles on validated terrain anchors. The duel phase uses Emerald's event
  coordinates: Groudon on the isolated rock, Kyogre and the surfing player on water under rain.
  The later intervention phase hides the duel and player, clears the rain, and shows Rayquaza in
  the air. With reduced motion, the duelists retain their side poses without frame loops or lunges.
- Gym, Center, House, Lab, Mart, Arena, and Legends disable ordinary wild encounters. Required
  choreography that cannot fit a valid plan (or a real page for an observed fleet) falls back to the assigned town rather than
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
  `town`) affect display only; arrival tracking and `weather(fullHerd)` use the unfiltered
  regional cast. Bar uses the regional cast independently of the Sanctuary page for sky scheduling.
  Off-page newcomers are not queued for when their page is opened later.
- Supports arrow/Home/End spatial selection, Enter focus, `R` Reply, `O` Open panes, persistent
  filter/group choices, trainer BFS and camera gliding, parent/sub-agent facing, wild battles and
  attack effects, KO Pokémon, Pokéball arrivals/departures,
  label-driven Wingull mail, and Groudon/Kyogre/Rayquaza regional weather.
- Sanctuary speech uses the same Emerald bottom dialogue as the town: `renderTalk()` shows the
  selected speaker (else the first with news) as `TAB: message` in a `textWindow` box beside the
  `REPLY` / `OPEN PANES` choice window. Clicking the box dismisses that speaker and shows the next;
  a blocked agent without a read message says `<Species> needs you!`. Rayquaza's notice takes the
  bottom instead while it flies.
- Speech polling uses at most four concurrent `hc read --lines 160 --json` calls only while the
  Sanctuary overlay or active dedicated tab is visible. Demo/check paths use fixtures and never
  call live Herdr data or start timers.

## PC Boxes (`pc.js`, `pc-model.js`)

- Options → Work → **Global view** (`herdrmon.globalView`: `sanctuary` default, or `pc`) decides
  what the same `sanctuary` role renders, so the `N working` pill, `herdrmon.sanctuary` and
  `ctrl-shift-v` open the chosen view without a layout change ([#108](https://github.com/rbobillot/herdrmon/issues/108)).
  The pill tooltip and the Keys dialog name both views. Each view's header also has a `⇄ PC` /
  `⇄ Sanctuary` button (or `V`) that flips the same setting (`switchView()`; a demo flips only its
  own `demoView`).
- `renderPCView()` reuses the Sanctuary's herd, filters and grouping. `pcBoxes()` fills 6 × 5
  Boxes per group (more past 30): ungrouped Boxes are `BOX 1`, `BOX 2`… on Emerald's default
  wallpaper order; a space or town Box takes `TOWN_WALLPAPERS` for its first agent's town.
- The screen copies Lanette's PC at 240 × 160 game pixels, scaled to fit: a preview panel (front
  sprite, tab title as nickname, species and level, Gen 3 markings ● working, ▲ needs you, ■ done,
  ♥ shiny, and the program as the held item), the baked wallpaper with the Box name on its banner,
  party icons in a 24 × 22 grid, and the hand cursor above the selected slot.
- Arrows move the hand (`pcMove()`; past the first or last column scrolls to the previous or
  next Box), `◀` / `▶` change Box, the Box name or `J` opens **JUMP** (Box list with counts and
  ▲ needs-you badges), and Enter/A or a second click opens **REPLY / OPEN PANES / CANCEL**, which
  reuse `openReply()` / `focusPerson()`. `R` and `O` work directly; `F` and `G` cycle the
  shared filter and grouping; Esc closes a menu first, then the dialog.
- Only the agent under the hand is polled for speech (shown under its preview), so a full PC reads
  no more than one Sanctuary card. Ball effects reset while the PC is shown. A demo bar can pass
  `demoView: "pc"` to its overlay; demo/check never read the shared choice.

## Animation Gating (`kit.js`)

`animOn("world")` requires all three: `shared("herdrmon.animations") !== false`, `window()?.visible !== false`, and `blockShown("world")` (not hidden via `layout.toggle`). When false, sprites, rain, emotes, sparkles, camera transitions, Center balls, House roaming, and Rayquaza arbitration render as deterministic static frames with zero running loops. Ball effects also reset when Sanctuary isn't visible and are skipped in check, static demo, and playable Sootopolis demo. The existing `420 ms` World timer redraws visible animated dot emotes, working shells and active scene plans, and expires unheld shell outcomes. Static demo/check paths start no timer.

## Pane Modes, Emotes & Bottom Dialogue

- **Panes setting (`Hidden` / `Split` / `Max`):** `Options` (`Herdrmon ▾ → Panes`) switches between `hidden` (hides `"middle"`, expands `"world"` to `weight: 1`, saves `herdrmon.worldPx`), `split` (restores both `"middle"` and `"world"` at `herdrmon.worldPx`), and `maximized` (shows `"middle"`, hides `"world"`), via `setPaneMode()` in `kit.js` (`herdrmon.overworld` / `ctrl-shift-h` toggles `hidden ↔ split`, and `herdrmon.panes` cycles all three).
- **Opening a conversation:** In Hidden mode, facing an actor with something to say opens the box without taking keyboard focus. Clicking a faced sprite opens it immediately; clicking an unfaced sprite selects that terminal and opens its captured dialogue when the trainer arrives. Clicking a `…`, `?`, `!`, `♥`, `✓`, or `zZz` emote opens the box immediately without switching terminals. The sub-agent action bubble is separate.
- **Reading and choices:** `#hm-dialogue` reuses the full-width bottom `textWindow()` and paginates two lines at a time; a blinking `▼` marks more pages (static when animations are off). Click the text to focus or advance it. The final page offers right-aligned `REPLY` (opens the reply input without leaving Hidden mode) and `OPEN PANES` (switches to Split and focuses that terminal). While the box holds focus, `↑`/`↓` move the `▶` cursor, `A`/`Enter`/`Space` advance or confirm, and `B`/`Esc` close it.
- **New-shell greeting ([#94](https://github.com/rbobillot/herdrmon/issues/94)):** In visible Hidden and Split modes, a new shell in the active space says “Hello! What can I do for you?” with the same two choices. Once its machine is baselined, a batch picks the focused newcomer or the last one in that space. The greeting waits for the townsperson to land and the trainer to stand still (immediate with reduced motion), and never interrupts a conversation or pending talk. The trainer and newcomer visually turn to each other when both are on the map without changing selection or sprite-click behavior. Below 210 px in Split, the choice menu sits alongside the text when width allows; narrow layouts use tighter stacked boxes.
- **Passive dismissal:** The box does not take focus. An outside press passes through. With the optional [host input counter](../compat/terminal-input.md), even echo-off typing before the NPC lands suppresses the greeting. Stock Herdr 0.1.20 instead checks for visible prompt changes, starting at discovery; silent keystrokes are not observable. A working shell or agent conversion, focus moving to a third terminal, `herdrmon.reply`, or six seconds of display also dismiss it. Clicking the text engages the box and stops the input watch and expiry; `Esc` then returns focus to the prior terminal. See [State & Invariants](state-and-invariants.md).
- **Agent speech and status:** `World.pollSpeech()` reads up to 160 lines per non-idle agent every `2.5 s` in visible Hidden mode (max four concurrent). `extractLastAgentMessage()` in `speech.js` strips TUI footers, spinners and tool blocks. A working agent with speech has a small `…` emote. `World` preserves terminal `rawStatus` and the selected text in the dialogue snapshot so `REPLY` can send with `--force` even after a blocked alert is acknowledged.
- **Shell command tracking:** `Reply` captures a 40-line baseline, tags supported idle shells for exit codes, and records the run in `herdrmon.shellRuns`. `World.pollShells()` polls `hc get` and up to 80 terminal lines every `450 ms` while the tracked command runs in visible Hidden mode. `extractShellCommandResult()` strips the tag. Dialogue shows the captured command/output with `Running command…`, `✓ exit 0`, `✕ exit N`, or `Done` when the exit code is unavailable; an idle shell without an outcome says `<PROG> is ready.`

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Model & Cast](model-and-cast.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
