# Herdrmon

Pokémon-game layouts for [Herdr](https://herdr.dev). Your coding agents become trainers in a
real Pokémon town, drawn from the game's own maps, with their partner Pokémon at their side.
First edition: **Emerald** (Hoenn).

![Herdrmon: the party screen, a terminal in the game's text window and Petalburg City](preview.png)

- **Every space is a town** of Hoenn: Littleroot, Oldale, Petalburg, Rustboro… rendered tile by
  tile from the game's map data.
- **Every agent is a trainer with a partner Pokémon.** The 9 main agents start with the 9
  Gen 1–3 starters: Claude Code is Charmander, Codex Mudkip, Cursor Treecko, OpenCode Squirtle,
  Gemini Bulbasaur, Copilot Totodile, Amp Cyndaquil, Pi Torchic, Grok Chikorita (and other
  agents get other Gen 1–3 Pokémon). Every finished task is a level, and partners evolve at
  the game's levels (Charmeleon at 16, Charizard at 36).
- **Custom agent sprites:** click **Sprites** (top bar or left header, or `ctrl-shift-s`) to
  bind any Gen 1–3 Emerald Pokémon (#001–#386) or upload your own sprite image (saved under
  `~/.config/herdr-app/herdrmon/sprites/` so updates keep it).
- **Sub-agents are the rest of the party**, sent out around their trainer.
- **Shells are townsfolk** dressed for what runs in them: a hiker builds, a scientist tests,
  a fisherman watches logs, Nurse Joy runs your `doctor` commands.
- **States speak Pokémon:** working = battling a wild Pokémon out of the tall grass; waiting on
  you = a `!` bobbing above the partner Pokémon and **Needs you!**; done = "CHARMANDER grew to
  Lv. 6!"; idle = the partner asleep (`zZz`).
- **The legendaries are the weather:** Groudon's drought when 3+ agents work, Kyogre's rain when
  2+ wait on you, and Rayquaza crosses the sky when everything is done.
- **The left column is the POKéMON party screen** (full window height): TEAM (with split-pane tab
  grouping), TOWNSFOLK (showing running shell binaries), and SPACES (with `Fly` and `+ New`, nested
  git worktrees `Route 101`…, repo colours, branch/dirty state, optional Gym-badge PR chips,
  pinned spaces, sorting, drag-reordering, and a right-click menu).
- **Town Map (Fly)** opens an interactive map of Hoenn with pins for every town — click a pin
  or pick a space to travel there (`ctrl-shift-f` or click the map-name sign).
- **The soundtrack plays in the bar**, track by track, from your own MP3 (see Music).

![Rayquaza crosses the sky over Petalburg, in text window frame 5](docs/rayquaza.gif)

![Customize any agent's Pokémon (Gen 1–3) or upload custom sprites](docs/sprites.png)

![Hoenn Town Map (Fly) with space status pins and worktrees](docs/fly.png)

The screenshots and GIF use the layout's demo cast (`demo: true` in a block's props), not anyone's real
projects: `tools/screenshots.sh` retakes them in your Herdr window and puts everything back.

See [DESIGN.md](DESIGN.md) for the full mapping, the roadmap and the plan for other editions
(Ruby, Sapphire, FireRed, Crystal, Gold, Silver, Red, Blue, Yellow…).

## Install

Ask an agent running in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/rbobillot/herdrmon
```

The agent follows Herdr's AGENTS.md: it reads [RECIPE.md](RECIPE.md) and the files, and tells you
what the mod does outside its folder:

- **It runs two local programs on demand:** the music player (`hc run … play.sh`, which cuts
  tracks out of your MP3 with `tail`/`head` and plays them with `afplay`) when you press play,
  and local `git` (`rev-parse` and `status`, plus `.git` folder watching) to group worktrees
  under their repository.
- **No network by default.** Outside the Herdr home it reads only your MP3 and local `.git`
  directories, and writes only the playing track to a temporary file in `$TMPDIR`. PR
  badges and periodic `git fetch` (`PRs & git fetch` in **Herdrmon ▾** or the space right-click
  menu) run `gh pr view` and `git fetch` only when turned on.

Here the agent doesn't just copy `layouts/` and `mods/`: the art isn't in the repository, so it
clones it and runs `tools/install.sh`, which fetches the game's decompilation once with git, bakes
the art with Node, then copies the layout, theme and mod into the Herdr home. It runs
`herdr-app check` and switches to the layout; your own layout stays as it was. Ask it to merge
[`KEYS.json`](KEYS.json) too if you want the keys (see Keys).

Or by hand (Node and git needed):

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
tools/install.sh        # bakes the art (first time), copies the layout, theme and mod into Herdr
herdr-app do layout.switch '{"name":"Herdrmon-Emerald"}'
```

`ctrl-shift-l` cycles back to your previous layout. To remove it, delete
`layouts/Herdrmon-Emerald.json`, `themes/Herdrmon-Emerald.json` and `mods/herdrmon/` from the Herdr
home.

### Update

Herdr doesn't update layouts added from herdr.dev: they're plain files in your Herdr home. Each
version is a [GitHub release](https://github.com/rbobillot/herdrmon/releases) with its changelog;
to hear about new ones, Watch the repo → Custom → Releases. To update, ask:

```text
Update the Herdrmon layout from https://github.com/rbobillot/herdrmon. It is the same layout, theme and mod: run tools/install.sh again to overwrite them instead of adding renamed copies. Then switch to another layout and back, so the new mod loads.
```

Without the last sentence the agent keeps the installed copy and adds the new one under another
name, as AGENTS.md tells it to for names already taken. By hand, in your clone:
`git pull && tools/install.sh` (`--rebuild` to bake the art again).

Either way, switch to another layout and back afterwards (`ctrl-shift-l`, then again): a mod already
shown keeps running its old code, and its `herdrmon.*` key commands stop working until it reloads.

Levels, towns, the frame and the player's track live in Herdr's `shared.json`, not in the mod's
folder, so an update keeps them: your partners stay at their level.

### Where the art comes from

None of the games' art is in this repository, apart from the screenshots. The first install fetches the
[pret/pokeemerald](https://github.com/pret/pokeemerald) decompilation (a sparse, art-only
checkout into `.cache/`) and `tools/build-art.mjs` bakes it locally: towns from tilesets,
metatiles and map data, overworld sprites, party icons and battle sprites recoloured with the
game's palettes, window frames and field effects. No dependencies beyond Node.

## Controls

### Clicks

| Where | Click | Does |
|---|---|---|
| Overworld | a trainer or its partner | focuses that agent (`agent.focus`), or that shell's pane (`pane.focus`) |
| Left column, TEAM | an agent's card | focuses that agent |
| Left column, TOWNSFOLK | a shell's card | focuses that shell's pane |
| Left column, SPACES | `Fly` / `+ New` / space / PR chip / `▸`/`▾` / pin | opens Town Map (`Fly`), creates a space, selects space (`space.select`), opens PR in browser, folds worktrees, unpins; right-click opens space menu (pin, new/open/remove worktree, rename, PRs & fetch, close); drag reorders (in Manual sort) |
| Left column header | `Fly` / `+ New` (when no spaces exist) | opens the Town Map (`Fly`) to jump to a space, or creates a new space |
| Left column sections | `TEAM` / `TOWNSFOLK` / `SPACES` | click a section header to collapse or expand it |
| Top bar | the map-name sign | opens the Town Map (`Fly`) |
| Top bar | space tabs / `+` / `Tabs (N) ▾` | switches tabs, opens a new tab, or opens the overflow tabs menu |
| Top bar | **N need(s) you!** (when agents wait) | focuses the first agent waiting on you |
| Top bar | **Herdrmon ▾** | opens Herdrmon settings: **Soundtrack** (`⏮ ⏯ ⏭`, `🔊 −/+`, **Tracks ›**), **Agent sprites…**, **Animations**, **PRs & git fetch**, **Sort spaces** (Manual / Recent / Name / Status), **Window frame** (1–20), and **Key bindings…** |
| Top bar | **Settings** | opens Herdr's settings (`app.settings`) |
| Pane header | ▸ ▾ □ ✕ | split right, split down, zoom, close |
| Anywhere else on the top bar | drag / double-click | moves / maximises the window |

### Commands

Every action below is a mod command: bind it to a key in Herdr's `keys.json`, or run it from a
terminal with `herdr-app do herdrmon.<command>`. They reach the layout while it is shown.

| Command | Does |
|---|---|
| `herdrmon.play` | play / pause the soundtrack |
| `herdrmon.next`, `herdrmon.prev` | next / previous track |
| `herdrmon.stop` | pause (does nothing when already paused) |
| `herdrmon.tracks` | open the track list |
| `herdrmon.theme` | play the shown town's theme |
| `herdrmon.fly` | open the Hoenn Town Map (Fly) picker |
| `herdrmon.sprites` | open the agent Pokémon & custom sprite picker |
| `herdrmon.volume_up`, `herdrmon.volume_down` | raise / lower soundtrack volume |
| `herdrmon.mute` | mute / unmute soundtrack |
| `herdrmon.rayquaza` | summon Rayquaza's flyover (it also comes by itself when all the work is done) |
| `herdrmon.animations` | toggle sprite and weather animations on / off |
| `herdrmon.frame` | the next window frame type |
| `herdrmon.keys` | open the key list |

Herdr's own layout commands work on its blocks: `layout.toggle` with `world` (the overworld),
`party` (the left column) or `bar`.

### Keys

[`KEYS.json`](KEYS.json) suggests a binding for each, only while this layout is shown
(`layout:Herdrmon-Emerald`). Merge its section into `~/.config/herdr-app/keys.json` (ask your agent
to: it checks you don't use those keys already):

| Key | Command |
|---|---|
| `ctrl-shift-p` | `herdrmon.play` |
| `ctrl-shift-.` / `ctrl-shift-,` | `herdrmon.next` / `herdrmon.prev` |
| `ctrl-shift-m` | `herdrmon.tracks` |
| `ctrl-shift-y` | `herdrmon.theme` |
| `ctrl-shift-f` | `herdrmon.fly` |
| `ctrl-shift-s` | `herdrmon.sprites` |
| `ctrl-shift-up` / `ctrl-shift-down` | `herdrmon.volume_up` / `herdrmon.volume_down` |
| `ctrl-shift-0` | `herdrmon.mute` |
| `ctrl-shift-r` | `herdrmon.rayquaza` |
| `ctrl-shift-a` | `herdrmon.animations` |
| `ctrl-shift-o` | `herdrmon.frame` |
| `ctrl-shift-k` | `herdrmon.keys` |
| `ctrl-shift-j` | show / hide the overworld |
| `ctrl-shift-b` | show / hide the left column |

## Music

The soundtrack isn't in the repository: you bring the file. With none, the bar's player says
"no soundtrack" and the installer prints the command below.

1. Get a full-soundtrack MP3 with the tracklist of [this video](https://www.youtube.com/watch?v=iLd1OoCQNLs).
2. Name it `*Emerald*Soundtrack*.mp3` in `~/Downloads` or `~/Music`, or keep it anywhere.
3. Run `tools/install.sh --music <file.mp3>` (or just `tools/install.sh` for the first two places),
   then switch to the layout again.

The bar has a soundtrack player (⏮ ⏯ ⏭, click the track name for the list and the shown
town's theme). Bring your own full-soundtrack MP3 (the tracklist matches
[this one](https://www.youtube.com/watch?v=iLd1OoCQNLs)): `tools/install.sh` finds a
`*Emerald*Soundtrack*.mp3` in `~/Downloads` or `~/Music`, or pass `--music <file>`.
`tools/music-index.mjs` maps the tracklist onto the file (snapping each start to the silence
before it), and the player cuts tracks out of it for `afplay` (macOS), in a hidden herdr-core
terminal named `herdrmon-music`. Leaving the layout stops it.

## What it reads and runs

- Herdr's live data (spaces, agents, terminals, panes, machines) and its shared state, where
  it keeps levels (`herdrmon.levels`, by terminal address), custom agent sprite bindings
  (`herdrmon.partners`, by program key), towns (`herdrmon.towns`, by space id), folded repos
  (`herdrmon.shut`), pinned spaces (`herdrmon.pinned`), space sort & recency (`herdrmon.sort`,
  `herdrmon.recent`), network PR/fetch toggle (`herdrmon.net`), the frame type
  (`herdrmon.frame`, 1-20), animations (`herdrmon.animations`, on/off) and the player
  (`herdrmon.music`: track, position, playing, volume, muted), plus a `localStorage` git cache
  (`herdrmon.git.v1`) for instant startup. User-uploaded custom sprite images are copied into
  `~/.config/herdr-app/herdrmon/sprites/` so updates keep them.
  To reset levels, delete that key from `~/.config/herdr-app/shared.json`
  while Herdr is closed.
- Local `git` (`rev-parse`, `status`) nests worktrees and watches `.git` folders, while `PRs & git fetch`
  (toggle in **Herdrmon ▾** or the space right-click menu) runs `gh pr view` and periodic `git fetch --quiet`.
  `hc run … play.sh` (`tail`, `head`, `afplay`) runs only when you press play. Only the install script
  fetches `pokeemerald` on first setup (`git`).

## Credits

Code MIT. Font: Pixelify Sans (SIL Open Font License, in `mods/herdrmon/fonts/`).
Pokémon and all its art are © Nintendo, Creatures Inc. and GAME FREAK inc. Herdrmon is an
unaffiliated fan project and ships none of it, beyond its screenshots (`preview.png`, `docs/`). Inspired by
[World of Codecraft](https://github.com/kevinpardo/world-of-codecraft) and
[Office](https://github.com/zuccs/herdr-office-layout).
