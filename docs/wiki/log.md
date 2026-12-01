# Wiki Log

Chronological, append-only record of ingests, updates, and lint checks.

- **2026-12-01 — Bootstrap (v0.8.0):** Created `docs/wiki/` (`index.md`, `log.md`, and 6 topic pages) covering the full `herdrmon` codebase through `v0.6.0` (top-bar tabs, sorting/pinning, split-pane tab grouping, demo pane screenshot parity), `v0.7.0` (shiny Pokémon for agents, sub-agents, and wild encounters), and `v0.8.0` (music missing-soundtrack hints, `--tracks` timestamps, and `--music <folder>` support). Added `AGENTS.md`, `.cursor/rules/llm-wiki.mdc`, `.cursor/skills/wiki/SKILL.md`, and `tools/wiki-lint.mjs`.
- **2026-12-01 — Contributing guide (#37):** Added `CONTRIBUTING.md` (local edit loop, verification checklist, adding editions, `screenshots.sh`, `.gitignore` rules, Conventional Commits + `release-please`), linked it from `README.md` and `docs/wiki/state-and-invariants.md`.
- **2026-12-01 — GitHub Wiki sync:** Added `tools/wiki-sync.mjs` and `.github/workflows/wiki-sync.yml` to mirror `docs/wiki/` onto the repository's GitHub Wiki tab (`Home.md`, `_Sidebar.md`, and topic pages).
- **2026-12-01 — Cross-platform & user music folder:** Moved soundtrack files/index storage to `<herdr-home>/herdrmon/music/`, replaced `tools/install.sh` with pure-Node `tools/install.mjs` (macOS/Linux/Windows), added WAV/AIFF/FLAC/ffprobe duration probing, added Linux (`ffplay`/`mpv`/`cvlc`) and Windows (`play.ps1` PowerShell `MediaPlayer`) playback, added `openUrl()` in `kit.js`, and added Linux/Windows window controls (`window()?.buttons === false`) in `Bar`/`PartyHead`.
- **2026-12-01 — Sound effects toggle:** Added opt-in `Sound effects` toggle (`herdrmon.sfx`, default Off) in `Options` wired to `playSound("done" | "blocked")` in `World.observe()`.
