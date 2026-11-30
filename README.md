# Herdrmon

Pokémon-game layouts for [Herdr](https://herdr.dev). Your coding agents become trainers in a
real Pokémon town, drawn from the game's own maps, with their partner Pokémon at their side.
First edition: **Emerald** (Hoenn).

- **Every space is a town** of Hoenn: Littleroot, Oldale, Petalburg, Rustboro… rendered tile by
  tile from the game's map data.
- **Every agent is a trainer with a partner Pokémon.** The partner comes from the program:
  Claude Code is a Torchic, Codex a Mudkip, Gemini a Treecko, OpenCode a Ralts… Every finished
  task is a level, and partners evolve at the game's levels (Combusken at 16, Blaziken at 36).
- **Sub-agents are the rest of the party**, sent out around their trainer.
- **Shells are townsfolk** dressed for what runs in them: a hiker builds, a scientist tests,
  a fisherman watches logs, Nurse Joy runs your `doctor` commands.
- **States speak Pokémon:** working = battling a wild Pokémon out of the tall grass; waiting on
  you = the trainer-spotted-you `!` and **PAR**; done = "TORCHIC grew to Lv. 17!"; idle = **SLP**.
- **The legendaries are the weather:** Groudon's drought when 3+ agents work, Kyogre's rain when
  2+ wait on you, and Rayquaza crosses the sky when everything is done.
- **The left column is the POKéMON party screen**, panes wear the battle name box (HP bar, level,
  status), and the terminal sits in the game's text window frame: OPTION cycles its 20 frame types.

See [DESIGN.md](DESIGN.md) for the full mapping, the roadmap and the plan for other editions
(Ruby, Sapphire, FireRed, Crystal, Gold, Silver, Red, Blue, Yellow…).

## Install

You need Node (to bake the art) and git.

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
tools/install.sh        # bakes the art (first time), copies the layout, theme and mod into Herdr
herdr-app do layout.switch '{"name":"Herdrmon-Emerald"}'
```

`ctrl-shift-l` cycles back to your previous layout. Run `tools/install.sh` again after a
`git pull` (`--rebuild` to bake the art again).

### Where the art comes from

None of the games' art is in this repository. The first install fetches the
[pret/pokeemerald](https://github.com/pret/pokeemerald) decompilation (a sparse, art-only
checkout into `.cache/`) and `tools/build-art.mjs` bakes it locally: towns from tilesets,
metatiles and map data, overworld sprites, party icons and battle sprites recoloured with the
game's palettes, window frames and field effects. No dependencies beyond Node.

## What it reads and runs

- Herdr's live data (spaces, agents, terminals, panes) and its shared state, where it keeps
  levels (`herdrmon.levels`), towns (`herdrmon.towns`) and the frame type (`herdrmon.frame`).
- The mod makes no network calls and runs no programs. Only the install script fetches (git).

## Credits

Code MIT. Font: Pixelify Sans (SIL Open Font License, in `mods/herdrmon/fonts/`).
Pokémon and all its art are © Nintendo, Creatures Inc. and GAME FREAK inc. Herdrmon is an
unaffiliated fan project and ships none of it. Inspired by
[World of Codecraft](https://github.com/kevinpardo/world-of-codecraft) and
[Office](https://github.com/zuccs/herdr-office-layout).
