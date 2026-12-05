# Contributing to Herdrmon

Welcome! Whether you're fixing a UI detail, adding tests, or building a new Pokémon edition, start by reading [`docs/wiki/index.md`](docs/wiki/index.md) (and [`DESIGN.md`](DESIGN.md) for the domain mapping).

## Local Setup & Edit Loop

Herdr loads images and hot-reloads mods only from real files inside its home directory (`HERDR_APP_HOME`, default `~/.config/herdr-app` on macOS/Linux or `%APPDATA%\herdr-app` on Windows), so `tools/install.mjs` (also wrapped by `tools/install.sh`) **copies** rather than symlinks:

```sh
git clone https://github.com/rbobillot/herdrmon
cd herdrmon
node tools/install.mjs    # bakes Emerald art on first run, then syncs mod/layouts/themes
```

Useful flags:
- `node tools/install.mjs --rebuild` — re-run `tools/build-art.mjs` before syncing
- `node tools/install.mjs --decomp <path>` — reuse an existing local `pret/pokeemerald` checkout
- `node tools/install.mjs --music <file-or-dir> [--tracks <file>]` — index a soundtrack into `<herdr-home>/herdrmon/music/`
- `node tools/install.mjs --permissions` — print the access/subprocess disclosure without side effects
- `node tools/install.mjs --emulator` — build the optional emulator with locked Cargo dependencies

After editing files in the repo, run `node tools/install.mjs` (or `tools/install.sh`) again, switch
to `main`, then switch back so Herdr reloads the updated mod:

```sh
herdr-app do layout.switch '{"name":"main"}' &&
  herdr-app do layout.switch '{"name":"herdrmon"}'
```

Never edit the installed copy in `~/.config/herdr-app/` directly.

## Verification Checklist

Run these before opening a PR:

```sh
for f in mods/herdrmon/*.js tools/*.mjs tools/lib/*.mjs tools/editions/*.mjs; do node --check "$f" || exit 1; done
node tools/gallery-audit.mjs
node --test tools/*.test.mjs
node tools/wiki-lint.mjs
node tools/wiki-lint.mjs --diff --strict
cargo fmt --manifest-path tools/emulator/Cargo.toml -- --check
cargo +1.85.0 test --locked --manifest-path tools/emulator/Cargo.toml
cargo +1.85.0 clippy --locked --manifest-path tools/emulator/Cargo.toml --all-targets -- -D warnings
sh tools/install.sh && herdr-app check mods/herdrmon
```

The real-host Herdr command is a release gate; hosted CI cannot substitute for it. PRs should list
the exact commands run and record any skipped platform/tool check explicitly.

### Runtime Invariants to Watch

- **QuickJS step budget (`herdr-app check`):** `checking()` renders all 19 UI role roots synchronously in one pass. Heavy roles use compact check-only fixtures; keep every stable `hm-check-role-*` wrapper and bound new grids without changing normal rendering.
- **`checking()` guards:** Never start background `cx.timer`, `cx.spawn`, `gitStore.subscribe`, `music.loadIndex`, or `nextCommand()` loops when `checking()` is `true`.
- **`demo: true` parity:** Roles with `demo: true` must never read or leak real spaces, paths, or terminals, and must not mutate `herdrmon.levels` or `herdrmon.recent`.
- **Stable state & gallery paths:** Keep canonical `layouts/herdrmon.json` / `layouts/herdrmon.svg`, compatibility `layouts/Herdrmon-Emerald.json` / `layouts/Herdrmon-Emerald.svg`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, `preview.png`, and `shared.json` keys (`herdrmon.*`) backward-compatible.
- **Cross-platform parity (macOS, Linux, Windows):** Use `openUrl()` (`mods/herdrmon/kit.js`) rather than `exec("open", ...)`, respect `window()?.buttons` for traffic-light padding and window controls (`Bar`, `PartyHead`), and keep installers/duration probing in pure Node (`tools/install.mjs`, `tools/lib/music.mjs`).
- **Keep the LLM Wiki current:** Whenever you change `mods/`, `tools/`, `layouts/`, or `KEYS.json`, update the relevant pages in [`docs/wiki/`](docs/wiki/index.md) and append a dated bullet to [`docs/wiki/log.md`](docs/wiki/log.md).

## Adding a New Edition (Ruby, Sapphire, FireRed, Crystal…)

Herdrmon shares one mod engine across editions:

1. **Edition data:** Create `mods/herdrmon/editions/<key>.js` (towns, partner starter lines, trainer classes, jobs, wild pool, legendaries, soundtrack/town themes) and register it in `EDITIONS` inside `mods/herdrmon/kit.js`.
2. **Art build spec:** Create `tools/editions/<key>.mjs` pointing `tools/build-art.mjs --edition <key>` at the matching `pret/*` decompilation paths. (Gen 1/2 2bpp tile/map formats will need a reader in `tools/build-art.mjs`.)
3. **Layout & theme:** Add `layouts/Herdrmon-<Edition>.json` (setting `"edition": "<key>"` in block `props`) and `themes/Herdrmon-<Edition>.json`.
4. **Soundtrack:** Index user-supplied audio with `tools/install.sh --edition <key> --music <file-or-folder> [--tracks <timestamps>]` without committing copyrighted audio.

## Screenshots & Demo Mode

To refresh just the [field-presence chapter](docs/field-presence.gif) and the beginning of the
[full walkthrough](docs/demo.gif), use a local Emerald art bake and ImageMagick 7:

```sh
node tools/field-demo.mjs
```

This offline fixture uses the same presence tracker and Poké Ball keyframes as the mod. It replaces
the previous chapter, keeps the rest of the tour, and never opens Herdr or reads terminal content.
Pass an output directory to preview both GIFs before updating the tracked copies. This command
does **not** retake UI frames: the earlier walkthrough still has the old floating speech cards
and a dark Sanctuary meadow. Use the GUI capture below to replace those chapters.

To retake the UI, install the current mod and baked art in the Herdr home used by the capture
window. For an isolated run, launch that window and run the script with the same separate
`HERDR_APP_HOME` and `HC_SESSION`, without inherited `HC_*` socket overrides. An app home alone
does not isolate Core's terminals. Preview the results before replacing the published assets:

```sh
sh tools/screenshots.sh /tmp/herdrmon-review
```

The script generates temporary `Herdrmon-Demo*.json` layouts with `demo: true` across roles and
static Gym/Center/House/Arena/Legends scene props, creates a fixture Git repository, and stages
a simulated Claude Code session there. It restores the prior layout, space and any same-name
demo layouts. Never point screenshot Files/Changes panels at a real project.

Check these three stills side by side:
- `overworld.png`: Hidden panes, small status emotes over the actors, no large speech cards.
- `dialogue.png`: the same town with the `demoGreet` shell greeting at the bottom, including **REPLY** and **OPEN PANES**. It is not the quick-reply popup.
- `sanctuary.png`: grass, paths or water must be visible **inside** the Route 117 overlay. A selected Pokémon speaks in the bottom dialogue box. Sprites on black terrain mean the map image has not loaded.

The script discards a warm-up frame and checks up to eight fresh frames per view. Captures are
staged until all three checks and the requested renders succeed; a timeout leaves existing
files alone. Run without the output directory to publish. GIF generation requires ImageMagick 7;
without it the script publishes PNGs only. To check a saved frame without connecting to Herdr:

```sh
node tools/capture-ready.mjs sanctuary /tmp/herdrmon-review/sanctuary.png
```

## Never Commit

The repo keeps `.gitignore` strict so generated or copyrighted files stay local:
- `mods/herdrmon/art/` (baked sprites/maps)
- `mods/herdrmon/music/` (indexed audio paths/metadata)
- `.cache/` (sparse `pret/*` decomp checkouts)
- Personal `~/.config/herdr-app/` state (`shared.json`, `herdrmon/sprites/`, `keys.json`)

## Pull Requests & Releases

- Keep PRs focused and include a short summary plus what you ran to verify.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for PR titles and commits on `main` (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`).
- Before release, require the `quality` workflow, the gallery audit, dependency/secret scans, Rust 1.85 checks, and one clean real-host install/check. Confirm generated art/music/cache/emulator targets remain untracked and the source revision in the generated manifest matches `tools/editions/emerald.mjs`.
- To rehearse rollback, check out the previous immutable release tag, rerun `sh tools/install.sh`, and run `herdr-app check mods/herdrmon`; the updater restores the canonical package targets while retaining user music, sprites, saves, and unrelated targets. If an update is interrupted, rerun the intended known-good tag before switching layouts.
- Merging into `main` triggers [`.github/workflows/release-please.yml`](.github/workflows/release-please.yml), which opens or updates the release PR and publishes the GitHub Release when merged.
