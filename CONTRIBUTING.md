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

After editing files in the repo, run `node tools/install.mjs` (or `tools/install.sh`) again and toggle layouts (`ctrl-shift-l` twice, or `herdr-app do layout.switch '{"name":"Herdrmon-Emerald"}'`) so Herdr reloads the updated mod. Never edit the installed copy in `~/.config/herdr-app/` directly.

## Verification Checklist

Run these before opening a PR:

```sh
for f in mods/herdrmon/*.js tools/*.mjs tools/lib/*.mjs tools/editions/*.mjs; do node --check "$f" || exit 1; done
node --test tools/spaces.test.mjs
node tools/wiki-lint.mjs --diff
sh tools/install.sh && herdr-app check mods/herdrmon
```

### Runtime Invariants to Watch

- **QuickJS step budget (`herdr-app check`):** `checking()` renders all 13 UI roles synchronously in one pass. Memoize heavy lookups and cap large grids (see `Sprites.filteredMons()` in `mods/herdrmon/sprites.js`).
- **`checking()` guards:** Never start background `cx.timer`, `cx.spawn`, `gitStore.subscribe`, `music.loadIndex`, or `nextCommand()` loops when `checking()` is `true`.
- **`demo: true` parity:** Roles with `demo: true` must never read or leak real spaces, paths, or terminals, and must not mutate `herdrmon.levels` or `herdrmon.recent`.
- **Stable state & gallery paths:** Keep `layouts/Herdrmon-Emerald.json`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, `preview.png`, and `shared.json` keys (`herdrmon.*`) backward-compatible.
- **Cross-platform parity (macOS, Linux, Windows):** Use `openUrl()` (`mods/herdrmon/kit.js`) rather than `exec("open", ...)`, respect `window()?.buttons` for traffic-light padding and window controls (`Bar`, `PartyHead`), and keep installers/duration probing in pure Node (`tools/install.mjs`, `tools/lib/music.mjs`).
- **Keep the LLM Wiki current:** Whenever you change `mods/`, `tools/`, `layouts/`, or `KEYS.json`, update the relevant pages in [`docs/wiki/`](docs/wiki/index.md) and append a dated bullet to [`docs/wiki/log.md`](docs/wiki/log.md).

## Adding a New Edition (Ruby, Sapphire, FireRed, Crystal…)

Herdrmon shares one mod engine across editions:

1. **Edition data:** Create `mods/herdrmon/editions/<key>.js` (towns, partner starter lines, trainer classes, jobs, wild pool, legendaries, soundtrack/town themes) and register it in `EDITIONS` inside `mods/herdrmon/kit.js`.
2. **Art build spec:** Create `tools/editions/<key>.mjs` pointing `tools/build-art.mjs --edition <key>` at the matching `pret/*` decompilation paths. (Gen 1/2 2bpp tile/map formats will need a reader in `tools/build-art.mjs`.)
3. **Layout & theme:** Add `layouts/Herdrmon-<Edition>.json` (setting `"edition": "<key>"` in block `props`) and `themes/Herdrmon-<Edition>.json`.
4. **Soundtrack:** Index user-supplied audio with `tools/install.sh --edition <key> --music <file-or-folder> [--tracks <timestamps>]` without committing copyrighted audio.

## Screenshots & Demo Mode

To refresh `preview.png` and `docs/{fly,sprites,rayquaza}.{png,gif}` safely in your running Herdr window:

```sh
sh tools/screenshots.sh
```

The script generates a temporary `Herdrmon-Demo.json` layout with `demo: true` across roles, stages a simulated Claude Code session, captures the screenshots (and optimizes them with ImageMagick if `magick` is installed), and restores your active layout, space, and window frame.

## Never Commit

The repo keeps `.gitignore` strict so generated or copyrighted files stay local:
- `mods/herdrmon/art/` (baked sprites/maps)
- `mods/herdrmon/music/` (indexed audio paths/metadata)
- `.cache/` (sparse `pret/*` decomp checkouts)
- Personal `~/.config/herdr-app/` state (`shared.json`, `herdrmon/sprites/`, `keys.json`)

## Pull Requests & Releases

- Keep PRs focused and include a short summary plus what you ran to verify.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for PR titles and commits on `main` (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`).
- Merging into `main` triggers [`.github/workflows/release-please.yml`](.github/workflows/release-please.yml), which opens or updates the release PR and publishes the GitHub Release when merged.
