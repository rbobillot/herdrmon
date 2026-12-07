# Herdrmon: design

One rule keeps everything consistent: **Herdr's model maps onto a Pokémon game's model, one
level each.** No Herdr concept gets two meanings, so new features always know where to go.

| Herdr | Pokémon | Why |
|---|---|---|
| machine | region (Hoenn, Johto, Kanto…) | the biggest place you can travel to |
| space | town / city | a place where work happens; first space seen gets the first free town, and keeps it |
| tab | a building or route of that town (future) | today: the tab name is the focused Pokémon's or townsperson's nameplate |
| focused terminal (you) | **player trainer (`Brendan` or `May`)** | you are the single trainer on the map (gender + `Emerald` / `Ruby` / `Sapphire` outfit-and-chrome palette chosen in `Herdrmon ▾` settings), running inside a town or using Gen 3 Fly between towns |
| agent (terminal reporting a status) | **partner Pokémon (alone)** | the model/program lives on the map as its Pokémon on a walkable tile (no random per-agent trainer) |
| program of an agent | partner species (a starter line) | Claude = Charmander line, Codex = Mudkip line, Cursor = Treecko line, OpenCode = Squirtle line, Antigravity = Bulbasaur line… |
| finished task (working → done/idle) | +1 level, from Lv. 5; evolutions at the game's levels | long sessions *visibly grow up* |
| sub-agent (`terminals()[].parent`) | another Pokémon of that party, sent out | an orchestrator stands with its team on walkable neighbor tiles around it |
| plain shell | townsperson, dressed for what runs in it | hiker = build, scientist = tests, artist = editor, fisherman = logs, sailor = docker/ssh, nurse = any `doctor`; flies in/out via Gen 3 Fly, faces Brendan/May when visited, and shows head-level job bubbles (`...` working, green `✓` success, `!` failure, none when idle) |
| explicit terminal activity / scene label | route or building scene | `terminals()[].labels` (`herdrmon.activity` / `herdrmon.scene`) selects one of the baked Route 117, Gym, Center, Rest House, Lab, Mart, Arena, or Sootopolis maps without changing the space→town assignment |
| Files / Changes utility | BAG / POKéNAV | one hidden side panel remembered per space; both are Herdr's keep-alive mods, with default-off top-bar shortcuts that can be enabled independently |
| settled tab (`tab.settle`) | partner recalled into its Poké Ball | explicitly put away, still alive; merely looking at a different tab leaves its Pokémon out |
| all agents together | the region's weather | see legendaries |

## Agent status → what the game already has for it

| Status | Overworld | Party screen / pane header |
|---|---|---|
| working | partner Pokémon hops at a wild Pokémon out of the tall grass (on adjacent walkable tiles) | partner hops fast |
| blocked | the `!` emote bobs over the Pokémon's head; message box: "CHARMANDER is waiting for your command…" | **PAR** (paralysed: it can't move) |
| done | `♥` and sparkles; "CHARMANDER grew to Lv. 17!" (and the evolution message when it evolves) | **LV↑** |
| idle | Pokémon asleep (`zZz`) | **SLP** |

## Legendaries (they're essential)

Weather is global, computed from every agent at once, so it reads as "how is my whole herd":

- **Groudon — drought** when 3+ agents work at once: harsh sunlight over the map, Groudon in the corner.
- **Kyogre — heavy rain** when 2+ agents wait on you: rain, Kyogre surfacing.
- **Rayquaza — the skies clear**: Rayquaza flies over eligible town and Sanctuary skies on a
  random 20–60-minute visible-time interval. It briefly clears the displayed weather (Air Lock),
  can be shiny, and can be summoned manually or after work with an opt-in setting.

In the explicit Sootopolis Legends scene, Groudon uses Emerald's isolated-rock event coordinate,
Kyogre and the surfing trainer use validated water anchors under rain, and airborne Rayquaza
appears only for the later intervention phase. Ordinary placement remains land-only.

## Ideas that fit the mapping (roadmap)

Each needs a signal; the ones marked *hook* need the optional activity integration (a Claude Code
hook / OpenCode plugin writing `~/.local/state/herdrmon/<terminal>.json`, like World of Codecraft's).

1. **Activity scenes**: the generic resolver and eight baked maps accept explicit
   `hc label <terminal> herdrmon.scene=gym` / `herdrmon.activity=research` signals (with specific
   title/name words as fallback), while ordinary statuses stay in town. Gym, Center, Rest House,
   Arena, and Legends use edition-compiled, collision-safe choreography; working sub-agents have
   distinct reserved wild targets and independent attacks. Future mechanics:
   reading/searching = walking through tall grass; editing = battle
   turns (each successful edit is a hit, 4 hits and the wild Pokémon faints, a ball wobbles: caught);
   failed tools = it hits back (HP drops; a streak gives **PSN/BRN**); the current Center machine
   cues compaction/recovery/failure visually, while persistent HP/PP restoration remains future work;
   `git commit` = "SAVING… DON'T TURN OFF THE POWER."; `git push` = a Wingull/Pelipper flies the mail away.
2. **Gyms**: test/CI/review signals select the baked Gym scene, where the focused partner and the
   single player trainer face the town's Gym Leader (Roxanne fallback). Still to add: pass = a badge
   (the top bar shows the 8 badges, earned per day), fail = "TORCHIC fainted!" and a walk to the Pokémon Center.
   Working sub-agents named like reviewers/challengers or arbiters feed the same conservative
   grouped-interaction cardinality rules as explicit labels.
3. **Pokémon & townsfolk interacting** (*hook*): explicit challenge/arbitrate groups select
   Arena/Legends maps and co-render every grouped challenger, optional neutral arbitrators, one
   focused-side player trainer, or the identity-preserving Groudon/Kyogre/Rayquaza standoff.
   An agent sending to another (`hc send`) = both
   Pokémon face each other with a speech bubble (and the message box shows the first line).
4. **Roaming & travel**: Brendan/May runs along walkable tiles within a town and uses Gen 3 Fly
   across outdoor maps. Interior transitions briefly fade, then run from a baked doorway entrance
   to the target. Explicit idle/rest/sleep uses a real baked bedroom where the focused partner
   rests and idle sub-agents alternate deterministic collision-safe rest/roam paths; generic idle
   remains in town. Broader townsperson wandering remains future work.
5. **Bill's PC**: settled tabs' agents in boxes (Box = space), with the box wallpapers.
6. **START menu** overlay (ctrl-shift-enter): POKéDEX (every agent you ever ran: `knownAgents()`), POKéMON,
   BAG, POKéNAV (spaces), *your name* (stats: tasks today, badges), SAVE, OPTION (frame type, text speed = animations on/off).
7. **Summary screen** on double-click: the front sprite, nature (from the address hash), the trainer ID,
   "met at Lv. 5 in LITTLEROOT TOWN" (when the agent started).
8. **Routes between towns** for spaces 13+ (Route 101…), and the whole region as an immersive mode.
9. **The Emerald font**, built into a TTF from the decomp's bitmap font by the build script.

## Editions

One repo, one mod, one engine; an **edition** is a data file (`mods/herdrmon/editions/<key>.js`:
towns, partner lines, trainer classes, wild pool, legendaries) plus a build description
(`tools/editions/<key>.mjs`: where its art is in that game's pret decompilation) and a layout
(`layouts/Herdrmon-<Edition>.json`, passing `props.edition`).

| Edition | Decomp | Legendary weather |
|---|---|---|
| Emerald | pret/pokeemerald | Groudon / Kyogre / Rayquaza |
| Ruby / Sapphire | pret/pokeruby | Groudon or Kyogre only (no Rayquaza event) |
| FireRed / LeafGreen | pret/pokefirered | Moltres / Articuno / Zapdos? Mewtwo |
| Crystal / Gold / Silver | pret/pokecrystal, pokegold | Ho-Oh / Lugia / Suicune |
| Red / Blue / Yellow | pret/pokered, pokeyellow | Mewtwo (and Pikachu following you in Yellow) |

The engine assumes GBA-sized art (16×32 overworld sprites, 16-px metatiles, 32×32 icons). The Gen 1/2
decomps use 2bpp tiles and different map formats: the build script grows a reader per format,
the mod stays the same.

### Why one repo

- The engine (roles, model, art pipeline) is 90% of the code; separate repos would fork it.
- Herdr's gallery accepts several layouts per repo ("one folder each if there are several").
- Users install one mod and switch editions with Herdr's layout picker or `layout.switch`; levels
  and town assignments are shared state, so your Torchic keeps its level when you switch to
  Crystal… where it shows as Cyndaquil at the same level. The cast is consistent across editions
  by design.

## Runtime assets and promotional imagery

The repo does not track a reusable runtime Pokémon art pack, soundtrack, ROM, or BIOS.
`tools/build-art.mjs` fetches a pinned decompilation revision (sparse) and bakes runtime art on the
user's machine. Promotional screenshots and GIFs do depict the fan layout with locally generated
game-derived art. Code is MIT; third-party names and artwork are not, Pokémon is © Nintendo /
Creatures / GAME FREAK, and this is an unaffiliated fan project. See [`NOTICE.md`](NOTICE.md).
