# Overworld & Weather

`mods/herdrmon/world.js` renders the active space's Hoenn town map, places every agent Pokémon, sub-agent, wild encounter, townsperson, and the player trainer on verified walkable blocks, observes task completions for leveling, and renders region-wide weather.

## Overworld Rules (Pokémon Game Logic Baseline)

These core rules govern the overworld and are kept consistent across enhancements (see also [DESIGN.md](../../DESIGN.md) and [issue #18](https://github.com/rbobillot/herdrmon/issues/18)):

1. **Agents & sub-agents are Pokémon alone:** Agents and sub-agents appear on the map as Pokémon without per-agent random trainers. Plain shells remain townsfolk.
2. **One player trainer (`Brendan` / `May`):** Only one human player trainer (gender chosen in **Herdrmon ▾ → Trainer**) represents the user. Their outfit color (`red` / `green` / `blue`) follows the focused agent Pokémon's type (`fire` → Red, `grass` → Green, `water` → Blue; other types get a deterministic color plus type-colored Running Shoes). When visiting a townsperson, the trainer keeps their current outfit/shoes (defaulting to Emerald `green`).
3. **Instant terminal switch, animated Run / Fly:** Switching focus updates the terminal and map immediately while `World` animates the trainer's travel: BFS running along walkable tiles in the same town/road, or Gen 3 Fly (`effects.fly_bird`) across towns — both to Pokémon and to townsfolk.
4. **Collision-free placement:** Every Pokémon, wild encounter + tall grass, sub-agent, townsperson, and trainer standing tile must sit on a verified walkable `town.walk` tile (never over buildings, bushes, trees, water, doors, or signs).

## Placement & Camera

- `place(list, town, seed, demo)` hashes each entity's address (`seed` uses `spaceId` for linked worktrees so worktrees stay distinct) into `town.walk` inside `town.town`, reserving verified walkable `town.walk` tiles for every agent Pokémon (and its adjacent `trainerSpot`, `wildSpot`, and BFS-collected `subSpots`) and every townsperson (and its adjacent `trainerSpot`), while keeping ≥3×2 spacing between anchors (≥4×3 in `demo`) so no Pokémon or townsperson ever collides with buildings, bushes, or signs.
- Camera centers on the focused person/target (`me`), clamping to map bounds and gliding with a `700 ms` `ease-out` transition on `left`/`top`.
- Ground entities (and the grounded player trainer) sort by `y` so lower sprites overlap upper ones cleanly; the Fly bird renders above ground entities during flights.

## Player Trainer (`Brendan` / `May`), Running & Gen 3 Fly

- **Single player trainer:** Agents appear as Pokémon alone on the map; a single player trainer (`herdrmon.trainerGender`, `"brendan"` or `"may"` in `Options`) travels to the focused agent Pokémon or focused townsperson (`shell`).
- **Type-colored outfits & Running Shoes:** Using `monTypes(species)` from `editions/pokedex.js` (`TYPES`, extracted from `species_info.h`), `playerLook()` dresses Brendan/May in `red` (Fire / `ruby_sapphire_*`), `green` (Grass / Emerald), or `blue` (Water / Sapphire). Non-elemental types pick a deterministic `red` / `green` / `blue` outfit paired with type-colored Running Shoes (`*_shoes_<type>`). When visiting a townsperson, Brendan/May keeps their last Pokémon-driven outfit/shoes (defaulting to Emerald `green` if none yet) and the townsperson turns to face them when greeted.
- **Same-town running vs. cross-town Fly:** Switching to another agent or townsperson in the same town runs a shortest-path `bfsPath()` over `walkSet` using the `*_run_*` sheets (`~125 ms/tile`, capped around 2s). Switching across towns (or disconnected tiles) snaps the terminal/map immediately and plays the Gen 3 Fly-In animation (`effects.fly_bird` swooping down from the upper-right, trainer hopping off onto `trainerSpot`, bird swooping away to the upper-left).

## Pokémon, Wild & Sub-agent Rendering

- **Working agent:** Partner Pokémon hops (`shouldHop` = `"fast"`, `260 ms` period); a wild Pokémon (`pick(X.wild, "${p.address}:${minute}")`) hops out of animated `tall_grass` on its verified `wildSpot`. If `isShiny("wild:" + wildKey, shinyOdds())` is true, the wild sprite uses its shiny variant and `shinySparkle()`.
- **Blocked agent:** `!` (`exclamation`) bobs above the Pokémon; partner hops (`540 ms`) when focused; `observe()` queues `"<SPECIES> is waiting for your command…"`.
- **Done agent:** `♥` (`heart`) and `sparkle` frames `2↔3` render on the Pokémon; `observe()` increments `herdrmon.levels` on `working → done | idle` and queues level-up + evolution messages (`MSG_MS = 5000`, capped to 4 messages).
- **Idle agent:** Static Pokémon + `zZz`; plain shells render as townsfolk walkers.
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
