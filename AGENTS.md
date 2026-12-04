# Herdrmon Agent Guide

Start by reading [`docs/wiki/index.md`](docs/wiki/index.md) for a concise, cross-linked map of the codebase, UI roles, data model, pipelines, and runtime invariants.

## Key Rules

- **Keep the wiki current:** Whenever you change `mods/`, `tools/`, `layouts/`, or `KEYS.json`, update impacted pages in `docs/wiki/`, update `docs/wiki/index.md` if pages change, and append a dated entry to `docs/wiki/log.md`. Follow `.cursor/rules/llm-wiki.mdc` and `.cursor/skills/wiki/SKILL.md`.
- **Protect Herdr gallery compatibility:** Keep canonical `layouts/herdrmon.json` / `layouts/herdrmon.svg`, compatibility `layouts/Herdrmon-Emerald.json` / `layouts/Herdrmon-Emerald.svg`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, and `preview.png` intact; never commit generated art (`mods/herdrmon/art/`) or soundtrack indexes (`mods/herdrmon/music/`).
- **Verify changes before finishing:**
  - `node tools/gallery-audit.mjs`
  - JavaScript syntax: `for f in mods/herdrmon/*.js tools/*.mjs tools/lib/*.mjs tools/editions/*.mjs; do node --check "$f" || exit 1; done`
  - `node --test tools/spaces.test.mjs tools/evolution.test.mjs`
  - `node --test tools/install.test.mjs tools/gallery.test.mjs`
  - `node tools/wiki-lint.mjs`
  - `sh tools/install.sh && herdr-app check mods/herdrmon`
  - Emulator edits: `cargo +1.85.0 fmt --manifest-path tools/emulator/Cargo.toml -- --check`, `cargo +1.85.0 test --locked --manifest-path tools/emulator/Cargo.toml`, and `cargo +1.85.0 clippy --locked --manifest-path tools/emulator/Cargo.toml --all-targets -- -D warnings`.
