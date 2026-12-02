# Security Policy

## Supported releases

Security fixes are made on the latest published Herdrmon release. Older releases may be used for rollback, but they are not maintained with backported fixes.

## Reporting a vulnerability

Please use [GitHub private vulnerability reporting](https://github.com/rbobillot/herdrmon/security/advisories/new). Do not publish exploit details in a public issue. Include the affected version, platform, reproduction steps, impact, and any suggested mitigation. The maintainer will acknowledge the report and coordinate disclosure after a fix is available.

## Local execution and data access

- Runtime PR lookup and periodic `git fetch` are off unless `herdrmon.net` is explicitly `true`. Enabling them runs `gh pr view` and a direct, non-interactive `git fetch` in detected local repositories.
- Local repository discovery runs `git rev-parse` and `git status` and watches local `.git` directories. Herdr APIs provide terminal, pane, space, and shared-state metadata to the mod.
- The utility panel uses Herdr's shipped Files and Changes mods. Because Herdr keeps hidden mods alive, their folder/diff scanning may continue after first open; Changes can run write operations such as `git add -A` and `git commit` when the user clicks those actions. Herdrmon's SAVE journal is separate and read-only: while both its panel and window are visible it runs bounded `git rev-parse` and `git log --all -n 200`, including through Herdr's remote-machine `on` execution option when the focused space is remote.
- While panes are `Hidden`, agent speech polling reads up to 160 terminal lines and tracked shell-result polling reads up to 80 lines. Visible Sanctuary views also read up to 160 lines per non-idle agent with at most four reads in flight. Sending `Reply…` to a shell reads up to 40 lines as a baseline and stores it in shared `herdrmon.shellRuns`; completed records currently age out on a later shell send so results survive cross-space navigation.
- `checking()` and `demo: true` roles do not execute Git, read live terminals/spaces, or start polling. Promotional screenshots use an isolated temporary Git fixture rather than the current repository.
- Soundtrack playback uses `hc` and the platform player documented in `README.md`. The installer discovers audio only from an explicit `--music` path or `<herdr-home>/herdrmon/music/`; it does not scan `~/Music` or `~/Downloads`, and writes generated indexes under that Herdrmon music directory.
- Optional emulator installation invokes `cargo build --locked --release`, writing build output under `tools/emulator/target/` before copying the binary under `<herdr-home>/herdrmon/bin/`. Users choose ROMs explicitly; saves remain under `<herdr-home>/herdrmon/saves/`, while shared `herdrmon.emuRecent` retains up to 10 absolute paths to recently launched ROMs.
- Art generation writes its managed pinned `pret/pokeemerald` checkout under `.cache/` and runtime files under `mods/herdrmon/art/`; it does not execute upstream files. A user-supplied `--decomp` directory is an explicit trusted-local-source override and its sparse settings are not changed.

Run `node tools/install.mjs --permissions` for the installer disclosure without filesystem mutation or subprocess execution.

## Updates and supply chain

`tools/install.mjs` is intentionally a same-name updater: rerunning it replaces the installed `mods/herdrmon/`, canonical `layouts/herdrmon.json` / `layouts/herdrmon.svg`, and `themes/Herdrmon-Emerald.json`; compatibility `layouts/Herdrmon-Emerald.json` / `layouts/Herdrmon-Emerald.svg` are updated only when already present, so a fresh install exposes one layout. Unrelated targets and `<herdr-home>/herdrmon/{music,sprites,saves,bin}` are preserved. Before any package copy, the installer rejects symlinks in relevant destination roots and target trees so recursive synchronization cannot write outside the resolved Herdr destination. Gallery installing agents must separately follow `RECIPE.md` and refuse name conflicts for a first install.

CI pins GitHub Actions to immutable commits and checks JavaScript, tests, gallery metadata, wiki freshness, Rust 1.85 formatting/tests/Clippy, dependencies, and secrets. Release candidates still require a real-host `sh tools/install.sh && herdr-app check mods/herdrmon` because hosted runners do not include Herdr.
