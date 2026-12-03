# Herdrmon LLM Wiki

A cross-linked knowledge base for `herdrmon` contributors and coding agents. Kept synchronized with `mods/`, `tools/`, `layouts/`, and `KEYS.json`.

## Pages

- [Architecture & UI Roles](architecture-and-roles.md) — Canonical layout grid and two-panel utility stack, compatibility alias, responsive tabs, grouped settings/keys, mod entrypoint (`main.js`), all 18 UI roles, compact check fixtures, and `kit.js` primitives.
- [Model & Cast](model-and-cast.md) — `model.js` casting (standalone agent/sub-agent Pokémon, player trainer `Brendan`/`May`, townsfolk), terminal scene-label propagation, partner lines/evolutions, shiny rolls, jobs, and deterministic activity-scene demo fixtures.
- [Spaces, Git & PRs](spaces-git-and-prs.md) — `spaces.js`, versioned stale-while-revalidate `gitStore`, semantic status chips, worktrees, Gym PR badges, pinning/sorting/Fly, plus default-off Files/Changes controls and per-space panel state.
- [Overworld & Weather](overworld-and-weather.md) — shared `field.js` collision-safe placement/BFS, doorway entrance choreography, terrain-aware Legends staging, pure scene resolution, eight baked location maps, independent sub-agent encounters, grouped face-offs, weather, and Route 117 Sanctuary.
- [Art & Music Pipeline](art-and-music-pipeline.md) — metadata-derived sparse map baking with asserted land/water terrain and compiled scene anchors/zones, music indexing/playback, install, and privacy-safe fixture screenshots.
- [State & Invariants](state-and-invariants.md) — persistent panel/Sanctuary state, keep-alive scan and visible-execution rules, opt-in network/cache bounds, check/demo privacy, updater invariants, and verification.

## Maintenance

- [Wiki Log](log.md) — Chronological append-only log of wiki ingests, updates, and lint passes.
- Lint script: `node tools/wiki-lint.mjs` (pass `--diff` to check whether code changes touched `docs/wiki/`).
- GitHub Wiki sync: `node tools/wiki-sync.mjs --push` (also runs automatically on `main` via `.github/workflows/wiki-sync.yml`).
- Agent guidance: [AGENTS.md](../../AGENTS.md), `.cursor/rules/llm-wiki.mdc`, and `.cursor/skills/wiki/SKILL.md`.
