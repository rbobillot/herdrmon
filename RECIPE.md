# Herdrmon

A Pokémon Emerald layout for Herdr. Each space is a Hoenn town and each coding agent a Pokémon in
it: it battles while it works, shows a ! when it needs you, and levels up and evolves as it finishes
turns. You play Brendan or May, your team fills the party screen, and the terminal sits in the
game's text window.

![Herdrmon](preview.png)

[Watch the demo (2:50)](https://www.youtube.com/watch?v=BS7oXMYhpXI)

## What you see

One layout with three runtime palettes: no system title bar (traffic lights at 16,19), neutral root
background `#303030`, and theme `Herdrmon-Emerald` (terminal `#10241e` on `#e8f0e0`, accent
`#f87050`). The selected Game color applies Emerald (`#186840`), Ruby (`#883028`), or Sapphire
(`#184878`) chrome as well as the trainer outfit. Terminal text defaults to JetBrains Mono; Region
title and pixel text default to Silkscreen at 15 px and 13 px, and UI text defaults to JetBrains
Mono at 10 px. Nothing resizes but the left column and the overworld. Art is baked ×4 and drawn ×2:
one game pixel is 2 logical px.
Top to bottom:

1. **Left column** (`party`, 340 px, 240–460), spanning full window height on the selected Game color:
   - **Header** (`party-head`, 40 px, `window_drag`, `pl: 84` for the traffic lights): `HOENN`,
     `Fly` button (Town Map), and `+` button (`space.new` overlay).
   - **Party screen** (`party`, `#286098`, 6 px outer Game-color margin, 6 px padding):
     - a `TEAM` title card (`#183c68`, 2 px `#303030` border, radius 4) with the town name in gold
       `#f8d038` and "agents in this space";
     - one **card per agent** of the shown space (`#2a5890`, the focused one `#f87050` with a
       `#a83820` border, gold border on hover): the partner's party icon (64 px), then the tab name
       (16 px, cut at 20), `COMBUSKEN  Lv 17  ·  Claude Code` (JetBrains Mono, 10 px UI base), a status chip (8 px dot and
       word: Working `#58d080`, Needs you! `#f85838`, Done `#f8d038`, Idle `#9098b0`) and
       `+3 sub-agents` in gold. No agent: "No agent in this space yet. Start one and its Pokémon
       joins the team.";
     - `TOWNSFOLK` and one row per shell: its townsperson sprite, the tab name, `running cargo` or
       `idle shell`;
     - `SPACES` (toolbar with larger orange `Fly` and `+ New` actions): workspaces grouped by repository (left-side `▸` / `▾` disclosure arrows for collapsible
       linked worktrees under their main checkout or a ghost repo row), repo colour stripes,
       semantic Git chips (green `✓`, sky-blue `↑n`, amber `●n` / `↓n`, red `!n`) with
       staged/modified/untracked/conflict/upstream details on hover, optional Gym PR badge
       (`★#N` / `✓#N` / `⚔#N` / `✕#N` / `#N`), machine grouping when remotes exist, drag-to-reorder, keyboard navigation
       (`↑`/`↓`/`←`/`→`/`Enter`), and right-click context menu. Scrolls.
2. **Right column** (`workspace`):
   - **Top bar** (40 px, selected Game color, drags the window; `pl: 10` when `party` is shown, `84` when hidden):
     - The **map-name sign** (clickable → Town Map / Fly): the shown space's town (`PETALBURG CITY`
       or `PETALBURG CITY › ROUTE 101` for a worktree, 16 px, `#484848` with a `#d0d0c8` drop shadow)
       and `· TAB NAME` (14 px, `#707070`, cut at 24), inside the current text window frame.
     - The **player**: three 13 px knobs ⏮ ⏯ ⏭ (`#183c68`, 2 px `#303030` border, `#286098` on hover),
       the track dropdown (`♪ paused` / `♪`, `006 LITTLEROOT TOWN`, `▾`, clipped at 20), and the volume
       controls (`🔊`/`🔈`/`🔇`, `−`, percentage, `+`). Shows a README hint when no soundtrack is indexed.
     - Optional compact **Files** and **Changes** knobs open the current space's remembered BAG /
       POKéNAV panel. Both are hidden by default, independently enabled in **Herdrmon ▾**, and
       progressively compacted/hidden before they can crowd tabs.
     - On the right: the weather line (14 px, `The sunlight is extremely harsh!` in `#ffd070`,
       `It started to rain heavily!` in `#a8d0ff`), a red `N needs you!` chip (`#f85838`, opacity
       pulsing 0.55–1 every 900 ms) when agents wait, `N working` (JetBrains Mono UI), the clock `HH:MM`
       (16 px), a `Herdrmon ▾` settings button, and `Settings` for Herdr's own preferences.
   - **Middle row**, 6 px padding:
     - **Terminal**, inside the text window frame: four 16 px blocks draw the frame's sides around
       the tab block. Panes: 2 px `#303030` border, `#f87050` when focused, radius 0, gap 6. Each
       pane header (30 px, `#f8f8d8` focused, `#d8d8c0` otherwise, 2 px bottom border) is the battle
       name box: for an agent, its partner's icon, `TORCHIC` (15 px), `Lv8` and the status chip; for
       a shell, its townsperson and the program (`ZSH`); then `tab · folder` (13 px `#707070`, cut at
       48) and four cream buttons ▸ ▾ □ ✕.
     - **Utility panel** (`utility-panel`, hidden initially, 368 px, 280–900): a stack containing
       Herdr's `files` and `changes` mods. Opening from `Hidden` panes restores `Split`; the
       selected/open state is persisted per space in `herdrmon.panels`.
   - **Overworld** (340 px, min 160): the shown space's town, the full map image at 32 px per map
     block on `#0e1e1a`, everyone standing in it. A white text window at the bottom (8 px in) shows
     messages.

## How it behaves

- **Spaces are towns**: the first space seen gets the first free one of the 12 (Littleroot,
  Oldale, Petalburg, Rustboro, Dewford, Slateport, Mauville, Verdanturf, Fallarbor, Lavaridge,
  Fortree, Pacifidlog) and keeps it (`shared("herdrmon.towns")`, by space id); past 12, a hash.
  Linked git worktrees inherit their parent repository's town and display a route (`Route 101`…
  `Route 134`); closed spaces are pruned from `herdrmon.towns` when machines finish loading so town
  slots stay reusable.
- **Worktrees & Town Map (Fly)**: `gitStore` (`git.js`) hydrates from a bounded 200-entry,
  versioned `localStorage` cache (`herdrmon.git.v2`, importing legacy v1) for instant frame-0
  grouping and stale-while-revalidate status/PR badges. It canonicalizes checkout aliases and
  persists PR snapshots by repository + branch, then runs Phase 1
  (`git rev-parse --show-toplevel --git-common-dir`) in
  a parallel pool of 10 (~20–40 ms) followed by Phase 2 (`git status --porcelain=v2 --branch`) in a
  pool of 6, and watches local `.git` directories (`watchFolder`). With explicit `PRs on`
  (`herdrmon.net === true`; default off), it additionally runs direct `gh pr view` and
  non-interactive `git fetch --quiet` without `direnv`. `Fly` (`fly.js`, 660×480 popup)
  draws the Hoenn map with interactive town pins and a filterable list.
- **Files / Changes**: `ctrl-shift-1/2` (or enabled top-bar knobs) toggle one utility panel beside
  the terminal and remember the choice per space. The knobs are independently default-off through
  `herdrmon.panelShortcuts`; shortcuts remain active when hidden. Files and Changes are Herdr's
  shipped keep-alive mods, so their folder/diff scanning may continue after the panel is first
  opened and hidden; Changes can run `git add -A` / `git commit` when its actions are clicked.
- **Agents are Pokémon.** The player trainer visits whichever terminal you focus.
  The 9 main agents default to the 9 Gen 1–3
  starters: Claude Code Charmander → Charmeleon (16) → Charizard (36), Codex Mudkip, Cursor
  Treecko, OpenCode Squirtle, Antigravity Bulbasaur, Copilot Totodile, Amp Cyndaquil, Pi Torchic,
  Grok Chikorita; other agents get non-starter Gen 1–3 Pokémon (Kiro Beldum, goose Wingull,
  Aider Eevee, Droid Porygon, Kimi Ralts, Hermes Pidgey, Gemini CLI Dratini, Crush Larvitar,
  oh-my-pi Pichu, etc., fallback Kecleon). Users can override any agent in **Sprites**
  (`shared("herdrmon.partners")`, custom uploads saved in `~/.config/herdr-app/herdrmon/sprites/`).
- **Levels**: every agent starts at Lv 5 and gains one each time it goes from working to done or
  idle (`shared("herdrmon.levels")`, by terminal address). The message box says
  `CHARMANDER grew to Lv. 6!`, then the evolution message when the species changes.
- **Statuses**, in the overworld / party / pane header:
  - working: the partner faces and attacks a wild Hoenn Pokémon; the wild encounter changes each minute;
  - blocked: a `!` bobs just above the partner Pokémon, the partner hops when focused, the message
    box says `MUDKIP is waiting for your command…`, the top bar shows `1 needs you!`;
  - done: a heart over the head and a still sparkle on the partner (sprite stands still);
  - idle: standing still, the partner still, static `zZz` beside it.
  When animations are off (`shared("herdrmon.animations") === false`), or the window is hidden
  (`window()?.visible === false`), or the `world` block is toggled off, every sprite stands still
  with no animation loops running.
- **Poké Balls** mark a spawn, exit or explicit background/return, never a turn ending or a focus change.
  A hook child's job ending recalls the child, not its parent. See the [field demo](docs/field-presence.gif).
- **Sub-agents** are nearby party Pokémon, up to 8 around their parent,
  species hashed from their address. Every working sub-agent attacks from its verified party tile
  toward its own distinct reserved wild target; non-working party members do not attack.
- **Activity scenes**: `scenes.js` resolves explicit `terminals()[].labels`
  (`herdrmon.scene`, `herdrmon.activity`, `herdrmon.interaction`) and specific title/name words.
  Ordinary working/done/blocked/idle agents remain in their assigned town; specific signals select
  eight baked maps (Route 117, Gym, Center, Rest House, Lab, Mart, Arena, Sootopolis). Use
  `hc label <terminal> herdrmon.scene=gym`; interaction labels are `propose:<group>`,
  `challenge:<group>`, and `arbitrate:<group>`. Two duelists and one real arbiter stage Legends;
  larger fleets or proposer/challenger siblings with an orchestrator stage Battle Arena.
  Optional agent hooks can also show recent `hc send` activity for 30 seconds; they record the
  sender, target, and time, never the command or message. `sceneTransitionMode()` reserves Fly for outdoor map
  changes; interiors use a brief fade followed by a collision-checked run from the baked entrance
  instead of flying indoors. Edition-driven choreography co-renders the
  verified Gym Leader face-off, Center machine cues, House rest/roam paths, all Arena participants,
  and identity-preserving Groudon/Kyogre/Rayquaza arbitration without ordinary scene encounters.
  The Legends scene follows Emerald's event coordinates and phases: Groudon on its isolated rock,
  Kyogre and the surfing trainer on water under rain, then airborne Rayquaza intervening.
- **Shells are townsfolk**, dressed for what runs: a hiker builds (cargo, npm, make…), a scientist
  tests (vitest, pytest…), an artist edits (nvim, emacs…), a fisherman watches logs (tail, htop…), a
  sailor runs docker/kubectl/ssh, a cameraman git/lazygit, Nurse Joy any `doctor`.
- **Weather**, from every agent of every space: 2+ blocked is Kyogre's rain (blue wash, falling
  drops, Kyogre bottom-right); 3+ working is Groudon's drought (orange wash pulsing over 2.4 s,
  Groudon top-right). **Rayquaza** flies across visible town or Sanctuary skies about 1–2 times
  per visible hour, clears the weather overlay briefly, and can be shiny. It glides right to left
  over 6.5 s, or appears centered when motion is disabled. `herdrmon.rayquaza` summons it manually;
  the optional **Rayquaza after work** toggle in **TOOLS** adds a flyover after the last agent
  stops working with nobody blocked.
- **Sanctuary**: Route 117 map art and walk grid place the full regional herd without collisions,
  spilling dense herds into additional real-map pastures. It adds All/Blocked/Working filters,
  None/Space/Town grouping, arrows/Home/End keyboard navigation, battles/facing, KO Pokémon,
  non-overlapping bubbles with Reply/Open panes, trainer BFS/camera, Groudon/Kyogre/Rayquaza
  weather, arrival/departure effects, and Wingull label messages. Filtering never changes the
  unfiltered herd used for regional weather or arrival tracking.
- **Camera**: on the focused person (nameplate under it), else the town's middle, never past the
  map's edge; it glides there in 700 ms.
- **Clicks**: a partner Pokémon focuses that agent (`agent.focus`), a townsperson its pane
  (`pane.focus`); party cards the same; `TEAM`, `TOWNSFOLK` and `SPACES` headers collapse/expand
  their sections (`localStorage`); a space in SPACES `space.select`; `N needs you!` focuses the
  first waiting agent; the pane buttons `pane.split` right / down, `pane.zoom`, `pane.close`;
  `Herdrmon ▾` opens **HERDRMON SETTINGS** (`options.js`) with sprite-guided `LOOK`, `WORK`,
  `SOUND`, and `TOOLS` sections: Trainer sprite buttons, Game color
  `herdrmon.trainerColor`, Agent sprites, Fonts, panes, sort, Animations
  `herdrmon.animations`, network, soundtrack/effects, Window frame `herdrmon.frame`, emulator,
  and a large centered category-grouped key dialog; the music dropdown pill shows play state, track,
  and volume/mute, and opens the soundtrack popup (`tracks.js`, 380×550) with transport & volume
  controls at the top (`⏮`/`⏯`/`⏭`, `🔊`/`−`/`+` with curved gain for `afplay -v`), the town's
  theme, and the track list (↑ ↓ Enter Esc); `Settings` runs `app.settings`.
- **Commands** (`herdrmon.<name>`, from keys or `herdr-app do`): `play`, `next`, `prev`, `stop`,
  `tracks`, `theme`, `fly`, `sprites`, `files`, `changes`, `volume_up`, `volume_down`,
  `mute`, `rayquaza`, `animations`, `frame`, `keys`.
  `KEYS.json` suggests ctrl-shift-p . , m y f s up down 0 r a o k, plus
  ctrl-shift-j / b for `layout.toggle` of `world` / `party`, in canonical `layout:herdrmon`
  (with the same bindings retained for compatibility in `layout:Herdrmon-Emerald`).
- **Music**: one full-soundtrack MP3 the person brings, indexed into tracks; ⏮ goes to this
  track's start after 3 s, else the one before. It plays to the end of the soundtrack and stops
  when the layout closes.

## Built from

- **Layout** `layouts/herdrmon.json`: a row of `party` (340 px column of `party-head` 40 px
  `window_drag` and `party-body`) and `workspace` (column of `bar` 40 px `window_drag`, `middle` row
  wrapping `arena` column of `frame-top`, row `frame-left` / `main` / `frame-right`, `frame-bottom`,
  plus hidden `utility-panel` (`utility-stack`: `utility-files`, `utility-changes`),
  the frame blocks 16 px, and `world` 340 px). `main` is `{"tab": "active"}` with a
  `pane.header` mod (30 px, top, always shown) and `lone: true`. Every other block is the
  `herdrmon` mod with `props.role` and `props.edition: "emerald"`.
- **Gallery preview** `layouts/herdrmon.svg`, referenced by the layout metadata and installed
  beside the layout JSON.
- **Compatibility alias** `layouts/Herdrmon-Emerald.json` / `.svg`, retained so existing gallery
  installs and rollback paths remain valid while new installs switch to `herdrmon`.
- **Theme** `themes/Herdrmon-Emerald.json`, the game's interface colours.
- **One mod**, `mods/herdrmon/`, one role per block (`main.js` picks it):
  - `bar.js`: the bar, and the levels;
  - `party.js`: `PartyHead` (`party-head`) and `Party` (`party`);
  - `world.js`: the overworld and weather;
  - `scenes.js`: pure activity / interaction → location resolution;
  - `scene-choreography.js`: pure edition geometry compilation, reservations, facing, and static/animated scene phases;
  - `field.js`: pure collision-safe placement, multi-pasture paging, and BFS shared by World/Sanctuary;
  - `panels.js`: versioned per-space utility-panel state;
  - `pane.js`: the pane headers;
  - `Frame` in `main.js`: one side of the text window frame (`props.side`);
  - `tracks.js`: the track list & playback controls popup;
  - `options.js` + `settings-model.js`: the grouped, sprite-guided top-bar Herdrmon settings dropdown;
  - `fly.js`: the Hoenn Town Map (`Fly`) popup;
  - `sprites.js`: the agent Pokémon (#001–#386) & custom sprite picker dialog;
  - `menu.js`: the space right-click context menu (`space-menu`);
  - `emu.js`: optional GB / GBC / GBA emulator launcher (`emulator`) and floating `Frame N` window bar (`emu-bar`), backed by `tools/emulator/` (`herdrmon-emu`, installed with `--emulator`);
  - `keys.js`: the centered key dialog, grouped by navigation, world/layout, music/sound,
    settings/tools, and emulator purpose.

  `spaces.js` holds pure Hoenn map / git / PR / town assignment logic (unit tested via
  `tools/spaces.test.mjs`). `git.js` holds the `gitStore` singleton. `model.js` casts everyone
  (spaces → towns, agents and sub-agents → Pokémon, shells → townsfolk), so every role agrees.
  `kit.js` holds the palette, shadowed pixel text, sprites, frames. `editions/emerald.js` is the
  edition as plain data (towns, partner lines, trainer classes, jobs, wild pool, legendaries,
  soundtrack tracklist and town themes). Without a role (`herdr-app check`) it renders every role
  at once in demo mode.
- **herdr API**: `agents`, `panes`, `spaces`, `machines`, `terminals`, `focused`, `props`, `shared` /
  `setShared`, `run` (`agent.focus`, `pane.focus`, `space.select`, `space.move`, `space.rename`,
  `space.close`, `pane.split`, `pane.zoom`, `pane.close`), `nextCommand`, `openOverlay`, `openUrl`,
  `setAgentOrder` (the overworld's order), `checking`, `appHome`, `readTextFile`, `exec`, `watchFolder`,
  `layout`, `window`,
  `localStorage`, `hc`, `Input`, `ScrollHandle`, `FocusHandle`, `blockShown`.
- **Programs**: local `git` (`rev-parse` and `status`) by default; direct `gh pr view` and
  non-interactive `git fetch --quiet` only after opt-in via `PRs on`
  (`shared("herdrmon.net") === true`); and the music player (`hc run --bg
  --no-parent --no-notify --rm --name herdrmon-music -- sh mods/herdrmon/play.sh <mp3> <vol> <from>
  <to>…`), a hidden herdr-core terminal that cuts byte ranges with `tail` / `head` into `$TMPDIR`
  and plays them with `afplay -v` (macOS); pause is `hc kill` + `hc rm`. Its state is
  `shared("herdrmon.music")` (`{playing, n, at, since, vol, muted}`) and the position is worked out
  from the clock.
- **Art**: generated runtime art is not tracked. `tools/build-art.mjs` (Node, no dependencies; PNG codec in
  `tools/lib/png.mjs`) sparse-clones [pret/pokeemerald](https://github.com/pret/pokeemerald) at the
  exact revision in `tools/editions/emerald.mjs` into
  `.cache/` and bakes `mods/herdrmon/art/emerald/`: each town as one PNG from its tilesets,
  metatiles and map layout (plus its walkable grid and town rectangle), overworld sheets, party
  icons and battle sprites recoloured with the game's palettes, the 20 text window frames, field
  effects (`!`, heart, sparkle, tall grass), 12 towns plus eight location maps with asserted
  non-empty walk components and compiled scene/terrain anchors/zones (`sceneVer: 5`), and `manifest.js`
  listing them.
  `tools/editions/emerald.mjs` derives sparse map directories from upstream `layouts.json` metadata
  and includes the primary building tileset used by interiors.
  says where each piece is in the decompilation. `tools/music-index.mjs` maps the edition's tracklist
  onto the MP3 (snapping starts to the silence before them) into `mods/herdrmon/music/emerald.json`.
- **Install/update**: `tools/install.sh` bakes pinned art the first time (`--rebuild`, `--decomp`),
  indexes only an explicit `--music` path or audio already inside `<herdr-home>/herdrmon/music/`,
  then synchronizes the same-name mod, canonical `herdrmon` layout JSON/SVG, and theme into
  `HERDR_APP_HOME`; compatibility `Herdrmon-Emerald` layout files are updated only when either
  one is already installed, so a fresh install exposes one layout.
  A complete preflight rejects symlinks in every package destination root/target tree before copying.
  `--permissions` prints the complete disclosure without mutation: managed art writes `.cache/` and
  `mods/herdrmon/art/`, `--music` writes the user index under `<herdr-home>/herdrmon/music/`, and
  `--emulator` uses `cargo build --locked --release` under `tools/emulator/target/` before copying
  the binary to `<herdr-home>/herdrmon/bin/`.

## Watch out

- **The README's one-line agent prompt delegates the full installation contract here.** The
  installing agent reviews what gets installed or run, in two parts that fit one session (about
  130 KB to read, plus the call sites):
  1. **Read in full** the files that run with the person's rights or define what is installed:
     `tools/install.sh`, `tools/install.mjs`, `tools/lib/*.mjs`, `tools/build-art.mjs`,
     `tools/music-index.mjs`, `tools/editions/*.mjs`, `tools/subagents-hook.mjs`,
     `tools/subagents-install.mjs` (the agent hooks, run inside every connected agent session),
     `mods/herdrmon/play.sh`, `play.ps1`,
     `hook-files.cjs`, `mod.json`, `main.js`, `layouts/*.json`, `themes/*.json` and `KEYS.json`
     (plus `tools/emulator/` only when building with `--emulator`).
  2. **Audit the rest of `mods/herdrmon/`** (about 850 KB of UI code) by its capabilities, not
     line by line. A mod can only reach outside Herdr through `herdr` functions, so list every call
     with `grep -nE "\b(exec|hc|fetch|openUrl|writeTextFile|readTextFile|watchFolder|pickFiles)\(" mods/herdrmon/*.js mods/herdrmon/editions/*.js`
     and read each match in its function (where its arguments come from), and confirm that
     `grep -nE "child_process|require\(|\beval\(|new Function|import\(" mods/herdrmon/*.js`
     finds nothing. Say that this is how the large files were reviewed.

  Binary files (fonts, icons) are checked by path, size and hash. Docs, the wiki, tests,
  `production/` and `.github/` are never installed or run: listing them is enough. Then go
  straight on to install: don't stop to ask how to review. The agent then shows the
  permissions above. It must refuse a first install if `mods/herdrmon`, `layouts/herdrmon.json`,
  `layouts/herdrmon.svg`, compatibility `layouts/Herdrmon-Emerald.json` /
  `layouts/Herdrmon-Emerald.svg`, or `themes/Herdrmon-Emerald.json` already exists. Copying alone
  is insufficient because `kit.js`
  imports generated `art/emerald/manifest.js`: run `tools/install.sh`, check every installed mod
  (`herdr-app check mods/herdrmon` for this package), then switch with
  `herdr-app do layout.switch '{"name":"herdrmon"}'`. Herdr requires real files, not links.
- **Long steps run in a Herdr terminal, so progress is visible with any agent.** Start the
  installer, and later the soundtrack download, as a named herdr-core terminal; the person can watch
  it live in Herdr, and the agent follows it with blocking `hc wait` calls (no polling, no
  agent-specific tool). Use `node tools/install.mjs` on every platform (`tools/install.sh` needs a
  POSIX shell):

  ```sh
  hc run --bg --name herdrmon-install --cwd <checkout> -- node tools/install.mjs
  hc wait herdrmon-install --timeout 15 --json   # blocks up to 15 s, then returns its reason:
  #   "timeout": still running. hc read herdrmon-install | tail -n 1, post that line, wait again.
  #   "exit":    finished. exit_code 0 is success; otherwise show the person hc read's last lines.
  hc rm herdrmon-install                         # after the exit (don't use run --rm: it drops the exit code)
  ```

  In PowerShell, use `| Select-Object -Last 1` for `| tail -n 1` and put the command on one line.
  `hc` talks to herdr-core over a socket under `/run/user/$UID/herdr-core/` (Linux); an agent whose
  shell is sandboxed needs that path allowed, or runs its `hc` commands outside the sandbox.
  Post a one-line update after each wait ("[2/4] Baking art: Pokémon 150/386"). The installer
  prints `[i/n] Phase: step` lines; `--progress-json` (one JSON object per line) is for scripts,
  not for this. The art bake takes about 30 s.
- **Ask one plain question before the install: connect the person's agents?** The install
  connects them by default, so ask first, in these words or close to them, without file names:
  "Herdrmon can show what your agents and their helpers are doing, and pass them the settings you
  pick, such as working in a separate git worktree. It adds a small hook to each agent on this
  computer; you can turn it off any time in Herdrmon settings → WORK → Connect my agents. Connect
  them? (Yes is recommended.)" Yes, or no answer: run the installer as above. No: add
  `--no-agent-hooks`; the setting then stays off through updates until they turn it on. After
  the install, repeat the installer's plain lines about agents. When it names one step left for an
  agent (Codex asks its user to approve new hooks once, with `/hooks`), say it as written; Herdrmon
  also shows it once as a notification. The details, for a person who asks, are in
  [docs/agent-hooks.md](docs/agent-hooks.md) and `node tools/install.mjs --permissions`.
- **Offer the soundtrack once, after the layout works.** No audio is shipped and the installer never
  downloads any. Tell the person the player is empty, that the built-in tracklist matches the chapters
  of the Emerald soundtrack video in `mods/herdrmon/editions/emerald.js` (`soundtrack.source`), and that
  the audio is copyrighted, for personal use only. Only if they accept:
  1. Check for `yt-dlp`, `ffmpeg` and a player, and name what was found (`command -v`; `where.exe`
     on Windows). Players: macOS has `afplay` built in; Linux uses `ffplay` (in most ffmpeg
     packages), `mpv` or `cvlc` (`mpg123` only plays whole files, not single tracks); Windows uses
     `ffplay` or `mpv` from PATH, else Windows' own MediaPlayer. If anything is missing, show the
     command for their system and run it only after they agree: macOS `brew install yt-dlp ffmpeg`;
     Arch `sudo pacman -S yt-dlp ffmpeg`; Debian/Ubuntu `sudo apt install ffmpeg` plus
     `pipx install yt-dlp` (apt's yt-dlp is often too old for YouTube); Fedora
     `sudo dnf install yt-dlp ffmpeg` (ffmpeg from RPM Fusion); Windows
     `winget install yt-dlp.yt-dlp Gyan.FFmpeg` (includes `ffplay`). If ffmpeg comes without
     `ffplay`, install `mpv` the same way.
  2. Download into Herdr's music folder in a Herdr terminal (about 160 MB):

     ```sh
     hc run --bg --name herdrmon-soundtrack -- yt-dlp --newline --no-playlist -x --audio-format mp3 \
       --audio-quality 5 -o "<herdr-home>/herdrmon/music/emerald-soundtrack.%(ext)s" <soundtrack.source>
     ```

     Then the same loop as the installer: `hc wait herdrmon-soundtrack --timeout 15 --json`, post
     the last `[download] NN.N%` line on each `timeout`, and at `exit` check `exit_code` and
     `hc rm` it. `[ExtractAudio]` runs after the download reaches 100%.

     `<herdr-home>` is `~/.config/herdr-app` (macOS, Linux) or `%APPDATA%\herdr-app` (Windows).
  3. Index it the same way: `hc run --bg --name herdrmon-install --cwd <checkout> -- node
     tools/install.mjs --music <herdr-home>/herdrmon/music/emerald-soundtrack.mp3` (no `--tracks`
     needed), with the same wait loop; then switch to another layout and back so the player loads it.
- **Windows and WSL.** Herdr for Windows keeps its home in `%APPDATA%\herdr-app` even when its
  terminals run in a WSL distro. Run from WSL, the installer finds that folder through interop (or
  takes `HERDR_APP_HOME=/mnt/c/Users/<you>/AppData/Roaming/herdr-app`) and writes the soundtrack
  index with Windows paths; the mod then starts `play.ps1` as `powershell.exe`. CI runs the full
  install, indexing and playback (MediaPlayer and `ffplay`) on Windows.
- **The bundled tool is intentionally also an updater.** Existing Herdrmon users rerun
  `tools/install.sh`; it replaces only those canonical same-name package targets, deletes stale
  mod package files, updates the compatibility alias only when already installed, preserves
  unrelated layouts/mods/themes and
  `<herdr-home>/herdrmon/{music,sprites,saves,bin}`, and merely prints the switch command so closed
  GUI/headless updates still succeed. Before switching an existing install to `herdrmon`, merge
  the canonical `layout:herdrmon` section from `KEYS.json` when only the old scope is present.
  It is not the gallery agent's first-install conflict policy.
- **Access outside the package:** managed art generation fetches only the pinned
  `github.com/pret/pokeemerald` revision; `--decomp`, `--music`, sprite and ROM paths are explicit;
  the updater writes package targets and Herdrmon user-data folders listed above. Runtime reads
  terminal/space/repository metadata, runs local `git`, and uses `hc`/platform players for requested
  playback or replies. `gh` and `git fetch` are default-off; no `direnv`, home Music/Downloads scan,
  ROM, BIOS, or soundtrack is implicit. Files/Changes may keep scanning the selected folder after
  first open. Screenshot generation uses only a
  temporary fixture repository and never opens these panels on the source checkout.
- **Hidden panes and reply retention:** only while panes are `Hidden`, agent speech polling reads up
  to 160 lines from each non-idle agent terminal and tracked shell-result polling reads up to 80
  lines. Sending `Reply…` to a shell reads up to 40 lines as its baseline and stores that baseline
  in shared `herdrmon.shellRuns`; completed records currently age out on a later shell send rather
  than immediately, preserving cross-space result bubbles. `herdrmon.emuRecent` retains up to 10
  absolute ROM paths for the launcher's recent list.
- **Sanctuary reads:** only while its dialog/tab is actually visible, up to four concurrent
  `hc read --lines 160 --json` calls poll non-idle agent speech. `demo: true` and `checking()`
  use static fixtures and perform no terminal reads, Git execution, or background polling.
- The decompilation's sprite sheets differ: overworld sheets have 9 frames (no right-facing ones;
  the build mirrors the left ones into 12), some have fewer than a walk cycle, party icons are two
  32×32 frames stacked. Rayquaza's overworld frames are the coiled Sky Pillar pose, so it flies as
  its battle sprite.
- Sprites alternate frames with two layers on clamped opacity loops (no timers); the overworld
  redraws once a second only while a message is up.
- **Updates replace the files and keep the state.** Herdr never updates a layout from the
  gallery: people run `tools/install.sh` again. What they built up lives in `shared.json`
  (`herdrmon.levels`, `herdrmon.partners`, `herdrmon.towns`, `herdrmon.frame`, `herdrmon.animations`,
  `herdrmon.music`, versioned `herdrmon.panels`, `herdrmon.sanctuaryFilter`,
  `herdrmon.sanctuaryGroup`) and `~/.config/herdr-app/herdrmon/sprites/`, so keep those keys,
  the `herdrmon` mod name, canonical `herdrmon.json` / `herdrmon.svg`, and compatibility
  `Herdrmon-Emerald.json` / `Herdrmon-Emerald.svg` stable across
  versions; a change of shape reads the old value and migrates it, never starts over.
- Only the bar writes levels (it stays mounted when the overworld is hidden), so a finished task counts once however many copies show.
  Shared values are read-modify-write: commands fired faster than a frame can lose steps (pressing
  `frame` 20 times in a burst won't land on the same frame).
- The bar is a window-drag block: its controls stop the mouse-down so clicking doesn't drag.
- Music needs macOS (`afplay`) and an MP3 matching the tracklist in `editions/emerald.js`; without
  it the player hides and the track list says so.
- Limits: 12 towns before they repeat; 8 sub-agents shown around a trainer; 4 queued messages,
  5 s each.
- `kit.js` defines the party screen's status tags (`PAR`, `SLP`, `LV↑`) and an HP bar, but no role
  draws them yet: states are shown as the coloured status chip.
- `props.demo: true` on `bar`, `party`, and `world` replaces live data with fixed fixtures;
  an optional static `world.props.demoScene` selects Gym, Center, House, Arena, or Legends without
  reading or relabelling terminals. `tools/screenshots.sh` creates an isolated temporary Git
  repository, stages the demo in the running window, retakes screenshots, then restores the
  layout, selected space, and frame.

## Done when

- `tools/install.sh` bakes `mods/herdrmon/art/emerald/` and `herdr-app check mods/herdrmon`
  reports no error; `layout.switch {"name": "herdrmon"}` shows the layout.
- A new space gets the next free town and keeps it after a restart; SPACES lists every space
  with its town, and clicking one shows it and moves the overworld there.
- A Claude Code agent shows as a Charmander in its party card, its pane header and the overworld;
  a finished task raises its level by one and shows `CHARMANDER grew to Lv. 6!`; at 16 it shows as
  Charmeleon.
- A blocked agent gets the `!`, the message, a red `Needs you!` on its card and header, and the
  top bar's chip, which focuses it on click.
- Three working agents bring the drought, two blocked ones the rain; `herdr-app do
  herdrmon.rayquaza` flies Rayquaza across with its message.
- `Frame N` changes the frame around the terminal, the sign and the message box together.
- Files and Changes open/close beside the terminal from keys and enabled bar controls, remember
  the choice independently per space, and default to no visible top-bar controls.
- The eight scene maps and Route 117 Sanctuary bake with non-empty walk grids; compiled actor/effect
  anchors and zones validate, invalid scene plans fail closed, and dense Sanctuary casts page
  without overlapping entity tiles.
- With a soundtrack indexed, ⏯ plays, the track name advances on its own, and leaving the layout
  stops the `herdrmon-music` terminal.
