# Herdrmon LLM Wiki

A cross-linked knowledge base for `herdrmon` contributors and coding agents. Kept synchronized with `mods/`, `tools/`, `layouts/`, and `KEYS.json`.

## Pages

- [Architecture & UI Roles](architecture-and-roles.md) — Canonical layout grid and hidden utility stack, compatibility alias, grouped settings/keys, mod entrypoint (`main.js`), all 19 UI roles, compact check fixtures, and `kit.js` primitives.
- [Model & Cast](model-and-cast.md) — `model.js` casting (standalone agent/sub-agent Pokémon, player trainer `Brendan`/`May`, townsfolk), terminal scene-label propagation, partner lines/evolutions, shiny rolls, jobs, and deterministic activity-scene demo fixtures.
- [Spaces, Git & PRs](spaces-git-and-prs.md) — `spaces.js`, `gitStore`, worktrees, Gym PR badges, pinning/sorting/Fly, plus per-space Files/Changes/SAVE utility panels and visible-only read-only history.
- [Overworld & Weather](overworld-and-weather.md) — shared `field.js` collision-safe placement/BFS, pure scene resolution/choreography, eight baked location maps, independent sub-agent encounters, scripted interiors, grouped face-offs, weather, and Route 117 Sanctuary.
- [Art & Music Pipeline](art-and-music-pipeline.md) — metadata-derived sparse map baking with asserted walk grids and compiled scene anchors/zones, music indexing/playback, install, and privacy-safe fixture screenshots.
- [State & Invariants](state-and-invariants.md) — persistent panel/Sanctuary state, keep-alive scan and visible-execution rules, opt-in network/cache bounds, check/demo privacy, updater invariants, and verification.

## Maintenance

- [Wiki Log](log.md) — Chronological append-only log of wiki ingests, updates, and lint passes.
- Lint script: `node tools/wiki-lint.mjs` (pass `--diff` to check whether code changes touched `docs/wiki/`).
- GitHub Wiki sync: `node tools/wiki-sync.mjs --push` (also runs automatically on `main` via `.github/workflows/wiki-sync.yml`).
- Agent guidance: [AGENTS.md](../../AGENTS.md), `.cursor/rules/llm-wiki.mdc`, and `.cursor/skills/wiki/SKILL.md`.
