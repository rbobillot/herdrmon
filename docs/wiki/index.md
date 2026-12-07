# Herdrmon LLM Wiki

A cross-linked knowledge base for `herdrmon` contributors and coding agents. Kept synchronized with `mods/`, `tools/`, `layouts/`, and `KEYS.json`.

## Pages

- [Architecture & UI Roles](architecture-and-roles.md) — Canonical layout grid and two-panel utility stack, compatibility alias, responsive tabs, grouped settings/keys, mod entrypoint (`main.js`), all 19 UI roles, compact check fixtures, and `kit.js` primitives.
- [Model & Cast](model-and-cast.md) — `model.js` casting (standalone agent/sub-agent Pokémon, player trainer `Brendan`/`May`, townsfolk), partner lines/evolutions, Emerald PRNG and persisted PID rolls, Trainer Card, terminal scene labels, and deterministic demo fixtures.
- [Subagents & Agent Hooks](cursor-and-subagents.md) — agent-agnostic hook core with per-agent adapters (Cursor, Claude Code, Codex, Gemini CLI, OpenCode, Pi, custom), default-on distribution with the Connect my agents switch and Codex approval tracking, Cursor root status, the worktree policy, the installer and transcript parser, subagent and metadata-only `hc send` record schemas, QuickJS store and expiry invariants, and [the onboarding & prompt guide](../cursor-subagents-onboarding.md).
- [Spaces, Git & PRs](spaces-git-and-prs.md) — `spaces.js`, versioned stale-while-revalidate `gitStore`, semantic status chips, worktrees, Gym PR badges, pinning/sorting/Fly, plus default-off Files/Changes controls and per-space panel state.
- [Overworld & Weather](overworld-and-weather.md) — collision-safe shore placement and dry trainer paths, Surf encounters, declared and observed interactions, Town/Arena/Legends choreography, Poké Ball effects, evolutions, weather, dialogue, Route 117 Sanctuary, and PC Boxes.
- [Art & Music Pipeline](art-and-music-pipeline.md) — sparse map baking with terrain, Surf pools and scene geometry, walker/effect/battle sprites, music indexing/playback, install, and fixture screenshots.
- [Pokémon Emerald Lore & Mechanics](emerald-lore-and-mechanics.md) — canonical `pret/pokeemerald` reference for Gen 3 LCG (`seed = 0x0`), TID/SID shininess, capture balls, evolution, Surf encounters, dialogue, Sootopolis and the Battle Arena referee; distinguishes the original rules from Herdrmon's adaptations.
- [State & Invariants](state-and-invariants.md) — persistent PID, panel, and Sanctuary state, roll migration and pruning, dialogue focus and greeting session history, keep-alive scans, opt-in network/cache bounds, check/demo privacy, updater invariants, and verification.

## Maintenance

- [Wiki Log](log.md) — Chronological append-only log of wiki ingests, updates, and lint passes.
- Lint script: `node tools/wiki-lint.mjs` (pass `--diff` to check whether code changes touched `docs/wiki/`).
- GitHub Wiki sync: `node tools/wiki-sync.mjs --push` (also runs automatically on `main` via `.github/workflows/wiki-sync.yml`).
- Agent guidance: [AGENTS.md](../../AGENTS.md), `.cursor/rules/llm-wiki.mdc`, and `.cursor/skills/wiki/SKILL.md`.
