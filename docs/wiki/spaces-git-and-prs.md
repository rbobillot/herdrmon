# Spaces, Git & PRs

Workspace discovery, git worktree grouping, GitHub PR badges, town assignment, pinning, and sorting are split cleanly between pure helpers (`mods/herdrmon/spaces.js`, zero Herdr imports so `node --test` tests them directly) and the `gitStore` singleton (`mods/herdrmon/git.js`).

## Utility Panels (`bar.js`, `panels.js`, layout)

- `layouts/herdrmon.json` and the compatibility layout place an initially hidden `utility-panel`
  beside `arena`. Its `utility-stack` contains Herdr's shipped `files` and `changes` mods plus
  two Herdrmon `bag` blocks (`utility-bag-files`, `utility-bag-changes`); no history role.
- **Files & Changes style** (`herdrmon.panelStyle`, Options → Work, right below `Top-bar panels` and shown only once one of them is on): `Bag` is the default
  (`DEFAULT_PANEL_STYLE`); `Classic` shows Herdr's own mods; `Bag list` and `Bag` show the `bag` role (`bag.js`). `panelChildId()`
  (`panels.js`) maps a panel choice to the right stack child, and `Bar.syncPanels()` re-selects
  the open panel when the style changes. `bag.js` is adapted from Herdr's Apache-2.0 `files` /
  `changes` mods (notice in the file, `LICENSE-herdr-mods.txt`): it keeps their status scans
  (sharing Herdr's `herdr.repoStatus.v2` cache), folder watching, bounded previews, diff model
  and `git add -A` + `git commit` flow, and only changes what is drawn. `Bag list` turns the
  list into a Bag pocket (item icons, `▶` cursor, quantities) and keeps Herdr's diff, preview
  and commit look; `Bag` draws the whole panel as a Bag screen (Bag sprite on its Items or
  TMs & HMs frame, `◀ CHANGES ▶` / `◀ FILES ▶` pocket plate that switches panels, the list, and
  details in a filling text window). Items: Potion = modified, Poké Ball = added, Escape Rope =
  deleted, Full Heal = conflict; TM Case = folder, TM tinted by file type = file. Each item
  carries a mark on its bottom-right corner: the change's coloured `M`/`A`/`D`/`U`, or for files
  the language / tool logo on its brand colour (`fileBadge()` in pure `file-icons.js`: whole
  names like `package.json`, `Dockerfile`, `.gitignore`, `Cargo.toml` and tool configs first,
  then the extension; dark or light glyph by luminance; Simple Icons v16.36.0, CC0, in
  `icons/brands/`), else Lucide `file`/`folder`. `fileItem()` picks the TM's type tint. The
  selection is Gen 3's red rounded rectangle. Names use
  the UI font (the pixel font has capitals only). Demo/check runs use a fixed fixture and no Git.
- **Fullscreen** (`herdrmon.panel_full`, `ctrl-shift-enter`, or the Bag headers' `⤢`/`⤡`), like a
  magnifier: `setPanelFull()` (`kit.js`) snapshots `herdrmon.panelFull` (whether `world` was
  shown, the panel's px width), hides `world`, keeps the terminal `arena`, and gives `arena` and
  `utility-panel` `weight: 1` each so they share the full height half and half; toggling again
  restores the overworld and the panel width. Closing the panel and every `setPaneMode()` restore it first.
- The `herdrmon.files` / `.changes` commands (`ctrl-shift-1/2`) persist a versioned choice per
  space in `herdrmon.panels`. Matching top-bar controls are independently enabled through
  `herdrmon.panelShortcuts`; both default off and compact or hide as available width shrinks.
  Switching spaces
  applies that saved choice over the stack's global active/hidden state; opening from `Hidden`
  panes restores `Split`. Closed-space entries are pruned only after machines finish loading.
- Herdr keeps hidden mods alive. Files and Changes may continue folder/diff scanning after their
  first open; Changes can run write operations such as `git add -A` and `git commit` when its UI
  actions are clicked.

## `gitStore` (`mods/herdrmon/git.js`)

- **Cache hydration and bounds:** Loads and merges the versioned `localStorage["herdrmon.git.v2"]`
  (falling back to the legacy v1 shape, keeping the newest `checkedAt` / `at` per key across views)
  for frame-0, stale-while-revalidate worktree, status, and PR rendering. It persists canonical
  checkout aliases plus PR snapshots keyed by repository + branch. `retainedCacheKeys()`
  (`network-policy.js`) bounds stale checkout metadata to the 200-entry policy while preserving
  every currently referenced checkout; associated `prs`, `checkedAt`, `revRetryAt`, `branchHint`,
  pending sets, and repo-keyed `fetchedAt` entries are pruned with it. `pruneCache()` reports actual
  removals so `tick()` persists and cancels unused folder watchers only when needed rather than
  writing `localStorage` every 350 ms.
- **Live-context subscriptions (`subscribe`, `tick`):** Subscribers register lightweight tokens
  rather than retaining `init` `cx` handles; each subscriber's 350 ms timer passes its live callback
  `cx` to `tick(cx)` and syncs on `gitStore.ver` changes.
- **Two-phase parallel scan (decoupled from network):**
  1. Phase 1 (`probeRev`): pool of 10 running `git rev-parse --show-toplevel --path-format=absolute --git-common-dir` (local spaces prioritized ahead of remote machines), streaming updates via a 60 ms debounce.
  2. Phase 2 (`probeStatus`): pool of 6 running `git status --porcelain=v2 --branch` for `branch`, `ahead`, `behind`, `dirty`, streaming updates via a 60 ms debounce so slow or remote repos never stall fast local checkouts.
  - `runNet()` runs independently under `netRunning` after local scans finish so `gh pr view` or `git fetch` timeouts never block local `rev-parse` / `status` refreshes.
- **Event-driven refresh:** Cached aliases and non-repository results are display hints only: every
  observed cwd is rev-parsed once per process, and cached `null` results are retried every 60 s so
  nested/new repositories cannot inherit a parent checkout indefinitely. `watchFolder(commonDir)`
  triggers re-scans on local `.git` changes and cancels unused `FolderWatch` handles in
  `pruneWatches()` / unsubscribe; `tick()` (350 ms) watches space/cwd changes, busy→idle command
  transitions, and machine readiness, with a 60 s visible-window status fallback and 15 s backoff
  after transient probe failures.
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
- **Git status presentation (`gitState`, `Party.spaceRow`):** Returns `null` when `!known`, `!g`,
  or `!g.checkedAt` so non-Git spaces and unprobed rows never render placeholder or `"Not a Git
  repository"` chips. Once probed, parses porcelain-v2 staged, modified, untracked, conflict,
  upstream, ahead, and behind counts into compact colored semantic chips: green `✓` clean, sky-blue
  `↑N` ahead-only, amber `●N` dirty or behind/diverged arrows, and red `!N` conflicts. Stale cached
  records past 90 s keep their real colored chip (at softer opacity with `(refreshing…)` in the
  tooltip) instead of collapsing to a grey placeholder. `Party.spaceRow()` uses `placeText()` for unusual repo/branch context, renders a plain
  left-side SVG chevron (`chevron-right.svg` / `chevron-down.svg`) disclosure icon (no button chrome or worktree count, matching `TEAM` /
  `SPACES` headers), toggles worktrees on single-click when the parent row is already focused (`resolveSpaceClick()`), groups PR badges, Git chips, and agent status in a unified right-side cluster
  with scroll-gutter clearance, and exposes full repository, branch, change-count, upstream,
  worktree count, and refresh-age hover details.

## Related Pages

- [Architecture & UI Roles](architecture-and-roles.md)
- [Model & Cast](model-and-cast.md)
- [State & Invariants](state-and-invariants.md)
