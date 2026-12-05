# Reproduce the Herdrmon field guide

You are my video editor, sound editor and build engineer, starting a fresh agent session in my `herdrmon` repository on macOS. Produce the finished video locally; don't stop at a script, storyboard or instructions. You don't need the previous chat. Unless I give you specific changes, **reproduce the approved English feature described here**, not a new interpretation. If Herdrmon's UI has changed since, keep the *intent* of every shot and re-record and re-time it against the current UI (see "When the UI has changed").

## What I want to watch

Show a developer why I use Herdrmon: when I start an agent, a Pokémon appears; when someone needs me, I can see who it is and answer without hunting through tabs. The first minute must work as a demo on its own. Start on the action, not a title card. End by switching from a real Pokémon game back to the same coding task.

It's a product demo, so **it must be very easy to follow**:

- **Every UI change has a visible cause.** When the narration says "hide the panes", the viewer sees a macOS mouse pointer go to the real control (Herdrmon → Work → Panes → Hidden) and click it; the UI responds on that frame. Nothing changes on its own. A shortcut that has no on-screen control at the recorded size is shown as keycaps (⌃ ⇧ 2 · Changes).
- **The pointer points at what the voice names** ("Claude", "Mudkip", "its subagents", "the people standing around them", "a little emote"), then gets out of the way.
- **Every chapter starts by answering "why are we here?"** Transitions follow a real workflow: terminal → town → someone needs me → answer → more features → customization → sound → Pokémon Blue → back to work.
- Warm, specific, a little playful, like me showing a friend something I built. Dark emerald "HERDRMON / FIELD GUIDE" design, restrained cuts and punch-ins, readable captions that never cover the action, crisp pixel art.
- Music under the film is an **original Gen 3-style score** (`score.py`: GBA-like pulse lead and arpeggios, 4-bit wave bass, pads, noise drums in D major; no Pokémon melody quoted). It runs continuously, dips to 42% under every line, fades out for the Littleroot excerpt and resolves on the closing card. The approved level is `score.LEVEL = 0.5`, quiet enough to sit well behind the voice; I lowered it twice by ear. To make it louder or quieter, change only `LEVEL` and re-render. Never put game soundtrack under the film: Nintendo's video guidelines exclude plain copies of game music. `film.py --score plucks` restores the older quiet bed.
- Most of the screen time is **moving footage of the real app** (approved cut: 93.2%). The regular/shiny comparison and the closing card (pixel "Prompt Ball" logo: a Poké Ball whose button is `>_`) are the only graphic inserts.

## Approved sequence and narration

Each quoted line is one replaceable take. Captions show the written text; `en.say` in `film.json` respells words the voice model mispronounces (Littleroot → "Little Root", "Herdr pane" → "Herder pane", the Mudkip aside → commas). In a later revision, start from the current `film.json` plus my requested changes; don't revert to this text.

1. **First encounter.** The real agent launch; the partner appears. — "I just started an agent. See that little Pokémon that popped up? That's it." *(my real recording)*
2. **The team.** Split view; pointer on the terminal, then Claude's card, Mudkip's card, along the three subagent rows, then the `fix login` tab. — "This is Herdrmon. My terminal is still right here. The difference is, now I can see who's working." / "On the left, Claude is fixing the login. Mudkip (well, Codex), just below, is working on the database." / "The smaller entries tucked under Claude are its subagents. That's the whole team, not just the tab I happen to have open."
3. **Talk to the town.** Click **Herdrmon** → **Work** tab → **Panes: Hidden** (lands as the line ends) → click away; point at the agents, then the townsperson, then the **"?" emote over Mudkip**; click Mudkip: the trainer walks over and its real question opens in the **bottom dialogue** ("Apply migration 014_add_sessions.sql to local dev DB? (y/n)") with ▶ REPLY / OPEN PANES. — "Now let's hide the panes. It's right here, in the Herdrmon menu." / "The Pokémon are my agents. The people standing around them? Those are my shell sessions." / "A little emote tells me where to look. Talk to someone and the message opens at the bottom, just like in Emerald."
4. **Your move.** Same continuous take: hover **OPEN PANES**, click **REPLY** (dialogue closes, Reply opens beside the click, addressed to Mudkip), type "Yes, run it.", click **Send**, point at **1 NEEDS YOU!**. — "If I want the details, I can open its terminal. Or I just answer right here in town." / "That's the bit I use all day: finding the one session that actually needs a decision."
5. **Sneak peek.** Herdrmon → **Tools** → Play Sootopolis demo; Groudon and Kyogre (with agent nameplates) face off. Don't describe the fight: it previews an upcoming feature. — "The menu has a few more cool features. And here's a sneak peek of what's next: soon, your agents will be able to challenge each other." / "It's just a preview for now. My terminals keep running underneath."
6. **Town map.** Click the town sign (**PETALBURG CITY**) → Fly map with every town folded; point at map pins, rest on the Petalburg row ("a town click flies there"), click its **▸** so its worktrees fold out, point along them; then **⌃⇧2** Changes and **⌃⇧1** Files open as the Emerald **Bag** (the default Files & Changes style: item icons with file-type logos, red rounded selection), and **⌃⇧↵** magnifies the panel beside the terminal (the overworld steps aside). — "Each workspace is a town in Hoenn. When I want to switch projects, I pick a destination on the map." / "Related Git worktrees share a town. Open Changes or Files, and your project shows up like your Bag in Emerald."
7. **Route 117 Sanctuary.** Click **1 working**; the loaded meadow *inside the modal* with the bottom dialogue ("FIX LOGIN: Charmeleon is working."); click **Filter** → blocked: only Mudkip, "MIGRATE DB: Mudkip needs you!". — "And if I lose track of everyone? The Sanctuary brings Pokémon from different towns into one place." / "I can filter for the ones that need me, instead of checking terminals one by one."
8. **Make it yours.** Herdrmon (Look) → Ruby → Sapphire → May → window frame ▸ twice → **Agent sprites…**; in the picker point at Gen 1/2/3, a sprite, then **+ Upload sprite…**. — "I like the green Emerald look. You can pick Ruby or Sapphire colors instead, switch between Brendan and May, and change the window frames." / "The fun choice is your partner. Pick from the first three generations, or give an agent a sprite of your own."
9. **Shinies.** Regular vs shiny Treecko card; then Herdrmon → Tools → hover **1/128** → click → **Emerald 1/8192**. — "Look for the gold star. A partner can be shiny. The default odds are one in a hundred and twenty-eight." / "Want them really rare? Switch to the original Emerald odds, or turn shinies off entirely."
10. **Evolution.** Silhouette and reveal, shiny Treecko → Grovyle (no pointer). — "Finishing work earns levels. Watch the silhouette: that shiny Treecko is evolving into Grovyle. Same partner, new form."
11. **Sound.** Herdrmon → **Sound** tab → volume − / + → **Tracks ›** → track list, row 006 → click **▶**: the visible Play → Pause frame is where the music starts. — "You can hear when an agent finishes or needs you. Music is separate: bring your own tracks and control playback from the layout." / "Listen. That's Littleroot Town, from Pokémon Emerald." Then **4.5 s of "Littleroot Town" alone after the voice**, from my Emerald OST at **04:54.813667–04:59.313667**, first note on the measured Pause frame; caption `[Music: Littleroot Town — Pokémon Emerald]`.
12. **Pokémon Blue.** Herdrmon → Tools → **Play ROM…** → launcher → click **Open in Tab…** → the French **VERSION BLEUE** title, real walking through Bourg Palette until Prof. Chen stops the player; Herdr tab, pane title, GB badge, Save/Load legible; click the `fix login` tab to return. — "And yes, there's an optional emulator. Open your own Game Boy, Game Boy Color, or Advance cartridge file in a window or a tab." / "That's my copy of Pokémon Blue running right inside a Herdr pane. I can save my place, then get right back to work."
13. **Sign-off.** Prompt Ball closing card; let it breathe. — "I wanted to bring my love of Pokémon into a tool I use every day. That's why I made Herdrmon."

Reference export: **170.30 s**, 13 named chapters, 1920×1080 at 24 fps, H.264 + 48 kHz stereo AAC, burned-in captions and a separate SRT; two-chapter review cut **32.50 s**. For revised text or a changed UI, use measured timings, not these.

## Inputs and rules

- Start at the repository root. Read `AGENTS.md`, `docs/wiki/index.md`, `production/demo/README.md`. `production/demo/film.json` is the edit (lines, cuts, trims, crops, weights); `pointer.json` holds the pointer tracks and keycaps per take; `film.py` renders. `story.json`/`render.py` are old pilots — don't deliver a French cut or an older cut.
- The film shows Herdrmon features that may still be uncommitted in this working tree: the Emerald **Bag** as the default Files & Changes style (file-type logos, red rounded selection, `⌃⇧↵` fullscreen beside the terminals), the Fly map's foldable town groups, and the Sanctuary's bottom dialogue. Record from this tree, not from an older release; `sh tools/install.sh` installs it into Herdr.
- Locked takes: `.cache/herdrmon-demo/pointer-feature/` (current). `approved-blue-feature/` and `approved-en-feature/` are earlier versions. Voice: `.cache/herdrmon-demo/{references,takes,lines}/` (my reference, my real opening take, cached readings). A clean clone lacks `production/demo/` if uncommitted and always lacks `.cache/` — restore them from my local backup, or reconstruct (and call it a reconstruction). Never substitute a generic narrator, homebrew ROM, stock footage or imitation soundtrack.
- Voice: `~/Downloads/record-en.mp3` is my English recording; the first line is my real performance. You may use **my voice for this local demo** via `voice.py` (pinned local MLX Qwen3-TTS; no fine-tuning, no upload). Keep the intention, pauses and my French accent; polish intelligibility only. Don't use `record-fr.mp3` or `Record-full.mp3` for English. You can't listen: for every new or re-voiced line, write an A/B WAV to `~/Downloads/Herdrmon-Demo/` and let me approve it.
- Game: `~/Downloads/ROMs/Pokemon - Version Bleue (France) (SGB Enhanced).gb` (temporary read-only copy, new game, never touch a personal save). Music: the single `~/Downloads/*Emerald*Full Soundtrack*XQ*.mp3` (Unicode normalization may vary). Keep voice, ROM, saves and soundtrack local; no upload, commit or PR unless I ask.
- Use disposable Herdr app/core sessions and the `potion-shop` fixture (the capture scripts do this) — never my desktop, real terminals, credentials or projects. **Never send synthetic mouse or keyboard events to my real display** (Herdr's own guide forbids it): the capture scripts fire app commands at scripted times, and `pointer.py` draws the pointer clicking the real control on that frame. Capture patches only the *private copy* of the mod so scripted opens land exactly where a real click would (Settings under "Herdrmon", Settings tabs switched in place, a Fly town's ▸ folded out in place, character clicks and REPLY through the real `onActorClick`/`confirmDialogue` handlers, the Sanctuary filter applied). Recording needs a macOS GUI session and runs outside the sandbox (it opens private Herdr windows; Metal is needed for the voice model).

## Build it

```sh
export PATH="$PWD/.cache/demo-env/bin:$PATH"   # Python 3.12 venv; else create it and install production/demo/requirements.txt
export HF_HUB_OFFLINE=1                         # once the voice model is cached
node tools/build-art.mjs                        # only if baked art is missing
MEDIA="$PWD/.cache/herdrmon-demo/pointer-feature"
OUT="$(mktemp -d "$PWD/.cache/herdrmon-demo/rebuild.XXXXXX")"
python production/demo/film.py --narration-only
python production/demo/film.py --footage "$MEDIA" --out "$OUT"
python production/demo/check_film.py --footage "$MEDIA" --out "$OUT"
python production/demo/chapter_preview.py sound cartridge "$OUT/Herdrmon-Music-and-Pokemon-Blue.mp4" --master-dir "$OUT"
python production/demo/pointer_review.py review "$OUT"            # every click, cropped from the encoded film
python production/demo/pointer_review.py review "$OUT" --hovers   # every pointing spot
python -m unittest discover -s production/demo -p 'test*.py'
```

Missing voice setup (run only what's missing):

```sh
python production/demo/voice.py reference en "$HOME/Downloads/record-en.mp3" \
  --text 'I just started an agent. See that little Pokémon that popped up? That’s it.'
python production/demo/voice.py take en "$HOME/Downloads/record-en.mp3" arrival 1 --feature
python production/demo/voice.py build en --feature
```

## When the UI has changed (or a take is missing)

Re-record into `.cache/herdrmon-demo/footage/`, then assemble a complete new media folder (copy the locked set, replace only what you re-recorded); never overwrite a locked folder.

```sh
python production/demo/capture_signature.py                       # real arrival, shiny evolution
python production/demo/capture_live.py hero town legends-menu fly-menu sanctuary customize shiny panels-menu emulator-menu
python production/demo/capture_ost.py                             # Sound chapter with the real album, measured Play frame
python production/demo/capture_pokemon.py && python production/demo/capture_return.py
```

1. **Keep each take's story, not its numbers.** Take plans live in `capture_live.py` (`plan()`), `capture_ost.py`, `capture_pokemon.py`, `capture_return.py`. If a control moved, was renamed, or now needs another step, change the plan so the take still shows the same action through the *current* real controls; if the product gained a better path, use it and tell me. Keep the town/answer take continuous and timed to the narration, and pace the panels take (⌃⇧2, ⌃⇧1, ⌃⇧↵ about 1.9 s apart) the same way, so the edit plays them at speed 1 and every keycap stays readable. If a private-copy patch no longer applies, `capture_live.py` stops with "Cannot patch…": update the patch to the new code, don't drop it.
2. **Review decoded footage**, not logs: contact sheets of each take; check the meadow and bottom dialogue are loaded, popups open where a click would put them, nothing else on screen moved (a window manager once resized the window mid-take — retake if so).
3. **Re-measure positions:** `python production/demo/pointer_review.py --footage <media> grid <clip> <t> …` writes gridded frames (5% lines) to `.cache/herdrmon-demo/pointer-review/`. Read each control's centre as fractions of the frame and update `pointer.json`: `[t, x, y, "click"]` on the exact action time (the take sidecar's `action_times`), a short approach key ~0.15 s before, `[t, x, y]` for pointing, `[t, x, y, "hide"]` to fade out. Keycaps: `"keys": {"clip": [[t, "⌃ ⇧ 2", "Changes"]]}`.
4. **Re-time cuts** in `film.json`: chapter durations come from the narration (`film.py --narration-only`, and print cue times with `render.timeline`). Choose `in`/`out` and `weight`s so each click lands on the words that describe it, at a speed near 1 (allowed 0.48–2.1); keep every clicked control inside the cut's `crop`. The Sound chapter's cuts use measured frame marks; if its Settings or track list move, update the probes in `capture_ost.decoded_cues()` (it fails loudly instead of guessing).
5. Render, then run both `pointer_review.py review` galleries and **look at them**: every click must sit on its control with the UI reacting under it; every pointing spot on the thing named. Fix and re-render; don't waive a failed check.

## Verify, then deliver

Watch the encoded contact sheet (`.cache/herdrmon-demo/feature-proof.jpg`) and the pointer galleries. Check: captions never cover the action; the score stays behind the voice and is silent during the excerpt; the voice finishes before the excerpt; the music matches the supplied WAV and starts on the Pause frame; the player really walks in Pokémon Blue; the film returns to the terminal; the Sanctuary and the first minute read well at normal size. If you changed `mods/`, `tools/`, `layouts/` or `KEYS.json`, also follow `AGENTS.md` (wiki, tests, `herdr-app check`).

Put these four verified files in `~/Downloads/Herdrmon-Demo/`, first moving the existing release into a dated `Backup-…/` folder (leave pilots and `Previous/` alone), and return clickable local links to the full movie and the review cut:

- `Herdrmon-Feature-EN.mp4`
- `Herdrmon-Feature-EN.srt`
- `Herdrmon-Feature-EN.edit.json` (cuts, source hashes, sample-accurate music cue, `"score": "gen3"`)
- `Herdrmon-Music-and-Pokemon-Blue.mp4`

For a text change, edit only the requested `en.lines` (and `en.say` if needed); unaffected readings and picture are reused. A real pickup: `voice.py take en <file> <shot> <1-based-line> --feature`. Preserve `.cache/herdrmon-demo/` locally: the prompt describes the performance, but the cached WAVs and locked takes *are* the performance.
