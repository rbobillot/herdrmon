# Overworld & Weather

`mods/herdrmon/world.js` renders the active space's Hoenn town map, places every agent Pokémon, sub-agent, wild encounter, townsperson, and the player trainer on verified walkable blocks, observes task completions for leveling, and renders region-wide weather.

## Overworld Rules (Pokémon Game Logic Baseline)

These core rules govern the overworld and are kept consistent across enhancements (see also [DESIGN.md](../../DESIGN.md) and [issue #18](https://github.com/rbobillot/herdrmon/issues/18)):

1. **Agents & sub-agents are Pokémon alone:** Agents and sub-agents appear on the map as Pokémon without per-agent random trainers. Plain shells remain townsfolk.
2. **One player trainer (`Brendan` / `May`):** Only one human player trainer (gender and `Green` / `Red` / `Blue` outfit color chosen in **Herdrmon ▾ → Trainer / Trainer color**) represents the user.
3. **Instant terminal switch, animated Run / Fly:** Switching focus updates the terminal and map immediately while `World` animates the trainer's travel: BFS running along walkable tiles in the same town/road, or Gen 3 Fly (`effects.fly_bird`) across towns — both to Pokémon and to townsfolk.
4. **Collision-free placement:** Every Pokémon, wild encounter + tall grass, sub-agent, townsperson, and trainer standing tile must sit on a verified walkable `town.walk` tile (never over buildings, bushes, trees, water, doors, or signs).

## Placement & Camera

- `place(list, town, seed, demo)` hashes each entity's address (`seed` uses `spaceId` for linked worktrees so worktrees stay distinct) into `town.walk` inside `town.town`, reserving verified walkable `town.walk` tiles for every agent Pokémon (and its adjacent `trainerSpot`, `wildSpot`, and BFS-collected `subSpots`) and every townsperson (and its adjacent `trainerSpot`), while keeping ≥3×2 spacing between anchors (≥4×3 in `demo`) so no Pokémon or townsperson ever collides with buildings, bushes, or signs.
- Camera centers on the focused person/target (`me`), clamping to map bounds and gliding with a `700 ms` `ease-out` transition on `left`/`top`.
- Ground entities (and the grounded player trainer) sort by `y` so lower sprites overlap upper ones cleanly; the Fly bird renders above ground entities during flights.

## Player Trainer (`Brendan` / `May`), Running & Gen 3 Fly

- **Single player trainer:** Agents appear as Pokémon alone on the map; a single player trainer (`herdrmon.trainerGender`, `"brendan"` or `"may"` in `Options`) travels to the focused agent Pokémon or focused townsperson (`shell`).
- **Outfit color (`Green` / `Red` / `Blue`):** `playerLook()` dresses Brendan/May in the user's chosen `herdrmon.trainerColor` (`"green"`, `"red"`, or `"blue"`, default `"green"`, pickable in **Herdrmon ▾ → Trainer color**). When visiting a townsperson, the townsperson turns to face them when greeted.
- **Same-town running vs. cross-town Fly:** Switching to another agent or townsperson in the same town runs a shortest-path `bfsPath()` over `walkSet` (preferring paths around `entityTiles` occupied by other Pokémon and townsfolk, falling back to plain `walkSet` if a chokepoint is blocked) using the `*_run_*` sheets (`~125 ms/tile`, capped around 2s). Because `town.walk` excludes `ltype === 0` Layer-1 foreground overhangs (roofs, tree tops, bushes, behind-signs) and disconnected water/cliff pockets, the trainer never walks over buildings, trees, signs, or water. Switching across towns (or disconnected tiles) snaps the terminal/map immediately and plays the Gen 3 Fly-In animation (`effects.fly_bird` swooping down from the upper-right, trainer hopping off onto `trainerSpot`, bird swooping away to the upper-left).

## Pokémon, Wild, Crashed KO & Sub-agent Rendering

- **Facing direction (`icon()` `face`):** Agent Pokémon and sub-agents face their wild Pokémon opponent when `working` (and the wild Pokémon faces back toward the partner), or else face the player trainer (`Brendan`/`May` when grounded, else `trainerSpot`).
- **Working agent:** `tryAgentAnchor()` places `wildSpot` first with horizontal battle-lane preference (`[±2, 0]` with an unobstructed midpoint tile, falling back to `[±1, 0]`, diagonals, and vertical tiles), and computes separate idle (`trainerSpot`, always preferring the same horizontal row `[±1, 0]` like townsfolk) and fighting (`battleTrainerSpot`, horizontal behind the Pokémon when open, stepping above `[0, -1]` only when left and right are blocked by walls/battle) trainer spots so Brendan/May runs between them when battles start and finish. The partner Pokémon hops (`shouldHop` = `"fast"`, `260 ms` period) and renders the exact same deterministic type attack (`pickAttack()` + `renderAttack()` at `1.6×–1.9×` scale with `#303030` outline, `minSize: 7`, `minOpacity: 0.4`, horizontal mirroring or vertical transposition) aimed at the fast-hopping wild Pokémon (`pick(X.wild, "${p.address}:${minute}")`) in animated `tall_grass`, plus a pulsing impact cross-flash on the opponent. If `isShiny("wild:" + wildKey, shinyOdds())` is true, the wild sprite uses its shiny variant and `shinySparkle()`.
- **Blocked agent:** `!` (`exclamation`) bobs above the Pokémon; partner hops (`540 ms`) when focused; `observe()` queues `"<SPECIES> is waiting for your command…"`.
- **Done agent:** `♥` (`heart`) and `sparkle` frames `2↔3` render on the Pokémon; `observe()` increments `herdrmon.levels` on `working → done | idle` and queues level-up + evolution messages (`MSG_MS = 5000`, capped to 4 messages).
- **Idle agent:** Static Pokémon + floating/fading `zZz` (synced with the left-panel card); plain shells render as townsfolk walkers.
- **Crashed agent (`p.ko`):** When an agent session crashes back into a shell (`p.kind === "shell"` with `p.ko`), `place()` reserves an adjacent walkable `koSpot` beside the newcomer townsperson and renders the fainted partner Pokémon facing the townsperson with pulsing low opacity, circling `koStars()`, and a `KO` badge; `observe()` queues `"Oh no! <SPECIES> fainted!"` on transition.
- **Shinies:** Any shiny partner or sub-agent renders `shinySparkle(X, id, anim)` at `(px - 2, py)` so it never collides with the `done` sparkle at `(px + 18*D, py + 4)`.

## Region-Wide Weather

Computed by `weather(list)` across **all** agents in every space:

- **Drought (`working >= 3`):** Amber tint + animated `groudon` in the top-right.
- **Rain (`blocked >= 2`, takes precedence over drought):** Blue tint + falling rain drops + animated `kyogre` in the bottom-right.
- **Rayquaza flyover (`this.ray`):** Triggered automatically when `wasBusy && !busy && blocked === 0`, or manually via `herdrmon.rayquaza`. Overlays a dark sky (`#06101c68`) and glides `front(X, "rayquaza", 64 * D)` across the sky in `6500 ms` while queuing `"RAYQUAZA flew across the sky. The weather cleared!"`.

## Animation Gating (`kit.js`)

`animOn("world")` requires all three: `shared("herdrmon.animations") !== false`, `window()?.visible !== false`, and `blockShown("world")` (not hidden via `layout.toggle`). When false, sprites, rain, emotes, sparkles, and camera transitions render as static frames with zero running loops.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Model & Cast](model-and-cast.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
