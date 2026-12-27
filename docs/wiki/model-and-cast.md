# Model & Cast

`mods/herdrmon/model.js` turns live Herdr entities (`spaces()`, `agents()`, `panes()`, `terminals()`) into a single consistent cast so `Party`, `World`, `PaneHead`, `Bar`, and `TabsMenu` always agree.

## Mapping Rules

| Herdr Entity | Pokémon Concept | Details |
|---|---|---|
| Focused terminal (you) | Player Trainer (`Brendan` / `May`) | Single human trainer in `World`; `Options` uses Brendan/May sprite buttons and a Game color labeled Emerald/Ruby/Sapphire, persisted as sprite-compatible `herdrmon.trainerColor` values `green`/`red`/`blue` and applied to both outfit and chrome. Runs on one map, uses Gen 3 Fly between outdoor maps, and enters/exits interior scenes without Fly. |
| Space | Town / Route | `towns()` delegates to `assignTowns()` (`spaces.js`); first-seen order across 12 towns, linked worktrees inherit main repo's town with `Route 101–134`. |
| Agent | Partner Pokémon | Appears alone on land, swims if Water-type, or rides on a Surf stack. Species line comes from `partnerOf()` (`shared("herdrmon.partners")` override or `X.partners[key]`); `isWaterMon()` in `editions/pokedex.js` recognizes only own entries of `TYPES`, and custom uploads are never assumed to swim. |
| Sub-agent (`t.parent` or hook) | Party Pokémon | Up to 8 shown on verified nearby tiles in `World` (and as compact interactive rows beneath the parent card in `TEAM`). Water-type subs may use `surf`; others remain dry. `mergeParentSubagents()` combines `hc run` child terminals (`kind: "terminal"`) with hook records (`kind: "hook"`, kept for `SUBAGENT_DONE_TTL_MS = 15000` after finishing). Species is picked from `X.party` via `hash(id)`. |
| Plain shell | Townsperson | Dressed by `jobOf()` (`X.jobs` regexes matching `program.key` / `name`: hiker, scientist, artist, fisherman, sailor, cameraman, nurse) or hashed from `X.townsfolk`; turns to face `Brendan` / `May` when visited. Only the core's `revive.agent` marker attaches a fainted partner (`ko`) to a shell. A working agent can return to a shell on a normal exit or suspend, so that transition alone plays a recall, not a KO. |

## Activity Metadata

`cast()` indexes `terminals()` by address and copies only string-valued `herdrmon.*` labels (capped
at 128 characters) onto agent, sub-agent, and shell entries. It also preserves explicit tab/pane
names and cleaned terminal titles (`tabName`, `paneName`, `title`) so `scenes.js` can prefer
`herdrmon.scene`, `herdrmon.activity`, and `herdrmon.interaction` while using names/titles as a
specific-word fallback. Set an explicit location with
`hc label <terminal> herdrmon.scene=gym`; generic status values alone do not move an agent out of
its assigned town. `herdrmon.activity=idle|rest|sleep` explicitly selects the baked Rest House,
while an ordinary idle status or a title containing only `idle` remains in town. Scene participant
binding preserves each actor's terminal address, parent/root address, source (`agent` or `sub`),
interaction role, group, and space so Arena/Legends can co-render identities from the regional cast
without changing the locally observed cast or persisted levels. `interactions.js` keeps the
nested actor and its `rootAddress` when a kept terminal temporarily appears in both `regionCast`
and `parent.subs`, merging labels from the standalone row. The visible anchor is looked up
separately: an unplaced child never inherits its parent's tile. Actions and Poké Ball effects
use `person.address` and `subParent`, not a generated sprite ID.

Agent entries keep `rawStatus` from Herdr alongside the acknowledged `status` used for map and
sidebar indicators. Dialogue snapshots use `rawStatus` when a blocked prompt needs `hc send --force`.
World also uses it for task completion: acknowledging a blocked prompt is not a level-up.
Before the first status report, a recognized foreground agent is cast as idle, not as a townsperson.
Finishing a turn changes the emote and possibly the level, not field presence.
`tabSettled` comes from the actual tab, never from focus; an explicit terminal `state: "finished"`
is different from turn `status: "done"`. Recalled entries remain available in TEAM and inspectors.
Hook children have their own background/finish signals, including a `finishedAt` on error.

## Levels & Evolutions

- `START_LEVEL = 5`, persisted per terminal address in `shared("herdrmon.levels")`.
- Only `Bar.observeLevels()` writes `herdrmon.levels` (preventing duplicate increments across roles) whenever an agent in any space transitions `working → done | idle`. It runs with the 250 ms roll reconciliation, because Bar stays mounted in Max panes and World does not. The rule is pure `awardLevels()` in `evolution.js`; `World.observe()` only announces new levels.
- Pure `evolution.js` owns `speciesAt(line, lv)` (re-exported by `model.js`) and detects threshold crossings in `[base, lv1, evo1, lv2, evo2]` lines. Picked Pokémon participate when their Sprites override sets `evolve`; uploaded custom sprites do not.
- The Sprites **Random** choice stores `{ kind: "random" }` for an agent key. `cast()` passes each terminal address to `partnerOf()`, which picks a first-stage line with `firstStages()` / `randomLine()` (FNV-1a over `partner:<address>`), so a session keeps its Pokémon and still evolves. `EVOLUTIONS` keeps one branch per Pokémon, so `BRANCH_EVOLUTIONS` in `pokedex.js` lists the other evolved forms (Vaporeon, Slowking, …) that the pool must leave out. Without an address (the Sprites dialog), `partnerOf()` returns the default line.
- Bar publishes `herdrmon.evolving` **before** the earned level so the first `cast()` at the new level can keep the old visual. The cast validates the program's partner key and line, `from` at `fromLevel`, and `to` at the current level. `species` remains canonical for attacks and scene matching; `evoDisplay`, `visualSpecies`, and `displaySpecies` drive sprites and copy, including `tabMeta()`. All phases use the same address-based shiny roll.
- **Stop (B)** keeps the level and records a terminal-scoped Everstone (`evolveStopped` in `cast()`), so other sessions of the same program still evolve. Toggling Evolve, changing the matching partner, or resetting it in Sprites clears the relevant stopped and pending states.
- Team and pane headers render a compact flash-and-swap; World and Sanctuary use the full animation. Disabling animations settles the cast immediately; re-enabling does not replay interrupted tokens. See [Overworld evolutions](overworld-and-weather.md#overworld-evolutions).

## Emerald RNG & Shiny Pokémon

- `rng.js` implements Emerald's exact 32-bit LCG from seed `0x0`. `Bar` advances one frame per
  1/60 s since its boot plus each event draw; backward clock adjustments never replay frames.
  `method1()` draws the PID's low word first, then its high word. The stored frame is the
  coordinate just before those draws (`frame 0` gives `PID 0xE97E0000`). `frame()` and
  `randInt(n)` are available for later mechanics; placement and partner species selection
  still use stable hashes.
- `Bar` assigns one PID per `a:<address>` (live agent, terminal sub-agent, or KO) or
  `h:<parentAddress>:<subId>` (hook sub-agent). `model.js` resolves the actual space record before
  a draw and passes its `spaceKey` to children. `spaceKeyOf()` prefers Herdr's machine-qualified
  ID; absent one, it namespaces folder, name, or index by machine. The acquisition key determines
  the IDs even if a Pokémon moves. `shiny.js` derives a public TID from that key and a private
  SID from the key and per-install salt.
- A new PID takes one additional `next16()` draw for its `ball`, before Bar processes wild encounters.
  `ballOf()` reads it for standalone, nested and KO Pokémon; old entries derive it from their
  key and PID without sharing the shininess calculation or advancing RNG. This is the first
  field appearance's ball. `balls.js` mixes a returning actor's identity and appearance generation
  for subsequent weighted draws; these never advance Bar's RNG or change the Pokémon's PID.
- `shinyOf()` recomputes `(tid ^ sid ^ pidHi ^ pidLo) < shinyThreshold(odds)` without rerolling.
  Missing `herdrmon.shinyOdds` uses `1/128` (threshold `512`); Emerald uses `1/8192`
  (threshold `8`). Explicit `0` hides shinies but still records PIDs, and `1` makes all PID rolls
  shiny. Migrated hash results keep their original result when enabled; custom partner art does
  not use shiny variants. Open sub-agent inspectors evaluate rolls and odds live.
- In the active minute, `Bar` stores a separate PID and species draw for working agents and
  working sub-agents. `World` and `Sanctuary` share these entries and never draw during rendering.
  `wildEncounter()` indexes the unchanged land array by `draw16 % length` or selects one of the
  five ordered `waterWild.slots` by `draw16 % 100`. Both use the same existing PID for shininess;
  the target tile chooses the pool. Static demo encounters substitute a fixed hash for the draw
  without reading live roll data.
- **Herdrmon → Tools → Trainer Card** shows the current space's five-digit public ID and the
  latest frame/seed sample (refresh by clicking the card). `herdr-app do herdrmon.rng` reports
  the current coordinate in every pane mode. To time a new appearance, account for wall frames,
  other draws, and the next Bar scan (~250 ms). The card never exposes the SID or salt.
- UI indicators: shiny `iconShiny` / `frontShiny` sprites, gold `★` on `TEAM` cards, tooltips, `tabMeta`, and `PaneHead`, plus twinkling `shinySparkle()` in `World`.

## Tab Metadata & Townsfolk Readout

- `tabMeta(t, i, list, ps)` computes tab title (explicit `t.named` title, else agent `tabName`, else pane title/cwd), icon (`agent.svg`, `shell.svg`, `folder.svg`), highest-severity status dot (`blocked > working > done > idle`), `shortId`, `running` summary (with `★` for shinies), and multi-line hover tooltip.
- `cast()` attaches `shellBin` on shell entries so `Party.townsperson()` displays `running <bin>` or `idle · <bin>` plus rich tooltips.

## Demo Fixtures (`demo: true`)

- `demoCast(X)` and `demoSpaces(X)` provide realistic worktrees, PR states, split panes, statuses,
  and one shiny demo agent (`demo3`) without exposing any user spaces. In Petalburg, `demoTerrain`
  puts Codex's Mudkip in the water, Antigravity's Venusaur on a Surf stack, and `scratch` on a Swimmer sprite.
- `demo-scenes.js` validates the optional static `world` prop `demoScene` (`gym`, `center`,
  `house`, `arena`, or `legends`) and clones the base cast with the minimum production
  labels/statuses needed by `resolveScene()`. Arena uses `propose:demo`, two `challenge:demo`
  actors and (when present) one `arbitrate:demo` actor; Legends uses two challengers and
  one real arbiter.
- `_demoCastCache` is keyed by edition and normalized scene, so switching temporary screenshot
  layouts cannot alias the normal town fixture or another scene. Unknown values fall back to town.
  Scene variants never read or write terminal labels.

## Related Pages

- [Cursor CLI & Subagents](cursor-and-subagents.md)
- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
- [Pokémon Emerald Lore & Gameplay Mechanics](emerald-lore-and-mechanics.md)
- [Spaces, Git & PRs](spaces-git-and-prs.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
