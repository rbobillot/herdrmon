# Herdrmon

Pokémon-game layouts for [Herdr](https://herdr.dev). Your coding agents become trainers in a
real Pokémon town, drawn from the game's own maps, with their partner Pokémon at their side.
First edition: **Emerald** (Hoenn).

![Herdrmon: the party screen, a terminal in the game's text window and Petalburg City](preview.png)

## TL;DR — Install & Update

### Install

**With a Herdr agent:**

```text
Read ~/.config/herdr-app/AGENTS.md and every tracked file in https://github.com/rbobillot/herdrmon.
```

That one-line prompt delegates the permission disclosure, no-clobber preflight, bake/install,
check, and switch procedure to [`RECIPE.md`](RECIPE.md#watch-out).

**Or by hand** (Node and git needed):

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
node tools/install.mjs  # bakes the art (first time), copies layout, theme and mod into Herdr (or: tools/install.sh)
herdr-app check mods/herdrmon
herdr-app do layout.switch '{"name":"herdrmon"}'
```

On macOS, `cmd-shift-l` cycles layouts. You can also use Herdr's layout picker or
`herdr-app do layout.switch` on every platform. Art isn't shipped in the repo:
`tools/install.mjs` sparse-fetches a pinned `pret/pokeemerald` revision once, bakes the PNGs locally,
and installs them (macOS, Linux, and Windows). `tools/install.mjs` is also the intentional same-name
updater; a gallery installing agent must check first-install name conflicts before invoking it. Run
`node tools/install.mjs --permissions` for a no-side-effect access summary. Ask your agent to merge
[`KEYS.json`](KEYS.json) if you want the shortcuts.

### Update

Herdr doesn't auto-update gallery layouts (follow [Releases](https://github.com/rbobillot/herdrmon/releases)
for updates; levels, towns, pins, custom sprites, and music live in `shared.json` and
`~/.config/herdr-app/herdrmon/` / `%APPDATA%\herdr-app\herdrmon\`, so updates keep everything).

**With a Herdr agent:**

```text
Update the Herdrmon layout from https://github.com/rbobillot/herdrmon. It is the same layout, theme and mod: run node tools/install.mjs again to overwrite them instead of adding renamed copies. If my keys.json has the old layout:Herdrmon-Emerald section but not layout:herdrmon, merge the canonical section from KEYS.json without replacing unrelated bindings. Then switch to another layout and back, so the new mod loads.
```

**Or by hand:** `git pull && node tools/install.mjs` (add `--rebuild` to re-bake art), then switch
to `main` and back so Herdr reloads the updated mod:

```sh
herdr-app do layout.switch '{"name":"main"}' &&
  herdr-app do layout.switch '{"name":"herdrmon"}'
```

<details>
<summary>Uninstall &amp; permissions summary</summary>

- **Remove:** delete `layouts/herdrmon.json`, `layouts/herdrmon.svg`, the compatibility files `layouts/Herdrmon-Emerald.json` and `layouts/Herdrmon-Emerald.svg`, `themes/Herdrmon-Emerald.json`, and `mods/herdrmon/` from `~/.config/herdr-app/` (or `%APPDATA%\herdr-app\` on Windows), plus `herdrmon/bin/` and `herdrmon/saves/` if you installed the optional emulator.

| Capability | When and scope |
|---|---|
| Network | The installer fetches the pinned `github.com/pret/pokeemerald` source when managed art is absent/rebuilt. Runtime network is off by default; explicit `herdrmon.net=true` enables `gh pr view` and periodic non-interactive `git fetch` in detected local repositories. |
| Filesystem reads | Package files; Herdr terminal/space metadata; local repository metadata; an explicit `--decomp`, `--music`, or selected ROM/sprite path. Opening Files or Changes can leave Herdr's keep-alive panel scanners active after the panel is hidden. In `Hidden` panes mode, speech polling reads up to 160 terminal lines per agent and shell-result polling reads up to 80 lines per tracked shell command. Sanctuary uses the same bounded 160-line agent reads only while visible. Soundtrack discovery otherwise stays inside `<herdr-home>/herdrmon/music/`. |
| Filesystem writes | Same-name package targets `mods/herdrmon/`, canonical `layouts/herdrmon.json` / `layouts/herdrmon.svg`, and `themes/Herdrmon-Emerald.json`; existing compatibility `layouts/Herdrmon-Emerald.json` / `layouts/Herdrmon-Emerald.svg` are updated only when already installed, so fresh installs expose one layout. Generated `.cache/` and `mods/herdrmon/art/`; optional Cargo output under `tools/emulator/target/`; soundtrack indexes, sprites, saves, and the emulator binary live under `<herdr-home>/herdrmon/`. Destination symlinks in package target trees are rejected; unrelated layout/mod/theme names are retained. |
| Programs | Local `git` (`rev-parse`, `status`, optional fetch), opt-in `gh`, Node art/music tools, `hc`, platform audio players, and optional locked Cargo build / `herdrmon-emu`. Herdr's Changes panel can run write operations such as `git add -A` and `git commit` when its actions are clicked. No automatic `direnv` execution. |
| Herdr operations | The mod uses `exec`, `hc`, and documented `herdr-app do` commands for local status, playback, replies, panes/spaces, and layout switching. The updater prints—rather than automatically runs—the switch command, so headless installs remain supported. |
| Retention | Progress/configuration is in `shared.json`; git metadata cache is bounded; user music, sprites, ROM saves, and emulator binary remain under `<herdr-home>/herdrmon/` across updates. Sending `Reply…` to a shell records up to the preceding 40 terminal lines as `baseline` in shared `herdrmon.shellRuns`; completed entries currently age out only on later sends. `herdrmon.emuRecent` retains up to 10 absolute paths to recently launched ROMs. |

</details>

---

## Features

- **Spaces are Hoenn towns:** Littleroot, Oldale, Petalburg, Rustboro… drawn tile by tile from
  the game's map data, with linked git worktrees on `Route 101`–`134`, plus **Sootopolis City** as
  a crater-city **Fly** destination.
- **Agents are Pokémon + Brendan/May:** Claude Code (Charmander), Codex (Mudkip), Cursor (Treecko),
  OpenCode (Squirtle), Gemini (Bulbasaur), Copilot (Totodile), Amp (Cyndaquil), Pi (Torchic),
  Grok (Chikorita), plus other Gen 1–3 Pokémon stand on verified walkable town tiles. One player
  trainer (**Brendan** or **May**, selectable in **Herdrmon ▾**) uses the selected **Emerald**,
  **Ruby**, or **Sapphire** palette for both the outfit and Herdrmon chrome, runs along walkable
  tiles inside the same town, and uses the Gen 3 Fly animation when jumping between towns.
  Finishing tasks levels partners up and evolves them at game levels (e.g. Charmeleon at 16,
  Charizard at 36). Emerald's seed-zero RNG gives partners, sub-agents, and wild encounters
  shiny variants with `★` badges and sparkles. Odds default to 1-in-128; choose Emerald's
  1-in-8192 or Off in **Herdrmon ▾ → TOOLS**.
- **Custom sprites (`ctrl-shift-s`):** pick any Gen 1–3 Emerald Pokémon (#001–#386) or upload your
  own sprite image.
- **Pixel & UI typography (`ctrl-shift-t`):** Region title and pixel text default to
  **Silkscreen** (15 px and 13 px) while UI text defaults to **JetBrains Mono** (10 px); each
  target remains customizable.
- **Sub-agents & shells:** sub-agents follow their trainer; plain shells become townsfolk dressed
  for the running binary (`build`, `test`, `nvim`, `git`, `docker`, `doctor`…), arrive and leave
  via Gen 3 Fly, and show head-level status bubbles (`...` while running, green `✓` on success,
  `!` on failure, cleared once focused).
- **Send-out and recall:** a finished partner or sub-agent returns to the ball it arrived in,
  even while its terminal stays in Team. Resuming work sends it back onto the field. World and
  Sanctuary agree on who is out; with animations off you see the final state immediately.
- **Fleet conversations:** three or more linked participants stage in the Battle Arena, including
  three-way exchanges. Use the [sender hooks or pane-scoped native adapter](docs/wiki/cursor-and-subagents.md#confirmed-hc-send-deliveries)
  to show actual `hc send` deliveries. The pager keeps larger groups reachable.
- **New-shell greeting:** the welcome never takes focus. On stock Herdr 0.1.20 it dismisses when
  the prompt visibly changes, on an outside click, or after six seconds. Detecting silent input
  such as typing with echo off requires the optional [host input-counter patch](docs/compat/terminal-input.md).
- **Overworld-only mode (`ctrl-shift-h` / `ctrl-shift-z`):** switch `Panes` between `Hidden`,
  `Split`, and `Max`. With panes hidden, the town expands full-height with non-overlapping speech
  bubbles for agents and townsfolk, a **`Reply…`** popup (`ctrl-shift-e`), **`Open panes ▸`**
  to jump back to terminals, and live shell output with green/red exit-code status.
- **Pokémon states & legendary weather:** working battles wild Pokémon in tall grass; blocked
  pops `!` and **Needs you!**; done celebrates with `♥` and a level-up; idle sleeps (`zZz`).
  3+ working agents trigger Groudon's drought and 2+ blocked bring Kyogre's rain. Rayquaza flies
  over visible towns or the Sanctuary at random, about 1–2 times per visible hour, and can be
  shiny. Summon it with `ctrl-shift-r` or enable **TOOLS → Rayquaza after work** to also see it
  when the last agent finishes and nobody is blocked.
- **Party sidebar & top bar:** `TEAM` (with split-pane tab grouping), `TOWNSFOLK`, and `SPACES`
  (semantic git chips, PR Gym badges, worktree chevrons, pinned spaces, sorting by
  Manual/Recent/Name/Status, drag-reorder, context menu); top bar tabs with drag-to-reorder,
  adjacent `+` new-tab button, `Tabs (N) ▾` overflow, and the **Herdrmon ▾** settings menu.
- **Files & Changes (`ctrl-shift-1/2`):** open one remembered-per-space utility panel beside the
  terminal. Both top-bar shortcuts are hidden by default and can be enabled independently in
  **Herdrmon ▾**; the keyboard shortcuts keep working. Opening a panel restores `Split` panes
  when needed.
- **Activity scenes:** specific terminal titles or explicit `herdrmon.activity` /
  `herdrmon.scene` labels can move the focused Pokémon to baked Route 117, Gym, Pokémon Center,
  Rest House, Lab, Mart, Battle Arena, or Sootopolis scenes. Gym, Center, House, Arena, and Legends
  use collision-checked edition choreography for leaders, healing cues, rest/roam, grouped face-offs,
  and legendary arbitration. Generic `working` / `done` / `blocked` / `idle` states remain in the
  assigned town. Fly is reserved for outdoor map changes; interiors use a brief doorway fade and
  a short run from the baked entrance instead of flying indoors.   The Sootopolis standoff follows
  Emerald's event coordinates and sequence: Groudon fights from its rock island, Kyogre from the
  water, the trainer observes while surfing under heavy rain, then Rayquaza intervenes. You can
  also trigger the **Playable Sootopolis demo** any time from **Herdrmon ▾ → TOOLS** (with
  `Replay` / `Exit` controls) without changing live terminals, or Fly to **Sootopolis City** in
  the Town Map for an ambient clear-sky visit.
- **Town Map / Fly (`ctrl-shift-f`), Sanctuary (`ctrl-shift-v`) & soundtrack:** jump across towns on an interactive Hoenn
  map, click `N working` to open the **Pokémon Sanctuary** meadow showing every live agent across
  all spaces on the real baked Route 117 map (collision-safe multi-pasture paging, status filters,
  space/town grouping, keyboard navigation, battles, bubbles/actions, trainer camera, and regional
  weather), or pin it as a dedicated `Pokemons` space; play tracks from your own Emerald soundtrack
  MP3 inside **Herdrmon ▾**.
- **Optional GB / GBC / GBA emulator (`ctrl-shift-i`):** install with `--emulator` (pure Rust,
  no ROMs or BIOS shipped) to play your own `.gb`, `.gbc`, or `.gba` ROMs inside a draggable
  `Frame N` floating window or a tab, with crisp Kitty graphics, save states, rewind, speed
  control, and automatic soundtrack pause/resume.

![Activity scene demo: Gym Leader battle, Pokémon Center healing, Rest House, Battle Arena, and Legends arbitration](docs/scenes.gif)

![Full demo: Split mode, Files & Changes, Hidden panes and quick reply, settings, Sprites, Town Map, Sanctuary, Emulator, activity scenes, and Rayquaza](docs/demo.gif)

![Playable Sootopolis demo: Groudon on its rock island, Kyogre in the water, surfing trainer under heavy rain, and Rayquaza intervention](docs/sootopolis.png)

![Overworld-only mode (Hidden panes)](docs/overworld.png)

![Files and Changes utility panels](docs/panels.png)

![Pokémon Sanctuary meadow across all live agents and spaces](docs/sanctuary.png)

![Optional GB / GBC / GBA emulator launcher with recent ROMs and preferences](docs/emulator.png)

![Rayquaza crosses the sky over Petalburg, in text window frame 5](docs/rayquaza.gif)

![Customize any agent's Pokémon (Gen 1–3) or upload custom sprites](docs/sprites.png)

![Hoenn Town Map (Fly) with space status pins, worktrees, and Sootopolis City destination](docs/fly.png)

> Screenshots and the GIFs use the layout's built-in demo cast (`demo: true`), static scene
> fixtures, and an isolated temporary repository rather than real projects or terminal labels;
> `tools/screenshots.sh` retakes them in your Herdr window and restores your layout, selected
> space, panel state, and frame.
> See [DESIGN.md](DESIGN.md) for the full mapping, [RECIPE.md](RECIPE.md) for the layout brief,
> [docs/wiki/](docs/wiki/index.md) for codebase docs, and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

<details>
<summary>Controls — clicks, commands &amp; key bindings</summary>

### Clicks

| Where | Click | Does |
|---|---|---|
| Overworld actor | Pokémon or townsperson | selects the terminal; in `Hidden` mode, opens dialogue when the trainer faces the actor |
| Overworld emote | `…` or another status icon | opens bottom dialogue immediately in `Hidden` mode without switching terminals |
| Bottom dialogue | `▼` / `REPLY` / `OPEN PANES` | next page, quick reply, or Split mode on that terminal; when the box has focus, use `↑`/`↓`, `A`/`Enter`/`Space`, and `B`/`Esc` |
| Left column, `TEAM` / `TOWNSFOLK` | card / split tab header | focuses that agent, shell pane, or split tab |
| Left column, `SPACES` | `Fly` / `+ New` / row / PR chip / chevron / pin | opens Fly, creates space, selects space (or folds worktrees when already focused), opens PR, folds worktrees, unpins; right-click opens space menu; drag reorders in Manual sort |
| Left column header | `Fly` / `+ New` (when empty) | opens Fly or creates a new space |
| Left column sections | `TEAM` / `TOWNSFOLK` / `SPACES` | collapses or expands section |
| Top bar | map-name sign / tabs / `+` / `Tabs (N) ▾` / **N need(s) you!** / **N working** | opens Fly, switches/reorders/creates tabs, focuses & acknowledges blocked agent, opens Pokémon Sanctuary |
| Top bar | **Files** / **Changes** (when enabled in Herdrmon settings) | toggles the remembered utility panel for the current space (BAG / POKéNAV) |
| Top bar | **Herdrmon ▾** | opens **HERDRMON SETTINGS**, grouped into sprite-guided `LOOK` (trainer, Game color, sprites, fonts, frame), `WORK` (panes, sorting, top-bar panels, animations, network), `SOUND` (soundtrack and effects), and `TOOLS` (Trainer Card, shiny odds, Sootopolis demo, emulator, and keys) |
| Top bar | **Settings** | opens Herdr settings (`app.settings`) |
| Pane header | `▸` `▾` `□` `✕` | split right, split down, zoom, close |

### Commands & Keys

Run via `herdr-app do herdrmon.<command>`, or merge [`KEYS.json`](KEYS.json) into
`~/.config/herdr-app/keys.json` (scoped to canonical `layout:herdrmon`; the
`layout:Herdrmon-Emerald` compatibility scope carries the same bindings):

| Key | Command | Does |
|---|---|---|
| `ctrl-shift-p` | `herdrmon.play` | play / pause soundtrack (`herdrmon.stop` pauses) |
| `ctrl-shift-.` / `ctrl-shift-,` | `herdrmon.next` / `herdrmon.prev` | next / previous track |
| `ctrl-shift-m` | `herdrmon.tracks` | open full track list |
| `ctrl-shift-y` | `herdrmon.theme` | play shown town's theme |
| `ctrl-shift-up` / `ctrl-shift-down` | `herdrmon.volume_up` / `herdrmon.volume_down` | raise / lower volume (`ctrl-shift-0` for `herdrmon.mute`) |
| `ctrl-shift-f` | `herdrmon.fly` | open Hoenn Town Map (Fly) |
| `ctrl-shift-v` | `herdrmon.sanctuary` | open Pokémon Sanctuary (`herdrmon.sanctuary_space` toggles `Pokemons` space) |
| `ctrl-shift-l` | `herdrmon.tabs` | open current space's tabs list |
| `ctrl-shift-w` | `herdrmon.blocked` | jump to next waiting (`blocked`) agent |
| `ctrl-shift-e` | `herdrmon.reply` | open quick-reply popup for focused agent/shell |
| `ctrl-shift-h` | `herdrmon.overworld` | toggle overworld-only (`Hidden` ↔ `Split` panes) |
| `ctrl-shift-z` | `herdrmon.panes` | cycle `Panes` (`Split` → `Hidden` → `Max`) |
| `ctrl-shift-1` / `ctrl-shift-2` | `herdrmon.files` / `.changes` | toggle Files / Changes for this space |
| `ctrl-shift-j` / `ctrl-shift-b` | `layout.toggle` (`world` / `party`) | show / hide overworld or left panel |
| `ctrl-shift-g` | `herdrmon.options` | open Herdrmon settings menu (`herdrmon.options:look\|work\|sound\|tools` opens a specific tab) |
| `ctrl-shift-s` | `herdrmon.sprites` | open agent Pokémon & custom sprite picker |
| `ctrl-shift-t` | `herdrmon.fonts` | open Fonts & sizes customizer |
| `ctrl-shift-u` / `ctrl-shift-c` | `herdrmon.trainer` / `herdrmon.trainer_color` | toggle Brendan/May · cycle Emerald/Ruby/Sapphire trainer + chrome palette |
| `ctrl-shift-d` | `herdrmon.sort` | cycle space sort (`Manual` / `Recent` / `Name` / `Status`) |
| `ctrl-shift-a` | `herdrmon.animations` | toggle animations |
| `ctrl-shift-x` | `herdrmon.sfx` | toggle sound effects (`done` / `blocked`) |
| `ctrl-shift-n` | `herdrmon.net` | toggle PRs & git fetch |
| `ctrl-shift-o` | `herdrmon.frame` | cycle window frame (1–20) |
| — | `herdrmon.rng` | report the current space's public Trainer ID and live RNG frame/seed (also available from the Trainer Card) |
| `ctrl-shift-r` | `herdrmon.rayquaza` | summon Rayquaza's flyover (`herdrmon.sootopolis_demo` / `_stop` runs the Sootopolis demo) |
| `ctrl-shift-i` | `herdrmon.emulator` | open GB / GBC / GBA emulator launcher (`play_rom:<path>`, `emu_mute`, `emu_save`, `emu_load`, `emu_stop`) |
| `ctrl-shift-k` | `herdrmon.keys` | open the centered, category-grouped key bindings dialog |

Herdr's default layout-cycle shortcut is `cmd-shift-l` on macOS. On Linux and Windows it is
`ctrl-shift-l`, but merging this optional keymap overrides that chord while Herdrmon is active:
it opens the tabs list as shown above. `herdr-app do layout.switch` remains portable.

</details>

<details>
<summary>Activity and interaction scene labels</summary>

Herdrmon reads explicit labels from `terminals()[].labels`; terminal names/titles are only a
fallback for specific activity words. Set labels with Herdr Core:

```sh
hc label <terminal> herdrmon.scene=gym
hc label <terminal> herdrmon.activity=research
hc label <terminal> herdrmon.interaction=challenge:review-42
hc label <terminal> herdrmon.interaction=arbitrate:review-42
```

Supported explicit scenes are `town`, `route`, `gym`, `center`, `house`, `lab`, `mart`, `arena`,
and `legends` (`route` uses the Route 117 map). Explicit `idle`, `rest`, or `sleep` activity uses
the Rest House; an ordinary idle status or title stays in town. Exactly two challengers plus one
arbitrator select Legends; three or more challengers select Arena when the focused party owns a
challenger. Working sub-agents receive their own reserved wild target and attack lane, while
non-working party members do not attack.

To enter the Groudon/Kyogre Legends sequence, label three live terminals with one shared group,
then focus either challenger:

```sh
hc label <challenger-a> herdrmon.interaction=challenge:sootopolis
hc label <challenger-b> herdrmon.interaction=challenge:sootopolis
hc label <arbitrator>   herdrmon.interaction=arbitrate:sootopolis
```

</details>

<details>
<summary>Music — adding your soundtrack (single file, timestamps, or folder)</summary>

The repo doesn't ship copyrighted audio. With none indexed, the bar and **Herdrmon ▾** show
**No soundtrack: see README** (clicking it opens the setup card). Keep your audio and index inside
Herdr's Herdrmon data folder (`~/.config/herdr-app/herdrmon/music/` on macOS/Linux,
`%APPDATA%\herdr-app\herdrmon\music\` on Windows — right beside `herdrmon/sprites/`, so layout
updates preserve everything). Add your own in any of three ways, then switch away from Herdrmon
and back so the mod reloads:

1. **Full-soundtrack file (built-in Emerald tracklist):**
   - Matches the tracklist of [this Emerald soundtrack video](https://www.youtube.com/watch?v=iLd1OoCQNLs)
     (you can ask your agent to download the audio and timestamps into
     `~/.config/herdr-app/herdrmon/music/`).
   - Drop `*Emerald*Soundtrack*.mp3` (or `.m4a` / `.flac` / `.wav` / `.aiff`) into
     `herdrmon/music/`, or pass its path:
     ```sh
     node tools/install.mjs --music <file.mp3>
     ```
2. **Any long audio file + YouTube-chapter timestamps:**
   - Paste timestamps (`0:00 Title Screen`, `2:15 Littleroot Town`, `1:23:45 Credits`) into a file
     and pass `--tracks`, or save `<audio-basename>.tracks` right next to the audio file:
     ```sh
     node tools/install.mjs --music <audio-file> --tracks <timestamps.txt>
     ```
   - Works for any edition (`--edition <key>`) without touching `editions/*.js`. MP3s snap starts
     to preceding silence gaps; `.m4a`, `.wav`, `.aiff`, and `.flac` use exact timestamps.
3. **A folder of per-track files:**
   - Put individual tracks (`.mp3`, `.m4a`, `.wav`, `.aiff`, `.flac`) inside
     `herdrmon/music/` (or any folder) and run:
     ```sh
     node tools/install.mjs --music <folder/>
     ```
   - Matches files strictly by leading track number first (`001 Title Screen.mp3`), then
     unambiguously by name, and reports any unmatched files or missing tracks without guessing.

Playback runs in a hidden `herdr-core` terminal (`herdrmon-music`):
- **macOS:** built-in `afplay` / `AVAudioPlayer`
- **Linux:** `ffplay`, `mpv`, `cvlc`, or `mpg123`
- **Windows:** built-in PowerShell WPF `MediaPlayer` (`play.ps1`)

Leaving the layout stops playback.

</details>

<details>
<summary>Emulator (optional) — playing GB / GBC / GBA ROMs inside Herdrmon</summary>

Herdrmon includes an optional pure-Rust emulator (`tools/emulator/`, powered by MIT-licensed
`termboy-core`, `termboy-gb`, and `termboy-gba` with built-in HLE GBA BIOS). No ROMs or BIOS files
are shipped.

1. **Build & install** (requires [Rust / Cargo](https://rustup.rs); omitted by default so normal
   layout installs stay Node-only):
   ```sh
   sh tools/install.sh --emulator
   # or: node tools/install.mjs --emulator
   ```
   This builds `herdrmon-emu` in release mode and installs it to `<herdr-home>/herdrmon/bin/herdrmon-emu`.
2. **Launch a ROM:** open **Herdrmon ▾ → Play ROM…** (or press `ctrl-shift-i` / run
   `herdr-app do herdrmon.emulator`), pick a `.gb`, `.gbc`, or `.gba` file, and choose **Window**
   (floating `Frame N` window with `Save`, `Load`, speed, mute, `Keys`, and `⧉ Tab`) or **Tab**
   (pane header with `⧉ Win` and zoom). **Window** mode starts focused so keyboard controls work
   immediately, hides terminal panes and pauses overworld animations while playing, and yields focus
   whenever you click away to work on an agent while the game keeps running in the background.
   Battery saves (`.sav`), save states (`.ss0`–`.ss9`), screenshots, and clips are stored solely
   under `<herdr-home>/herdrmon/saves/`.
3. **Controls:** D-Pad `Arrows`, A `X`, B `Z`, Start `Enter`, Select `Tab`, L/R `A`/`S` (customizable
   or swappable in the launcher and via `herdrmon.emu_<btn>` entries in `keys.json`), Save/Load
   `1`–`0` / `Shift+1`–`0`, Speed `+`/`−`, Mute `M`, Rewind `Backspace`, Pause menu `Esc`. When
   unmuted, any playing Herdrmon soundtrack automatically pauses and resumes when the emulator stops.

</details>

<details>
<summary>Under the hood — art pipeline &amp; shared state</summary>

- **Art baking:** `tools/build-art.mjs` (Node, zero dependencies) sparse-fetches
  [pret/pokeemerald](https://github.com/pret/pokeemerald) at the audited revision in
  `tools/editions/emerald.mjs` into `.cache/` and bakes town maps,
  walkable grids, overworld sheets, party/battle sprites, 20 window frames, and field effects.
- **State in `shared.json` &amp; Herdr home:** `herdrmon.levels`, `herdrmon.partners`, `herdrmon.towns`,
  `herdrmon.shut`, `herdrmon.pinned`, `herdrmon.sort`, `herdrmon.recent`, `herdrmon.net`,
  `herdrmon.frame`, `herdrmon.animations`, `herdrmon.shinyOdds`, `herdrmon.rolls` (saved PIDs),
  `herdrmon.rngReport` (latest public sample), `herdrmon.music`,
  `herdrmon.panelShortcuts` (default-off Files/Changes top-bar controls),
  `herdrmon.flyDestination` (transient Sootopolis Fly visit), `herdrmon.sootopolisDemo` (playable Sootopolis demo trigger),
  `herdrmon.shellRuns` (including an up-to-40-line shell baseline until a later send ages it out), and
  `herdrmon.emuRecent` (up to 10 absolute ROM paths), plus the bounded, versioned `localStorage`
  Git/PR cache (`herdrmon.git.v2`, with legacy v1 import), custom sprite files in
  `<herdr-home>/herdrmon/sprites/`, and soundtrack audio/indexes in `<herdr-home>/herdrmon/music/`.

</details>

## Credits, licensing & security

Code is [MIT licensed](LICENSE); `tools/emulator/` uses MIT-licensed `termboy-core`, `termboy-gb`,
and `termboy-gba`. Pixelify Sans and Silkscreen use the SIL Open Font License. Pokémon and related
art are © Nintendo, Creatures Inc. and GAME FREAK inc.; Herdrmon is an unaffiliated fan project.
The repo does not ship a reusable runtime art/audio/ROM/BIOS pack, but promotional screenshots depict
the fan layout and locally generated game-derived art. See [NOTICE.md](NOTICE.md) for attribution and
[SECURITY.md](SECURITY.md) for private vulnerability reporting and the execution model.
Inspired by [World of Codecraft](https://github.com/kevinpardo/world-of-codecraft)
and [Office](https://github.com/zuccs/herdr-office-layout).
