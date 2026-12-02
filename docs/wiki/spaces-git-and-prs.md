# Spaces, Git & PRs

Workspace discovery, git worktree grouping, GitHub PR badges, town assignment, pinning, and sorting are split cleanly between pure helpers (`mods/herdrmon/spaces.js`, zero Herdr imports so `node --test` tests them directly) and the `gitStore` singleton (`mods/herdrmon/git.js`).

## Utility Panels (`bar.js`, `panels.js`, layout)

- `layouts/herdrmon.json` and the compatibility layout place an initially hidden `utility-panel`
  beside `arena`. Its `utility-stack` contains Herdr's shipped `files` and `changes` mods and
  Herdrmon's `git` role.
- The top-bar Files/Changes/Git knobs and `herdrmon.files` / `.changes` / `.git`
  (`ctrl-shift-1/2/3`) persist a versioned choice per space in `herdrmon.panels`. Switching spaces
  applies that saved choice over the stack's global active/hidden state; opening from `Hidden`
  panes restores `Split`. Closed-space entries are pruned only after machines finish loading.
- Herdr keeps hidden mods alive. Files and Changes may continue folder/diff scanning after their
  first open; Changes can run write operations such as `git add -A` and `git commit` when its UI
  actions are clicked. This behavior belongs to those shipped mods, not the read-only SAVE role.

## Read-only SAVE Journal (`history.js`, `history-model.js`)

- `repositoryContext()` selects the active/focused space and an active-tab pane cwd (falling back
  to the space folder), preserving `space.machine` as Herdr's remote `exec(..., { on })` target.
- Only while the window, `utility-panel`, and `utility-git` stack child are visible,
  `GitHistory` runs `git --no-optional-locks -c core.fsmonitor=false rev-parse --show-toplevel`
  followed by bounded `git ... log --all -n 200 --date=iso-strict
  --pretty=format:%x1e%H%x00%P%x00%an%x00%aI%x00%s`. It rechecks visibility and focused context
  after each process before displaying results; it never fetches or mutates Git state.
- `parseGitLog()` handles record/NUL delimiters without shell parsing, and `layoutCommitLanes()`
  assigns at most eight colored graph lanes. `checking()` and `demo: true` return static rows and
  start no timers or processes.

## `gitStore` (`mods/herdrmon/git.js`)

- **Cache hydration and bounds:** Loads `localStorage["herdrmon.git.v1"]` synchronously at startup for instant frame-0 worktree grouping. `retainedCacheKeys()` (`network-policy.js`) bounds stale checkout metadata to the 200-entry policy while preserving every currently referenced checkout; associated `prs`, `checkedAt`, `revRetryAt`, `branchHint`, pending sets, and repo-keyed `fetchedAt` entries are pruned with it. `pruneCache()` reports actual removals so `tick()` persists and prunes folder watchers only when needed rather than writing `localStorage` every 350 ms.
- **Two-phase parallel scan:**
  1. Phase 1 (`probeRev`): pool of 10 running `git rev-parse --show-toplevel --path-format=absolute --git-common-dir` (local spaces prioritized ahead of remote machines), streaming `notify()` via a 50 ms debounce.
  2. Phase 2 (`probeStatus`): pool of 6 running `git status --porcelain=v2 --branch` for `branch`, `ahead`, `behind`, `dirty`.
- **Event-driven refresh:** `watchFolder(commonDir)` triggers re-scans on local `.git` changes; `tick()` (350 ms) watches space/cwd changes, busy→idle command transitions, and machine readiness, with a 60 s visible-window fallback.
- **Network features (`netEnabled()`):** Off unless explicitly enabled (`shared("herdrmon.net") === true`), toggled in `Options` or `SpaceMenu`:
  - Direct `gh pr view --json ...` (pool of 4), cached with TTLs (`prTtl()`); repository `direnv` configuration is never executed.
  - Direct periodic `git fetch --quiet` (pool of 3, every 10 min, skipped when window inactive or repo has a working space), using credential helpers without clearing them plus `credential.interactive=never`, an unavailable `core.askPass`, and SSH `BatchMode=yes` from `gitFetchArgs()`.
- **Pure policy tests:** `tools/spaces.test.mjs` verifies default-off opt-in semantics, the shell-free fetch argument vector, preservation of credential helpers, and 1,000-key churn retaining at most 200 entries when the live set is within the limit.

## Pure Logic (`mods/herdrmon/spaces.js`)

- **Worktree nesting (`nestSpaces`, `toBlocks`, `collapseRows`):** Groups linked worktrees under their main checkout (same `[machine, commonDir]`), or inserts a collapsible `ghost: true` repo header when 2+ linked worktrees exist without a main checkout.
- **Gym PR badges (`parsePr`, `gymBadge`, `prTip`):**
  - Merged → `★#N` (`merged`)
  - Closed → `#N` (`closed`)
  - Draft → `#N` when passing/no checks, `✕#N` / `⚔#N` when failing/pending (`draft`)
  - Open → `✓#N` (`pass`), `✕#N` (`fail`), `⚔#N` (`pending`), or `#N` (`open`)
- **Pinning & Sorting (`pinKeyOf`, `SPACE_SORTS`, `sortBlocks`, `isSanctuarySpace`):**
  - Pin keys: `w:${w.id}` for spaces, `g:${r.g.repo}` for ghost repo groups (`shared("herdrmon.pinned")`).
  - The dedicated `"Pokemons"` Sanctuary space (`isSanctuarySpace()`) always sorts at the very top of `SPACES` above pinned and unpinned blocks regardless of sort mode; pinned blocks sort next, then remaining blocks sort by `manual` (original index), `recent` (`activeId` → `herdrmon.recent` → `tabs[].changed_at`), `name` (also sorts children alphabetically and updates `├─` / `└─`), or `status` (`blocked > working > done > idle`).
- **Town assignment (`assignTowns`):** Assigns Hoenn towns in first-seen order (`shared("herdrmon.towns")`), inherits main repo town for linked worktrees (`Route 101–134`), and prunes closed spaces once all machines finish loading (`m.layout !== "loading"`).

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Model & Cast](model-and-cast.md)
- [State & Invariants](state-and-invariants.md)
