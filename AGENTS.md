# Herdrmon Agent Guide

Start by reading [`docs/wiki/index.md`](docs/wiki/index.md) for a concise, cross-linked map of the codebase, UI roles, data model, pipelines, and runtime invariants.

## Key Rules

- **Keep the wiki current:** Whenever you change `mods/`, `tools/`, `layouts/`, or `KEYS.json`, update impacted pages in `docs/wiki/`, update `docs/wiki/index.md` if pages change, and append a dated entry to `docs/wiki/log.md`. Follow `.cursor/rules/llm-wiki.mdc` and `.cursor/skills/wiki/SKILL.md`.
- **Protect Herdr gallery compatibility:** Keep `layouts/Herdrmon-Emerald.json`, `themes/Herdrmon-Emerald.json`, `mods/herdrmon/`, `RECIPE.md`, and `preview.png` intact; never commit generated art (`mods/herdrmon/art/`) or soundtrack indexes (`mods/herdrmon/music/`).
- **Verify changes before finishing:**
  - `node --test tools/spaces.test.mjs`
  - `node tools/wiki-lint.mjs`
  - `sh tools/install.sh && herdr-app check mods/herdrmon`
