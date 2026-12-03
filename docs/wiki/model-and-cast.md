# Model & Cast

`mods/herdrmon/model.js` turns live Herdr entities (`spaces()`, `agents()`, `panes()`, `terminals()`) into a single consistent cast so `Party`, `World`, `PaneHead`, `Bar`, and `TabsMenu` always agree.

## Mapping Rules

| Herdr Entity | Pokémon Concept | Details |
|---|---|---|
| Focused terminal (you) | Player Trainer (`Brendan` / `May`) | Single human trainer in `World`; `Options` uses Brendan/May sprite buttons and a Game color labeled Emerald/Ruby/Sapphire, persisted as sprite-compatible `herdrmon.trainerColor` values `green`/`red`/`blue` and applied to both outfit and chrome. Runs on one map, uses Gen 3 Fly between outdoor maps, and enters/exits interior scenes without Fly. |
| Space | Town / Route | `towns()` delegates to `assignTowns()` (`spaces.js`); first-seen order across 12 towns, linked worktrees inherit main repo's town with `Route 101–134`. |
| Agent | Partner Pokémon (alone) | Appears alone on verified walkable tiles in `World` (no per-agent random trainer); species line comes from `partnerOf()` (`shared("herdrmon.partners")` override or `X.partners[key]`), with types baked into `editions/pokedex.js` (`TYPES` / `monTypes()`). |
| Sub-agent (`t.parent`) | Party Pokémon | Up to 8 shown on verified walkable neighbor tiles around the agent Pokémon in `World`; species picked from `X.party` via `hash(t.address)`. |
| Plain shell | Townsperson | Dressed by `jobOf()` (`X.jobs` regexes matching `program.key` / `name`: hiker, scientist, artist, fisherman, sailor, cameraman, nurse) or hashed from `X.townsfolk`; turns to face `Brendan` / `May` when visited. When an agent crashes back to a shell (detected via `revive.agent` label on `terminals()` or live `working`/`blocked → shell` transition in `_lastAgents`), `cast()` attaches `ko` (the fainted partner Pokémon, level, and shiny flag) to the shell entry. |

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
without changing the locally observed cast or persisted levels.

## Levels & Evolutions

- `START_LEVEL = 5`, persisted per terminal address in `shared("herdrmon.levels")`.
- Only `World.observe()` writes `herdrmon.levels` (preventing duplicate increments across roles) whenever an agent transitions `working → done | idle`.
- `speciesAt(line, lv)` walks `[base, lv1, evo1, lv2, evo2]` pairs so partners evolve automatically (and keep custom Pokémon overrides evolving if `entry.evolve` is set using `X.evolutions`).

## Shiny Pokémon (`mods/herdrmon/shiny.js`)

- `isShiny(key, odds = shinyOdds())` hashes `shiny:${key}` with FNV-1a (`SHINY_ODDS = 128`, overridable via `shared("herdrmon.shinyOdds")`; `<= 0` disables, `1` forces all shiny).
- Keyed on `a.address` for agents (`!partner.customFile && isShiny(a.address, odds)`), so shiny status persists across levels and evolutions.
- Keyed on `t.address` for sub-agents, and `wild:${wildKey}` (`${p.address}:${Math.floor(Date.now() / 60000)}`) for wild encounters in tall grass (`World`).
- UI indicators: shiny `iconShiny` / `frontShiny` sprites, gold `★` on `TEAM` cards, tooltips, `tabMeta`, and `PaneHead`, plus twinkling `shinySparkle()` in `World`.

## Tab Metadata & Townsfolk Readout

- `tabMeta(t, i, list, ps)` computes tab title (explicit `t.named` title, else agent `tabName`, else pane title/cwd), icon (`agent.svg`, `shell.svg`, `folder.svg`), highest-severity status dot (`blocked > working > done > idle`), `shortId`, `running` summary (with `★` for shinies), and multi-line hover tooltip.
- `cast()` attaches `shellBin` on shell entries so `Party.townsperson()` displays `running <bin>` or `idle · <bin>` plus rich tooltips.

## Demo Fixtures (`demo: true`)

- `demoCast(X)` and `demoSpaces(X)` provide realistic worktrees, PR states, split panes, statuses,
  and one shiny demo agent (`demo3`) without exposing any user spaces.
- `demo-scenes.js` validates the optional static `world` prop `demoScene` (`gym`, `center`,
  `house`, `arena`, or `legends`) and clones the base cast with the minimum production
  labels/statuses needed by `resolveScene()`. Arena uses three grouped challengers across
  focused/opposing roots plus an optional arbitrator; Legends uses two challengers plus one
  arbitrator.
- `_demoCastCache` is keyed by edition and normalized scene, so switching temporary screenshot
  layouts cannot alias the normal town fixture or another scene. Unknown values fall back to town.
  Scene variants never read or write terminal labels.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Spaces, Git & PRs](spaces-git-and-prs.md)
- [Art & Music Pipeline](art-and-music-pipeline.md)
