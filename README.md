# Herdrmon

Herdrmon is a Pokémon Emerald layout for [Herdr](https://herdr.dev). Your coding agents are
Pokémon, **you play as Brendan or May**, and each space is a town in Hoenn. Watch your party
work, see who needs you, and reply from the overworld or the terminal.

[![Watch the Herdrmon field guide on YouTube (2:50)](docs/video.png)](https://www.youtube.com/watch?v=BS7oXMYhpXI)

[Install](#install) · [Update](#update) · [Features](#features) · [Agent hooks](#agent-hooks) · [Soundtrack](#soundtrack) · [Emulator](#emulator) · [Wiki](docs/wiki/index.md)

## Install

With Herdr installed, give your agent this prompt:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: herdr.dev/layouts/rbobillot/herdrmon
```

The [gallery install recipe](RECIPE.md#watch-out) tells it how to review the code, disclose
permissions, check for name conflicts, bake the art in a Herdr terminal you can watch, check the
mod, switch layouts, ask once whether to [connect your agents](#agent-hooks), and offer the soundtrack.

<details>
<summary>Install by hand (Node.js and Git; macOS, Linux or Windows)</summary>

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
node tools/install.mjs
herdr-app check mods/herdrmon
herdr-app do layout.switch '{"name":"herdrmon"}'
```

The installer fetches a pinned `pret/pokeemerald` revision and bakes the art locally. It is also
the updater: it replaces same-name package files, so check the [target names](RECIPE.md#watch-out)
if you have a customized layout. `node tools/install.mjs --permissions` prints the access summary
without changing anything.
Progress shows as numbered phases (`[2/4] Baking art: towns 7/12`); `--progress-json` prints one
JSON object per line for scripts. On Windows, run it from PowerShell or WSL: either way it installs
into `%APPDATA%\herdr-app`.

</details>

Start a coding agent in a Herdr pane: its Pokémon joins `TEAM` in the current town. For
shortcuts, merge [`KEYS.json`](KEYS.json) into your Herdr `keys.json` without replacing other
bindings; **Herdrmon ▾ → TOOLS → Key bindings…** lists them all.

## Update

Herdr doesn't auto-update gallery layouts. Watch [Releases](https://github.com/rbobillot/herdrmon/releases),
then run `git pull && node tools/install.mjs` in your checkout (`--rebuild` re-bakes the art) and
switch to `main` and back to `herdrmon`. Progress, pins, sprites and music are kept.

<details>
<summary>Agent update prompt</summary>

```text
Update the Herdrmon layout from https://github.com/rbobillot/herdrmon. It is the same layout, theme and mod: run node tools/install.mjs again to overwrite them instead of adding renamed copies. If my keys.json has the old layout:Herdrmon-Emerald section but not layout:herdrmon, merge the canonical section from KEYS.json without replacing unrelated bindings. Then switch to another layout and back, so the new mod loads.
```

</details>

## Features

- **Agents as Pokémon.** Claude Code starts as Charmander, Codex as Mudkip, Cursor as Treecko;
  OpenCode, Antigravity, Copilot, Amp, Pi and Grok get the other Gen 1–3 starters. A working Pokémon
  battles, a blocked one shows `!`, a finished turn earns a `♥` and levels, and an open agent
  stays on the field between turns. Sub-agents appear beside their parent. Pick any of the 386
  Pokémon, **Random** (each session gets its own), a custom sprite, your trainer and palette
  under **Herdrmon ▾ → LOOK**.
- **Work from town.** **WORK → Panes** keeps your terminal beside the town (`Split`), hides it
  (`Hidden`) or maximizes it (`Max`). In `Hidden`, click an emote to read an agent's message in
  the bottom dialogue box, then **REPLY** or **OPEN PANES**.
- **Files and Changes as a Gen 3 Bag.** Enable the top-bar **Files** / **Changes** buttons under
  **WORK**, then pick the style next to them: **Bag** (default), **Bag list** or **Classic**.
  Files are TMs with their language's logo on the corner; changes are Potions, Poké Balls and
  Escape Ropes. `ctrl-shift-enter` magnifies the Bag beside your terminals.
- **Fly between spaces.** Each space is a Hoenn town; linked Git worktrees share it. The Town Map
  (`ctrl-shift-f`) folds spaces under their town: click a town or a space to fly there, and a
  space without a pane opens a terminal for you.
- **See everyone in the Sanctuary or the PC.** **N working** (`ctrl-shift-v`) gathers every
  agent on Route 117, or in Lanette's PC Boxes (`⇄ PC` in its header, or **WORK → Global
  view**). Click one to read its last message and reply. Working agents bring Groudon's
  drought, blocked ones Kyogre's rain, and Rayquaza flies over on `ctrl-shift-r`.
- **Scenes.** Terminal labels move a Pokémon to its town's Gym, the Pokémon Center, Rest House,
  a Battle Frontier room or Sootopolis; see [scenes and labels](docs/wiki/overworld-and-weather.md).
  **TOOLS → Play Sootopolis demo** previews agents challenging each other.

## Agent hooks

Herdrmon sees every agent Herdr sees on its own. Connecting your agents adds what a terminal
can't show: helpers (subagents) running inside an agent, Cursor's status, and your Herdrmon
settings for agents, like **WORK → Agents use worktrees**. The install connects the agents it
finds unless you say no (`--no-agent-hooks`); turn it on or off any time in **Herdrmon settings →
WORK → Connect my agents**, which also lists the connected agents and any step left (Codex asks
you once to approve new hooks with `/hooks`).

It wires the agents it finds: Cursor, Claude Code, Codex, Gemini CLI and Antigravity (`agy`) get command hooks, OpenCode a
plugin, Pi an extension. Any other agent can use the same hook through a small documented
contract. The hook is copied into Herdr's folder, so it outlives the checkout, and later updates
keep it current. Restart agents that were already open. See [agent hooks](docs/agent-hooks.md) for
what each agent gets, `doctor`, removal, and how to connect another agent.

## Soundtrack

The repo ships no copyrighted audio; until you add some, Herdrmon shows **No soundtrack: see
README**. Keep your audio in `~/.config/herdr-app/herdrmon/music/` (`%APPDATA%\herdr-app\herdrmon\music\`
on Windows), then index it and switch layouts to reload:

```sh
node tools/install.mjs --music <file.mp3>                         # full Emerald soundtrack file
node tools/install.mjs --music <audio> --tracks <timestamps.txt>  # any file + "2:15 Littleroot Town" lines
node tools/install.mjs --music <folder/>                          # one file per track ("001 Title Screen.mp3")
```

The built-in tracklist matches [this Emerald soundtrack video](https://www.youtube.com/watch?v=iLd1OoCQNLs).
Installing through an agent? It offers to fetch it for you once the layout works (with
`yt-dlp` and `ffmpeg`, asking before installing either), as described in the
[recipe](RECIPE.md#watch-out); the audio stays on your machine for personal use.
Playback uses `afplay` on macOS, `ffplay`, `mpv`, `cvlc` or `mpg123` on Linux, and on Windows `ffplay` or `mpv` when installed, else PowerShell's MediaPlayer.

## Emulator

An optional pure-Rust GB / GBC / GBA emulator (`tools/emulator/`, MIT-licensed `termboy`) plays
your own ROMs in a window or tab. Build it with `node tools/install.mjs --emulator` (needs
[Rust](https://rustup.rs)), then open **TOOLS → Play ROM…** (`ctrl-shift-i`). No ROM or BIOS is
shipped; saves stay under `~/.config/herdr-app/herdrmon/saves/`.

<details>
<summary>Permissions and uninstall</summary>

| Capability | When and scope |
|---|---|
| Network | The installer fetches the pinned `github.com/pret/pokeemerald` source when art is missing or rebuilt. Runtime network is off by default; `herdrmon.net=true` enables `gh pr view` and periodic non-interactive `git fetch` in detected local repositories. |
| Filesystem reads | Package files, Herdr terminal and space metadata, local repository metadata and file lists for the Bag, and an explicit `--decomp`, `--music`, ROM or sprite path. In `Hidden` panes mode and in the Sanctuary, bounded terminal reads (up to 160 lines per agent, 80 per tracked shell command) feed the dialogue. |
| Filesystem writes | Same-name targets `mods/herdrmon/`, `layouts/herdrmon.json` / `.svg` and `themes/Herdrmon-Emerald.json` (existing `Herdrmon-Emerald` compatibility layouts are updated only when present). Generated `.cache/` and `mods/herdrmon/art/`; music indexes, sprites, saves and the emulator binary under `<herdr-home>/herdrmon/`. |
| Programs | Local `git` (`rev-parse`, `status`, optional fetch), opt-in `gh`, Node art and music tools, `hc`, platform audio players, and the optional emulator. The Bag's commit box runs `git add -A` and `git commit` only when you submit a message (the Classic style uses Herdr's own Changes panel). |
| Herdr operations | `exec`, `hc`, and documented `herdr-app do` commands for status, playback, replies, panes, spaces and layout switching. |
| Retention | Progress and settings in `shared.json`; a bounded git metadata cache; shell replies keep up to 40 preceding lines as a baseline; up to 10 recent ROM paths. |

To uninstall, delete `layouts/herdrmon.json`, `layouts/herdrmon.svg`, any `layouts/Herdrmon-Emerald.*`,
`themes/Herdrmon-Emerald.json` and `mods/herdrmon/` from `~/.config/herdr-app/` (`%APPDATA%\herdr-app\`
on Windows), plus `herdrmon/bin/` if you built the emulator. Keep `herdrmon/saves/` to keep your saves.

</details>

## Credits

Code is [MIT licensed](LICENSE). The Bag is adapted from Herdr's Apache-2.0 Files and Changes
mods, file-type logos come from [Simple Icons](https://simpleicons.org) (CC0), fonts use the SIL
Open Font License, and the emulator uses MIT-licensed `termboy`. Pokémon and related art are
© Nintendo, Creatures Inc. and GAME FREAK inc.; Herdrmon is an unaffiliated fan project and ships
no reusable art, audio, ROM or BIOS. See [NOTICE.md](NOTICE.md), [SECURITY.md](SECURITY.md),
[DESIGN.md](DESIGN.md) and [CONTRIBUTING.md](CONTRIBUTING.md). Inspired by
[World of Codecraft](https://github.com/kevinpardo/world-of-codecraft) and
[Office](https://github.com/zuccs/herdr-office-layout).
