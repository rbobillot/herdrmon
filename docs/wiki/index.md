# Herdrmon LLM Wiki

A cross-linked knowledge base for `herdrmon` contributors and coding agents. Kept synchronized with `mods/`, `tools/`, `layouts/`, and `KEYS.json`.

## Pages

- [Architecture & UI Roles](architecture-and-roles.md) — Canonical layout grid (`layouts/herdrmon.json`), compatibility alias, grouped sprite-guided settings and keys dialogs, mod entrypoint (`main.js`), all 18 UI roles, compact all-role check fixtures, and `kit.js` rendering primitives.
- [Model & Cast](model-and-cast.md) — `model.js` casting (standalone agent/sub-agent Pokémon, player trainer `Brendan`/`May`, townsfolk), partner starter lines & evolutions, `shiny.js` 1-in-128 shiny rolls, townsfolk jobs, and `demo: true` fixtures.
- [Spaces, Git & PRs](spaces-git-and-prs.md) — `spaces.js` pure logic, `gitStore` 2-phase polling & folder watches, worktree nesting, Gym PR badges, pinning, sorting, `Fly`, and `SpaceMenu`.
- [Overworld & Weather](overworld-and-weather.md) — `world.js` collision-free walkable placement, standalone Pokémon, `Brendan`/`May` with the selected Emerald/Ruby/Sapphire outfit-and-chrome palette, running & Gen 3 Fly, tall-grass wild encounters, shiny sparkles, emotes, Groudon/Kyogre/Rayquaza weather, and animation gating.
- [Art & Music Pipeline](art-and-music-pipeline.md) — `build-art.mjs` sparse decomp baking (including `shinyIconPal`), `music-index.mjs` (`ranges`/`segments`/`files`), `play.sh`, `install.sh`, and `screenshots.sh`.
- [State & Invariants](state-and-invariants.md) — `shared.json` & `localStorage` keys, opt-in network and cache bounds, QuickJS step-budget limits, updater invariants, verification commands, and release workflow.

## Maintenance

- [Wiki Log](log.md) — Chronological append-only log of wiki ingests, updates, and lint passes.
- Lint script: `node tools/wiki-lint.mjs` (pass `--diff` to check whether code changes touched `docs/wiki/`).
- GitHub Wiki sync: `node tools/wiki-sync.mjs --push` (also runs automatically on `main` via `.github/workflows/wiki-sync.yml`).
- Agent guidance: [AGENTS.md](../../AGENTS.md), `.cursor/rules/llm-wiki.mdc`, and `.cursor/skills/wiki/SKILL.md`.
