---
name: wiki
description: Maintain and query the Herdrmon LLM Wiki (docs/wiki/) using ingest, lint, and query workflows. Use when updating docs after code changes, auditing wiki freshness, or answering codebase architecture questions.
---

# Herdrmon Wiki Skill

Manage the knowledge base in `docs/wiki/` without disturbing Herdr store/gallery artifacts (`layouts/`, `mods/`, `RECIPE.md`, `preview.png`).

## Workflows

### 1. Ingest (after new features, PRs, or design changes)
1. Inspect the diff or changed files (`git diff` / `git show` / touched files under `mods/`, `tools/`, `layouts/`, `KEYS.json`).
2. Read `docs/wiki/index.md` and the relevant topic pages (`architecture-and-roles.md`, `model-and-cast.md`, `spaces-git-and-prs.md`, `overworld-and-weather.md`, `art-and-music-pipeline.md`, `state-and-invariants.md`).
3. Verify every symbol name, file path, CLI flag, and `shared.json` key against the actual source files.
4. Update the impacted topic pages with concise, cross-linked prose/tables, update `docs/wiki/index.md` if pages were added/renamed, and append a dated entry to `docs/wiki/log.md`.
5. Run `node tools/wiki-lint.mjs`.

### 2. Lint (audit health and freshness)
1. Run `node tools/wiki-lint.mjs` (and `node tools/wiki-lint.mjs --diff` when reviewing uncommitted or branch changes).
2. Spot-check symbols and `shared("herdrmon.*")` keys in `mods/herdrmon/` and `tools/` against the wiki pages to catch stale descriptions, missing roles, or changed CLI flags.
3. Fix any broken links, unindexed pages, or stale facts, and append a lint entry to `docs/wiki/log.md`.

### 3. Query (answer codebase questions & file insights back)
1. Start at `docs/wiki/index.md`, follow links to the relevant topic pages, and cross-check critical details in the source files.
2. Answer clearly with file/symbol references.
3. If answering the question uncovered a non-obvious invariant or gap not yet documented in `docs/wiki/`, fold that insight back into the relevant wiki page and log it in `docs/wiki/log.md`.
