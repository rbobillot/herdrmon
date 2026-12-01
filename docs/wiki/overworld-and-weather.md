# Overworld & Weather

`mods/herdrmon/world.js` renders the active space's Hoenn town map, places every trainer/partner/sub-agent/townsperson on walkable blocks, observes task completions for leveling, and renders region-wide weather.

## Placement & Camera

- `place(list, town, seed, demo)` hashes each person's address (`seed` uses `spaceId` for linked worktrees so worktrees stay distinct) into `town.walk` inside `town.town`, spacing people ≥3×2 blocks apart (≥4×3 in `demo`).
- Camera centers on the focused person (`me`), clamping to map bounds and gliding with a `700 ms` `ease-out` transition on `left`/`top`.
- Entities sort by `y` so lower sprites overlap upper ones cleanly.

## Trainer, Partner, Wild & Sub-agent Rendering

- **Working agent:** Trainer faces `right` and walks in place; partner hops (`shouldHop` = `"fast"`, `260 ms` period); a wild Pokémon (`pick(X.wild, "${p.address}:${minute}")`) hops out of animated `tall_grass`. If `isShiny("wild:" + wildKey, shinyOdds())` is true, the wild sprite uses its shiny variant and `shinySparkle()`.
- **Blocked agent:** `!` (`exclamation`) bobs above the partner; partner hops (`540 ms`) when focused; `observe()` queues `"<SPECIES> is waiting for your command…"`.
- **Done agent:** `♥` (`heart`) and `sparkle` frames `2↔3` render on the partner; `observe()` increments `herdrmon.levels` on `working → done | idle` and queues level-up + evolution messages (`MSG_MS = 5000`, capped to 4 messages).
- **Idle agent:** Static trainer + partner + `zZz`.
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
