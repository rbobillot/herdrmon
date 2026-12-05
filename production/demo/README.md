# Herdrmon — English feature film

Starting a fresh agent session? Give it the [complete reproduction prompt](REPRODUCE-PROMPT.md). It includes the approved narration, shot list, private input locations, rebuild commands and delivery checks.

The active master is [`film.json`](film.json): English copy, chapter order, picture cuts, source trims, crop rectangles and pause lengths. The 2–3 minute feature follows a working terminal into town, through a conversation, and out to the wider region. The later chapters cover customization, shinies, evolution, music and the optional emulator. The earlier short pilots are separate; rebuilding this master does not rebuild or overwrite them.

## Rebuild or update the feature

From the repository root, with the Python environment described below:

```sh
export PATH="$PWD/.cache/demo-env/bin:$PATH"
python production/demo/film.py --narration-only   # print actual per-chapter timing
python production/demo/film.py                   # encode and decode-check the MP4
python production/demo/check_film.py             # audio levels, motion statistics and contact sheet
python production/demo/chapter_preview.py sound cartridge ~/Downloads/Herdrmon-Demo/Herdrmon-Music-and-Pokemon-Blue.mp4
```

Exports are in `~/Downloads/Herdrmon-Demo/`: `Herdrmon-Feature-EN.mp4`, its captions (`.srt`) and an edit report (`.edit.json`) with source hashes, timecodes and playback speeds. The audio cue has its own sample-accurate timeline entry. `check_film.py` compares the encoded music to the supplied WAV. Pass `--out DIR` to preserve an earlier revision. The MP4 also contains named chapter markers.

To revise one sentence, change its `en.lines` entry in `film.json`, then rerun the commands. Only changed readings are synthesized; human takes whose words still match retain priority. The editor derives cut times, captions and the music audition from the resulting WAV durations. If the voice mispronounces a word, add a respelling to that chapter's `en.say` map (for example `{"Littleroot": "Little Root"}`). Only the synthesized reading changes; captions keep the written word, and real takes still win. For an original pickup instead, use `python production/demo/voice.py take en my-take.wav SHOT 1 --feature`. No fresh reference is needed for routine copy changes. Back up the ignored `.cache/herdrmon-demo/` folder to preserve private voice references, actual takes, cached readings **and source footage**.

The current cut shows every action being done: a mouse pointer clicks the real control on the frame its scripted command fires, and shortcuts appear as keycaps. [`pointer.json`](pointer.json) holds those tracks per take (source seconds, normalized window coordinates; `pointer.py` draws them through each cut's trim, speed and crop). Under the narration plays an original Gen 3-style score from [`score.py`](score.py) (`--score plucks` for the older bed); the only game music is the labelled Littleroot audition. The click-driven takes (`town-live`, `legends-live`, `panels-live`, `emulator-live`, and re-recorded `look-live`, `shiny`, `ost-live`) are locked in `.cache/herdrmon-demo/pointer-feature/`; pass that directory to `film.py --footage` and `check_film.py --footage`. Capture patches only the private app copy so scripted opens land where a real click would (Settings under "Herdrmon", tabs switched in place, character clicks and REPLY through the real handlers). After a retake, re-measure control positions with `python production/demo/pointer_review.py grid CLIP T…` before editing `pointer.json`, and check the rendered film with `pointer_review.py review OUT` (every click) and `--hovers` (every pointing spot).

The takes and excerpt used for the earlier Blue revision are locked locally in `.cache/herdrmon-demo/approved-blue-feature/`. Pass that directory to both `film.py --footage` and `check_film.py --footage` to reproduce this version after new captures. The preceding English movie is in `~/Downloads/Herdrmon-Demo/Previous/field-guide-v1/`.

## Where the footage comes from

Raw takes live in `.cache/herdrmon-demo/footage/`. The opening is a real agent launch; the login task and roster are staged so no personal project appears. The cartridge chapter shows Pokémon Blue **inside Herdr**, with the surrounding UI in frame. The music chapter uses 4.5 seconds of “Littleroot Town” from the supplied Emerald soundtrack after the narrator stops speaking. The ROM, soundtrack, excerpt, and recordings remain local. Missing material fails the edit; the feature never substitutes the homebrew game, synthesized music, or documentation stills. The regular/shiny comparison and end card are deliberate graphic inserts.

```sh
python production/demo/capture_signature.py       # actual agent arrival and shiny evolution
python production/demo/capture_live.py            # generic window, launcher, overlays and UI actions
python production/demo/capture_ost.py --help      # soundtrack input, excerpt and recorded player
python production/demo/capture_pokemon.py --help  # ROM input and live Herdr pane
python production/demo/capture_return.py --help   # return from the game tab to the project
```

Capture uses the **locally baked Emerald art** (run `node tools/build-art.mjs` if absent). The app recordings need a macOS GUI session, `herdr-app` and `hc`. The arrival fixture also uses the local Claude Code executable without sending it a prompt. Capture scripts own private homes/cores or PTYs. They do not need to operate on an existing user's space. Check the meadow and bottom dialogue on the **recorded** frames before cutting refreshed media.

The README GIF is a separate, silent preview assembled from the earlier homebrew cut; it doesn't need a personal ROM or soundtrack. To regenerate it, run `python production/demo/walkthrough.py --footage .cache/herdrmon-demo/approved-en-feature --scenes .cache/herdrmon-demo/docs-current` after recording the activity scenes and Rayquaza with `tools/screenshots.sh`. This updates `docs/demo.gif` only.

## Archived short-pilot workflow

[`story.json`](story.json) and `render.py` reproduce the earlier short English/French drafts; they are not the current feature edit. Voice setup below is shared. Only the English reference is used for the active film.

## What to record

For a voice refresh, record **2–3 minutes each in French and English**. A quiet room, the same microphone and a consistent distance matter more than the file format. M4A, MP3 and WAV all work. Leave a beat between ideas. Don't put on a presenter voice or try to hide the French accent in English.

| Beat | Français | English |
|---|---|---|
| An ordinary day | « J’avais plusieurs terminaux ouverts… » Raconte ce qui t’a donné envie de créer Herdrmon. | “I had a few terminals open…” Tell the story that made you want to build Herdrmon. |
| Explain a real decision | Montre Gobou qui attend devant la migration. Comment décides-tu de répondre depuis la ville ou de retourner au terminal ? | Walk someone through Mudkip waiting for a database migration. What would make you reply from town, or open the terminal? |
| Let the voice move | Pose une question, laisse une pause, puis réponds. Raconte un moment qui t’a fait sourire. | Ask a question, pause, then answer it. Describe something about the project that made you smile. |
| Names, in context | Dis « Herdr », « Herdrmon », « Hoenn », « Pokémon » et « Sanctuaire » dans de vraies phrases. | Use “Herdr”, “Herdrmon”, “Hoenn”, “Pokémon” and “Sanctuary” in sentences, the way *you* pronounce them. |

End with one fresh sentence to keep out of the reference. For example: « Je laisse Gobou travailler, il me fera signe. » / “I’ll let Mudkip work. It’ll tell me when I’m needed.” Compare the real and generated readings of that sentence before settling on a voice. Don't judge likeness by transcription accuracy alone.

There is **no fine-tuning** in this workflow. The longer recording gives the editor a choice of clean, representative takes. Select a complete passage (typically 8–18 seconds) and give the model that excerpt and its *verbatim* transcript. Use a separate reference in each language. An actual reading of a final line can always replace the synthesis.

## Build or revise a cut

The reference configuration below is local to this checkout. Only source and copy belong in Git. Models are downloaded to the Hugging Face cache; no reference or narration is uploaded. The Python voice backend is for Apple Silicon; setup was tested with Python 3.12. The opening also uses the locally baked Emerald assets (`node tools/build-art.mjs` if absent).

```sh
# From the repository root, using Python 3.12 (a uv-managed 3.12 also works).
python3.12 -m venv .cache/demo-env
.cache/demo-env/bin/python -m pip install -r production/demo/requirements.txt
export PATH="$PWD/.cache/demo-env/bin:$PATH"

# Replace both the time range AND the quoted transcript with a real passage.
python production/demo/voice.py reference en ~/Downloads/voice-reference-en.m4a \
  --start 12.4 --seconds 10.1 --text 'The exact English words in this passage.'
python production/demo/voice.py reference fr ~/Downloads/voice-reference-fr.m4a \
  --start 8.3 --seconds 12.0 --text 'Les mots exacts de cet extrait en français.'

# Optional: use actual narration instead of a generated reading (shot, 1-based line).
python production/demo/voice.py take en ~/Downloads/record-en.mp3 arrival 1
python production/demo/voice.py take fr ~/Downloads/record-fr.mp3 arrival 1

python production/demo/render.py en
python production/demo/render.py fr
```

Exports default to `~/Downloads/Herdrmon-Demo/`; use `--out DIR` for a new revision. For example, edit only `reply.fr.lines[0]` in the shot with `"shot": "reply"` and rebuild `fr`. Existing lines reuse cached WAVs. Changing the reference invalidates synthetic lines **in that language**, but matching original takes still win. Changing the words of a recorded line detaches the old take automatically. `voice.py build en` generates just the narration without exporting a video. Once the model has been cached, set `HF_HUB_OFFLINE=1` to work disconnected.

Private references, transcripts, human takes and synthesized speech are in the ignored `.cache/herdrmon-demo/`. Keep a local backup of that folder if you want to reproduce today's voice exactly. The source copy alone is not a voice profile. A mild pitch-preserving `--pace 1.04` can tighten a cut; the renderer reports an out-of-range duration instead of silently cutting a sentence. Prefer shortening the copy to rushing the speaker.

## Review a voice revision

Pick a complete sentence that wasn't used as the model prompt. This produces a level-matched WAV: **actual performance first, short silence, then the local synthetic read**.

```sh
python production/demo/voice.py compare fr ~/Downloads/Record-full.mp3 \
  --start 160.9 --seconds 4.7 \
  --text 'Et il y a plein de features que je te laisserai découvrir, mais ça, c’est documenté.' \
  --out ~/Downloads/Herdrmon-Demo/Voice-AB-FR.wav
```

For an intelligibility check on the finished MP4, `review.py` compares each line with a local multilingual Whisper transcription. Install `pywhispercpp==1.5.1` and run `python production/demo/review.py fr path/to/cut.mp4 path/to/ggml-base.bin`. Inspect substitutions in context, particularly proper nouns. The check is not a test of identity.
