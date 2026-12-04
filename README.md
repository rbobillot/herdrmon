# Herdrmon

Herdrmon is a Pokémon Emerald layout for [Herdr](https://herdr.dev). Your coding agents are
Pokémon, **you play as Brendan or May**, and each space is a town in Hoenn. Watch your party
work, see who needs you, and reply from the overworld or the terminal.

[Quick start](#install) · [Update](#update) · [Features](#features) · [Controls](#controls) · [Still preview](preview.png)

![Herdrmon walkthrough: Mudkip stays on the field between turns, followed by a tour of the party, panes and Hoenn](docs/demo.gif)

<a id="tldr--install--update"></a>

## Quick start

### Install

With Herdr installed, give your agent this prompt:

```text
Read ~/.config/herdr-app/AGENTS.md and every tracked file in https://github.com/rbobillot/herdrmon.
```

The [gallery install recipe](RECIPE.md#watch-out) tells it to disclose permissions, check for
name conflicts, bake the art, check the mod, and switch layouts.

<details>
<summary>Install by hand (Node.js and Git; macOS, Linux or Windows)</summary>

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
node tools/install.mjs
herdr-app check mods/herdrmon
herdr-app do layout.switch '{"name":"herdrmon"}'
```

The installer fetches a pinned `pret/pokeemerald` revision and bakes the missing art locally.
It's also the updater: it replaces same-name package files. Check the [target names](RECIPE.md#watch-out)
first if you have an existing or customized layout. `node tools/install.mjs --permissions`
prints the access summary without making changes. `sh tools/install.sh` wraps the same installer.

</details>

Start a coding agent in a Herdr pane: its Pokémon joins `TEAM` in the current town. Click a
party card to focus its terminal, or **N needs you!** to jump to a waiting agent. For optional
shortcuts, merge [`KEYS.json`](KEYS.json) into your Herdr `keys.json` without replacing other bindings.

### Update

Herdr doesn't auto-update gallery layouts. Follow [Releases](https://github.com/rbobillot/herdrmon/releases);
to update from your checkout, run `git pull && node tools/install.mjs` (add `--rebuild` to re-bake art).
Switch to `main` and back to `herdrmon` to reload. Your progress, pins, custom sprites and music are kept.

<details>
<summary>Copy the agent update prompt or the layout-switch commands</summary>

```text
Update the Herdrmon layout from https://github.com/rbobillot/herdrmon. It is the same layout, theme and mod: run node tools/install.mjs again to overwrite them instead of adding renamed copies. If my keys.json has the old layout:Herdrmon-Emerald section but not layout:herdrmon, merge the canonical section from KEYS.json without replacing unrelated bindings. Then switch to another layout and back, so the new mod loads.
```

If updating by hand and you only have the old `layout:Herdrmon-Emerald` key bindings,
merge the `layout:herdrmon` section from [`KEYS.json`](KEYS.json). To reload from the CLI:

```sh
herdr-app do layout.switch '{"name":"main"}' &&
  herdr-app do layout.switch '{"name":"herdrmon"}'
```

</details>

<details>
<summary>Uninstall &amp; permissions summary</summary>

- **Remove:** delete `layouts/herdrmon.json`, `layouts/herdrmon.svg`, the compatibility files `layouts/Herdrmon-Emerald.json` and `layouts/Herdrmon-Emerald.svg` (if present), `themes/Herdrmon-Emerald.json`, and `mods/herdrmon/` from `~/.config/herdr-app/` (or `%APPDATA%\herdr-app\` on Windows). If you installed the optional emulator, remove `herdrmon/bin/`; keep `herdrmon/saves/` unless you also want to delete your saves.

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

**An open agent stays on the field between turns.** A working Pokémon battles, a blocked one
shows `!`, a Pokémon that finishes a turn celebrates with `♥`, and an idle one rests. Switching
tabs or starting another turn doesn't throw a Poké Ball. Exiting the session or explicitly
putting it away recalls the Pokémon; bringing it back onto the field sends it out again.
Only a session Herdr explicitly marks for revival leaves a fainted (`KO`) Pokémon beside the townsperson.
[Watch just the 13-second field demo.](docs/field-presence.gif)

<details>
<summary>Meet your party — starters, sub-agents, evolutions and shinies</summary>

Claude Code starts as Charmander, Codex as Mudkip, and Cursor as Treecko. OpenCode, Gemini,
Copilot, Amp, Pi and Grok get the other six Gen 1–3 starters. Finishing work earns levels:
Charmander becomes Charmeleon at 16 and Charizard at 36. **Herdrmon ▾ → LOOK** lets you
pick any of the 386 Pokémon, upload a sprite, choose your trainer and palette, or change fonts.
Shiny odds default to 1 in 128; choose Emerald's 1 in 8192 or Off under **TOOLS**.

Sub-agents appear beside their parent. A hook-tracked child returns to its ball when its own
job ends or goes into the background; the parent can stay out. Town and Sanctuary follow the
same [send-out and recall rules](docs/wiki/overworld-and-weather.md#poké-ball-send-out--recall);
with animations off, you see the final state immediately. See [agent hook setup](docs/cursor-subagents-onboarding.md)
for in-process sub-agents.

![The sprite picker lets you choose a Gen 1–3 Pokémon for each agent](docs/sprites.png)

</details>

<details>
<summary>Work from town — dialogue, replies, files and changes</summary>

Choose **Herdrmon ▾ → WORK → Panes** to keep your terminal beside the town (`Split`), hide
it for a full-height overworld (`Hidden`), or maximize it (`Max`). In Hidden mode, click a
Pokémon's emote to read its dialogue, then **Reply…** or **Open panes ▸**. Shells appear
as townsfolk: a scientist runs tests, for example, and `✓` or `!` tells you how they went.
The [shell greeting](docs/compat/terminal-input.md) never takes keyboard focus.

![Hidden panes: agents and townsfolk show speech bubbles above the town map](docs/overworld.png)

The [Files and Changes panels](docs/panels.png) remember your choice per space. Enable their
top-bar buttons individually under **WORK**, or use `ctrl-shift-1` / `ctrl-shift-2`.

</details>

<details>
<summary>Fly between spaces or see the whole party in Sanctuary</summary>

Each space gets a Hoenn town; linked Git worktrees share its town and get a route. Click the
map-name sign or **Fly** (`ctrl-shift-f`) to pick a destination on the [Town Map](docs/fly.png).
The `SPACES` list shows Git status, pinned towns and optional PR Gym badges.

Click **N working** (`ctrl-shift-v`) to open the Route 117 Sanctuary across spaces. Filter
by status, group by town or space, or pin the meadow as a dedicated `Pokemons` space.
Three working agents bring Groudon's drought; two blocked agents bring Kyogre's rain.
[Rayquaza](docs/rayquaza.gif) can fly over either view, or you can summon it with `ctrl-shift-r`.

![The Route 117 Sanctuary showing Pokémon from multiple spaces on one map](docs/sanctuary.png)

</details>

<details>
<summary>Visit the Gym, Battle Arena or Sootopolis — activity scenes and labels</summary>

Specific terminal titles or labels can move the focused Pokémon into a scene. Ordinary
`working`, `blocked`, `done` and `idle` statuses keep it in town. Try **Herdrmon ▾ → TOOLS →
Play Sootopolis demo** for the [Groudon and Kyogre standoff](docs/sootopolis.png); **Replay**
and **Exit** don't change your terminals.

![Activity scenes: a Gym battle, Pokémon Center healing, Rest House, Arena and legendary standoff](docs/scenes.gif)

Set scene or activity labels with Herdr Core:

```sh
hc label <terminal> herdrmon.scene=gym
hc label <terminal> herdrmon.activity=research
```

Scene names are `town`, `route` (Route 117), `gym`, `center`, `house`, `lab`, `mart`, `arena`
and `legends`. Explicit `idle`, `rest` or `sleep` activity selects the Rest House.
Three or more linked participants can stage in the Battle Arena. The [sender hooks and
pane-scoped adapter](docs/wiki/cursor-and-subagents.md#confirmed-hc-send-deliveries) show
confirmed `hc send` deliveries. To stage Legends, label two challengers and an arbitrator
with the same group, then focus a challenger:

```sh
hc label <challenger-a> herdrmon.interaction=challenge:sootopolis
hc label <challenger-b> herdrmon.interaction=challenge:sootopolis
hc label <arbitrator>   herdrmon.interaction=arbitrate:sootopolis
```

</details>

## Controls

Open **Herdrmon ▾ → TOOLS → Key bindings…** for the in-app shortcut list.

<details>
<summary>Mouse and dialogue controls</summary>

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

</details>

<details>
<summary>Keyboard shortcuts and CLI commands</summary>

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

## Optional extras

<details>
<summary>Add your own soundtrack — single file, timestamps, or folder</summary>

The repo doesn't ship copyrighted audio. With none indexed, the bar and **Herdrmon ▾** show
**No soundtrack: see README** (clicking it opens the setup card). Keep your audio and index inside
Herdr's Herdrmon data folder (`~/.config/herdr-app/herdrmon/music/` on macOS/Linux,
`%APPDATA%\herdr-app\herdrmon\music\` on Windows — right beside `herdrmon/sprites/`, so layout
updates preserve everything). Add your own in any of three ways, then switch away from Herdrmon
and back so the mod reloads:

1. **Full-soundtrack file (built-in Emerald tracklist):**
   - Matches the tracklist of [this Emerald soundtrack video](https://www.youtube.com/watch?v=iLd1OoCQNLs).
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
<summary>Play a GB, GBC or GBA ROM in a window or tab</summary>

Herdrmon includes an optional pure-Rust emulator (`tools/emulator/`, powered by MIT-licensed
`termboy-core`, `termboy-gb`, and `termboy-gba` with built-in HLE GBA BIOS). No ROMs or BIOS files
are shipped.

1. **Build & install** (requires [Rust / Cargo](https://rustup.rs); omitted by default so normal
   layout installs stay Node-only):
   ```sh
   node tools/install.mjs --emulator
   ```
   This builds `herdrmon-emu` in release mode and installs it to `<herdr-home>/herdrmon/bin/herdrmon-emu`.
2. **Launch a ROM:** open **Herdrmon ▾ → TOOLS → Play ROM…** (or press `ctrl-shift-i` / run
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

![Emulator launcher with recent ROMs and playback preferences](docs/emulator.png)

</details>

## Project reference

[Layout design](DESIGN.md) · [Gallery recipe](RECIPE.md) · [Codebase wiki](docs/wiki/index.md) ·
[Art and music pipeline](docs/wiki/art-and-music-pipeline.md) · [Saved state](docs/wiki/state-and-invariants.md) ·
[Contributing](CONTRIBUTING.md)

The [screenshots and GIFs](CONTRIBUTING.md#screenshots--demo-mode) use a demo cast and isolated
fixture repository, not real project names or terminal conversations.

## Credits, licensing & security

Code is [MIT licensed](LICENSE); `tools/emulator/` uses MIT-licensed `termboy-core`, `termboy-gb`,
and `termboy-gba`. Pixelify Sans and Silkscreen use the SIL Open Font License. Pokémon and related
art are © Nintendo, Creatures Inc. and GAME FREAK inc.; Herdrmon is an unaffiliated fan project.
The repo does not ship a reusable runtime art/audio/ROM/BIOS pack, but promotional screenshots depict
the fan layout and locally generated game-derived art. See [NOTICE.md](NOTICE.md) for attribution and
[SECURITY.md](SECURITY.md) for private vulnerability reporting and the execution model.
Inspired by [World of Codecraft](https://github.com/kevinpardo/world-of-codecraft)
and [Office](https://github.com/zuccs/herdr-office-layout).
