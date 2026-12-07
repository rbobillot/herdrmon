# Onboarding Subagents & Cursor CLI in Herdr Projects

This guide explains how to adopt Herdrmon's **agent-agnostic in-process subagent layer** (supporting **Cursor**, **Claude Code**, **Codex**, **OpenCode**, and custom agents) alongside Cursor CLI root-status handling in **`awesome-ai-setup`**, **`cursor-mux-status`**, or any custom Herdr mod (`agent-arcade`, `crest`, etc.), and includes a ready-to-paste prompt at the bottom.

For Herdrmon's own internals, see [the wiki page](wiki/cursor-and-subagents.md).

---

## 1. Two Layers That Work Together

Because `herdr-app` mods run in isolated per-mod directories and cannot `import` JS from another mod, the clean boundary is **shared on-disk / terminal protocols**:

1. **Layer 1 — Parent session status (OSC 7501 / `hc report`):**
   - Claude Code, Codex, and OpenCode already report native root status to `herdr-core` / `herdr-app`; Cursor CLI needs a root hook.
   - Best existing reference for Cursor CLI root status: `cursor-mux-status` (POSIX `sh` + `jq`, `hc report` + `/dev/tty` fallback, Herdr + Rex, `.prompted` startup-race fix, `.aborted` Ctrl-C grace fix) **plus** the screen watcher from `awesome-ai-setup`'s `feat/cursor-blocked-status` branch for `AskQuestion`, `"Ready to build?"` / `"Ready to proceed?"`, tool approvals, and `Sudo Authentication Required` (which fire zero Cursor hooks).
   - Known Cursor CLI limit: `--continue` / `--resume` skips `sessionStart` until the first prompt is submitted (tracked in [herdrmon#95](https://github.com/rbobillot/herdrmon/issues/95)).

2. **Layer 2 — Agent-agnostic in-process subagent state (`<herdr-home>/herdrmon-subagents/<HC_TERMINAL_ID>/<subagentId>.json`):**
   - `tools/subagents-hook.mjs` (and its backward-compatible alias `tools/cursor-subagents-hook.mjs`) accepts both **Cursor** camelCase events (`preToolUse`, `postToolUse`, `postToolUseFailure`, `beforeSubmitPrompt`, `stop`, `sessionEnd`, `subagentStart`, `subagentStop`) and **Claude Code / Codex** PascalCase events (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `SessionEnd`) across `Task`, `Agent`, and `spawn_agent` spawns, plus `--agent <name>` for custom/OpenCode callers.
   - It correlates Cursor CLI's `/agent-transcripts/<parent>/subagents/<id>.jsonl` tool calls as well as Claude Code's `PreToolUse(Agent)` + `SubagentStart` (`agent_id`), and writes atomic JSON records (with `"agent": "cursor" | "claude" | "codex" | "opencode"`) per `$HC_TERMINAL_ID`.
   - Any Herdr mod (`herdrmon`, `agent-arcade`, `crest`, etc.) can watch `<appHome()>/herdrmon-subagents` with `watchFolder` + `cx.spawn` + `cx.timer.every` (`liveCx.notify()`) and merge those records with `terminals().filter(t => t.parent === parentAddr)`.

---

## 2. Hook Wiring Reference

For users, [docs/agent-hooks.md](agent-hooks.md) is the guide: `node tools/install.mjs` (agents connected by default; `--no-agent-hooks` to skip) copies the hook into `<herdr-home>/herdrmon/hooks/` and wires every agent it finds (Cursor, Claude Code, Codex, OpenCode, Pi). From a checkout, while developing, the installer can also point the hooks at the checkout itself (with `/bin/sh` `mise`-safe shims and one-time `.herdrmon-bak` backups):

```sh
node tools/subagents-install.mjs install            # detected agents; --agents a,b or --all to choose
node tools/subagents-install.mjs doctor
```

The same hook also reports `cursor-agent`'s root status (OSC 7501: idle, working, done, error, cleared on quit), which `cursor-agent` does not emit, so Herdr lists it as an agent. The installer adds `--root-status` to Cursor's status events unless another status hook is already wired (`mux-agent-status` from `awesome-ai-setup`, `cursor-mux-status`): then it leaves the status to that hook so it is never reported twice. `--no-cursor-status` opts out; `doctor` prints `root status=herdrmon|external|missing`.

Manual wiring reference:

### Cursor (`~/.cursor/hooks.json`)

- **Always wrap Node hooks in a `/bin/sh` shim** so Cursor finds `node` even when `node` is managed by `mise`, `nvm`, Homebrew, or `/usr/local/bin`:

```sh
#!/bin/sh
for bin in "$(command -v node 2>/dev/null)" \
  "$HOME/.local/share/mise/installs/node/latest/bin/node" \
  /opt/homebrew/bin/node \
  /usr/local/bin/node; do
  if [ -n "$bin" ] && [ -x "$bin" ]; then
    exec "$bin" /path/to/subagents-hook.mjs --agent cursor "$@"
  fi
done
echo '{}'
exit 0
```

- **Events** (`--root-status` on every event but `preToolUse`, `subagentStart` and `subagentStop`, when Herdrmon owns the root status):
  - `sessionStart`: `./hooks/herdrmon-subagents --root-status` (idle, unless a prompt given on the command line already reported working; also hands out the [worktree policy](#worktree-policy))
  - `preToolUse`: `./hooks/herdrmon-subagents --no-decision` (no `matcher`, because child tool calls inside `/subagents/*.jsonl` bind the child transcript path to its parent `Task`; `--no-decision` exits `1` with no output so it fails open)
  - `postToolUse`: `./hooks/herdrmon-subagents`
  - `postToolUseFailure`: `./hooks/herdrmon-subagents`
  - `beforeSubmitPrompt`: `./hooks/herdrmon-subagents`
  - `stop`: `./hooks/herdrmon-subagents`
  - `sessionEnd`: `./hooks/herdrmon-subagents`
  - Optional IDE/worker compatibility: `subagentStart` (`--no-decision`) and `subagentStop`
- Note: Cursor CLI always loads user hooks from `$HOME/.cursor/hooks.json` (ignoring `CURSOR_CONFIG_DIR`).

### Claude Code (`~/.claude/settings.json`) & Codex (`~/.codex/hooks.json`)

Invoke `/path/to/subagents-hook.mjs --agent claude` (or `--agent codex`, without `--no-decision`) on:
- `PreToolUse` (`Agent|Task|Bash` for Claude Code, `spawn_agent|Agent|Task|Bash|shell|exec_command` for Codex; Codex 0.174 runs no tool hooks for `spawn_agent` itself, so it also wires `SubagentStart` / `SubagentStop`)
- `PostToolUse` (`Agent|Task|Bash` for Claude Code, `spawn_agent|Agent|Task|Bash|shell|shell_command|exec_command` for Codex; Codex can call its shell tool `Bash`)
- `PostToolUseFailure` (`Agent|Task` for Claude Code, `spawn_agent|Agent|Task` for Codex)
- `SubagentStart` / `SubagentStop` (Claude Code)
- `SessionStart` (both, for the [worktree policy](#worktree-policy))
- `UserPromptSubmit`, `Stop`, `SessionEnd`

### Native sends without provider hooks

For an agent or interactive shell running **inside a Herdr pane**, start just that process with
the adapter first on its `PATH`. Use an absolute checkout path (the agent can change directories):

```sh
env PATH="/absolute/path/to/herdrmon/tools/native-bin:$PATH" sh -i
# Inside this shell, use hc as usual:
hc send t7 "Ready for review"
```

Replace `sh -i` with your agent command to scope this to its session. Exiting that process
undoes the opt-in. Nothing replaces the installed `hc`, edits your shell profile or affects
other panes. The adapter needs Node and locates the next executable `hc` on `PATH`, skipping
symlinks to itself. For a shell that resets `PATH`, or on Windows, invoke it directly
(`node /absolute/path/to/herdrmon/tools/native-bin/hc send t7 "Ready for review"`). Set
`HERDRMON_REAL_HC` to the absolute path of the real `hc` / `hc.exe` if needed.

The adapter passes arguments and streams through unchanged. It writes only the sender address,
target address, timestamp and schema tags after `hc send` succeeds; it never stores the message
or output. A foreground or background launch alone is not delivery. A long `send --wait` cannot
revive an old edge. Names that cannot be pinned to the same live address across the call are
omitted. No desktop or unintegrated sender is inferred from pane focus. For provider hooks,
use a direct `hc send t7 "…"`: a chain's exit status cannot prove that the send ran.

---

## 3. QuickJS `SubagentsStore` Checklist for Any Herdr Mod

When adding subagent support to another Herdr mod (such as `agent-arcade` or `crest`):

1. **Never use `setTimeout`:** QuickJS in `herdr-app` does not define it; use `cx.timer.after` / `cx.timer.every`.
2. **Never retain `init`'s `cx`:** Drive updates from `cx.timer.every(350, liveCx => { ... liveCx.notify(); })` using a monotonic `this.ver` + digest check.
3. **Skip background work under `herdr-app check`:** Guard `subscribe(cx)`, `watchFolder`, `exec`, and timers with `if (checking()) return`.
4. **Combine both subagent sources:** Merge `terminals().filter(t => t.state === "live" && t.parent === addr)` (`kind: "terminal"`) with hook records (`kind: "hook"`, preserving `agent`) from `<appHome()>/herdrmon-subagents/<addr>/` (keeping finished hook records briefly for UI completion cues, e.g. 15 s).
5. **Parse multi-agent transcripts:** Support Cursor (`role` + `turn_ended`), Claude Code (`type: "user" | "assistant"` + string/array `message.content`), and Codex (`event_msg` / `response_item`) JSONL formats.

---

## 4. Copy-Paste Onboarding Prompt

Paste the prompt below into a coding agent in **`~/dev/awesome-ai-setup`**, **`~/Perso/cursor-mux-status`**, or any Herdr mod repository to bring over full multi-agent subagents + Cursor CLI `blocked` / root status support:

````markdown
# Goal

Upgrade this repository's Herdr agent integration so it handles:
1. Agent-agnostic in-process subagents across Cursor (`Task` + child `/subagents/*.jsonl`), Claude Code (`PreToolUse(Agent)` + `SubagentStart`/`SubagentStop`), Codex (`spawn_agent`), and OpenCode/custom plugins using the shared `<herdr-home>/herdrmon-subagents/<HC_TERMINAL_ID>/<subagentId>.json` schema (with `"agent"` metadata).
2. Race-free Cursor CLI root status over OSC 7501 (`app=cursor`, `hc report` when available with `/dev/tty` fallback, startup `beforeSubmitPrompt`-before-`sessionStart` marker, Ctrl-C double-`stop` `error`-vs-`aborted` grace window).
3. `blocked` status detection when Cursor CLI waits on `AskQuestion`, plan mode (`Ready to build?` / `Ready to proceed?`), tool/file/web approvals, or `Sudo Authentication Required` (since Cursor CLI fires no hook on those screens).

# Reference Implementations to Read First

Read these files before designing changes:
- `~/Perso/herdrmon/docs/wiki/cursor-and-subagents.md` (agent-agnostic subagent hook matrix, JSON schema, QuickJS `SubagentsStore` invariants, comparison & open gaps #95 / #96)
- `~/Perso/herdrmon/tools/subagents-hook.mjs` (agent-agnostic subagent hook for Cursor, Claude Code, Codex, OpenCode)
- `~/Perso/herdrmon/mods/herdrmon/subagents-model.js` and `~/Perso/herdrmon/mods/herdrmon/subagents.js` (pure merge/multi-agent transcript parser + QuickJS-safe `SubagentsStore`)
- `~/Perso/herdrmon/tools/subagents.test.mjs` (unit tests across Cursor, Claude Code, Codex, and OpenCode)
- `~/Perso/cursor-mux-status/mods/cursor-mux-status/hook.sh` and `lib/*.sh` (POSIX `sh` root OSC 7501 hook, `.prompted` / `.aborted` race fixes, `install`/`uninstall`/`doctor`, `hc report` detection)
- `~/dev/worktree/awesome-ai-setup/feat-cursor-blocked-status/home/.cursor/hooks/mux-agent-status` (per-PID `flock` screen watcher for `blocked` on `AskQuestion`, `"Ready to build?"`, approvals, and sudo)

# Constraints & Rules for This Repo

- Keep Cursor permission hooks (`preToolUse`, `subagentStart`) fail-open: exit 1 with empty stdout when `--no-decision` is passed.
- Wrap any Node-based hook in a `/bin/sh` shim that checks `PATH`, `$HOME/.local/share/mise/installs/node/latest/bin/node`, `/opt/homebrew/bin/node`, and `/usr/local/bin/node`.
- In any `herdr-app` mod JS: never use `setTimeout`, never retain `init` `cx` across renders, guard `subscribe`/`watchFolder`/`exec`/timers behind `checking()`, and verify with `herdr-app check <mod-dir>`.
- If modifying `~/.cursor/hooks.json`, `~/.claude/settings.json`, or `~/.codex/hooks.json`, merge idempotently with a one-time backup and keep existing hooks intact.
- Add/update tests and docs, then run the repository's full test and lint checks before reporting done.
````

## Worktree policy

**Herdrmon ▾ → WORK → Agents use worktrees** (off by default) tells agents started in Herdr to do feature and fix work in a dedicated git worktree on its own branch, never in the main checkout. The toggle (`shared("herdrmon.worktrees")`) is mirrored to `<herdr-home>/herdrmon/agent-policy.json`; on `sessionStart` / `SessionStart` the hook reads it and returns the rule as `additional_context` (Cursor) or `hookSpecificOutput.additionalContext` (Claude Code, Codex). Worktrees go to Herdr's `worktrees.directory` (`settings.json`, default `~/.herdr/worktrees`) as `<dir>/<repo>/<branch with / as ->`, the layout of Herdr's New worktree dialog, so their spaces nest under the repo. Only sessions started after the change get it; a resumed `cursor-agent` session gets no `sessionStart`.
