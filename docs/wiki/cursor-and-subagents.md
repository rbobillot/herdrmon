# Subagents & Agent Hook Integration

Herdrmon tracks both `hc run` child terminals (`t.parent`, `kind: "terminal"`) and hook/plugin-reported in-process subagents (`kind: "hook"`, via `tools/subagents-hook.mjs` and its backward-compatible alias `tools/cursor-subagents-hook.mjs`), merging them in [`mergeParentSubagents()`](../../mods/herdrmon/subagents-model.js) so `TEAM`, `World`, `Sanctuary`, `Reply`, and the live `subagent` inspector treat them uniformly across **Cursor (`cursor-agent` & IDE)**, **Claude Code**, **Codex**, **OpenCode**, and custom agents.

Terminal and hook children inherit their parent's resolved space for [Emerald PID rolls](model-and-cast.md).
An inspector opened before a roll is written still shows the current shiny status when the roll
arrives or the shiny odds change.

## Agent Hook Matrix

| Agent | Hook / Event Names | Subagent Spawn / Transcript Details | Notes |
|---|---|---|---|
| **Cursor IDE / cloud worker** | `subagentStart`, `subagentStop` | `subagent_id`, `task`, `subagent_type`, `agent_transcript_path` | `--no-decision` exits `1` on `preToolUse` / `subagentStart` so permission hooks fail open. |
| **`cursor-agent` CLI** | `sessionStart`, `preToolUse`, `postToolUse`, `postToolUseFailure`, `beforeSubmitPrompt`, `stop`, `sessionEnd` | **Never fires `subagentStart` or `subagentStop`.** Spawns via `tool_name: "Task"`; child activity runs inside `/agent-transcripts/<parent>/subagents/<subagentId>.jsonl`. | `tools/subagents-hook.mjs` binds `Task` calls to child `/subagents/<id>.jsonl` events via prompt prefix matching and tracks `run_in_background`. |
| **Claude Code** | `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `SessionEnd` | Spawns via `tool_name: "Agent"` (or `"Task"`), then emits `SubagentStart` (`agent_id`, `agent_type`, `agent_transcript_path`). | `findMatchingRecord()` correlates `PreToolUse(Agent)` (`tool_use_id`) with `SubagentStart` (`agent_id`) so one subagent produces one record. Transcripts use `type: "user" \| "assistant"` with string or block `message.content`. |
| **Antigravity CLI** (`agy`) | `SessionStart`, `PostToolUse(invoke_subagent)`, `Stop` in a named `herdrmon` entry of `~/.gemini/config/hooks.json` (flat lists for SessionStart/Stop, matcher groups for tools; Herdr's `herdr` entry kept) | `invoke_subagent` (`TypeName`, `Prompt`, `Role`), recorded on `PostToolUse` only: agy's `PreToolUse` reads any answer as a permission decision (`{}` denies). | camelCase payloads mapped by `normalizeHookPayload()`; `Stop` with `fullyIdle: false` ignored; SessionStart answers `injectSteps[].systemMessage`. |
| **Gemini CLI** | `SessionStart`, `BeforeAgent`, `AfterAgent`, `SessionEnd` (`~/.gemini/settings.json`, timeouts in ms) | Not tracked: Gemini's subagents run as tools named after the agent. | `BeforeAgent` / `AfterAgent` normalize to `beforeSubmitPrompt` / `stop`; SessionStart carries the worktree policy. |
| **Codex** | `SessionStart`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `SessionEnd` (3 s, Codex's cap) | Codex 0.174 runs no tool hooks for `spawn_agent`; children come from `SubagentStart` / `SubagentStop` (`agent_id`, `agent_type`, `agent_transcript_path`), like Claude Code. Older Codex spawns via `tool_name: "spawn_agent"` (`tool_input.message`). Its shell tool is `Bash` in hook events. | Transcript parser handles Codex `event_msg` (`user_message`, `agent_message`, `task_complete`) and `response_item` (`function_call`, `custom_tool_call`, `message`) lines. |
| **OpenCode 2** | CLI plugin `~/.config/opencode/herdrmon-opencode/tui.js`, registered in `cli.json` `plugins`; runs in the terminal's process (`setup(api)`, `api.data.listen`) | `session.created` with a `parentID` → `SubagentStart` (`agent_id` = child session); `session.execution.succeeded` / `interrupted` / `deleted` → `SubagentStop`, `failed` → `status: "error"`; the child's title is read again as it runs and ends. | The shared server can't attribute sessions to terminals, and `AgentV2Info.system` replaces the whole prompt, so the policy is a marked block (`POLICY_BLOCK_START` / `END`, `syncPolicyBlock()`) in the global `AGENTS.md`, which OpenCode watches. The plugin syncs it at start; Herdrmon's switch runs `herdrmon-hook.mjs sync` (`syncInstructionFiles()` over `installed.json` `agents.*.instructions`). |
| **OpenCode 1** | Plugin `~/.config/opencode/plugins/herdrmon.js` (`export default { id, server, setup }`; `setup` is a no-op for OpenCode 2's server): `tool.execute.before` / `after` (tool `task`), `experimental.chat.system.transform` | The plugin imports the core and calls `recordHookEvent()` with a Claude-shaped `PreToolUse` / `PostToolUse` (`tool_name: "Task"`, `tool_use_id: callID`, `tool_input: args`). | No transcript path, so the inspector falls back. The policy is pushed into `output.system` on every request. |
| **Pi** | Extension `~/.pi/agent/extensions/herdrmon.ts`: `before_agent_start` | Pi has no subagents. | Sets or deletes `systemPromptOptions.sections.herdrmon_worktrees` on every run (`currentPolicyText()`). |
| **Custom** | `herdrmon-hook.mjs --agent <key>` (stdin event), `herdrmon-hook.mjs policy`, or direct JSON write | Writes `<herdr-home>/herdrmon-subagents/<HC_TERMINAL_ID>/<subagentId>.json` (optional `"agent"` field). | Any plugin or wrapper can write the JSON contract directly with zero Herdr mod imports. See [docs/agent-hooks.md](../agent-hooks.md#any-other-agent). |

### `tools/subagents-hook.mjs` Pipeline

1. **Fail-open safety:** Requires `$HC_TERMINAL_ID` and reads stdin asynchronously (`for await (const chunk of process.stdin)`). With `--no-decision` (used for Cursor `preToolUse` / `subagentStart`), exits `1` with empty stdout so it never answers a permission hook; otherwise prints `{}` and exits `0`.
2. **Agent adapter registry (`tools/subagents-install.mjs`, installed as `herdrmon-hooks.mjs`):** `install` (plus `uninstall` and `doctor`) acts on `AGENT_KEYS` (`cursor`, `claude`, `codex`, `gemini`, `antigravity`, `opencode`, `pi`): by default the ones `detectAgents()` finds (config folder or command on `PATH`), or `--agents a,b` / `--all`. Command-hook agents get executable `/bin/sh` shims (resolving `node` across `PATH`, `mise`, `/opt/homebrew/bin`, and `/usr/local/bin`) wired idempotently into **Cursor** (`~/.cursor/hooks.json`), **Claude Code** (`~/.claude/settings.json`), **Codex** (`~/.codex/hooks.json`), and **Gemini CLI** (`~/.gemini/settings.json`, `timeout` in milliseconds) with one-time `.herdrmon-bak` backups, preserving existing hooks. **OpenCode** and **Pi** get a generated plugin file (`buildOpenCodePlugin()`, `buildPiExtension()`) that imports the core by absolute path; uninstall deletes only files starting with Herdrmon's header. Each run records the wired agents in `<herdr-home>/herdrmon/hooks/installed.json` (`markerPath()`), which `Options` reads. A scratch `--home` never reads the real `XDG_CONFIG_HOME` / `HERDR_APP_HOME` (`envFor()`). **Distribution:** every `tools/install.mjs` run (`agentHooksStep()` in `tools/lib/install.mjs`) copies the core to `<herdr-home>/herdrmon/hooks/herdrmon-hook.mjs` and the installer beside it (`copyAgentHookFiles()`), so hooks outlive the checkout and Options' **Connect my agents** switch can run them (`--app-home`). It then connects the agents (recorded ones on an update, else detected) unless `--no-agent-hooks` or a previous "off" left `hooks/disconnected` (`disconnectedPath()`, written by a full `uninstall`, removed by `install`). **Approval:** agents in `APPROVAL` (Codex) get `installed.json` `agents.<key>.approval = { hint, changedAt }`; `changedAt` moves only when Herdrmon's own hook groups change (`canonicalJson()`), and the core stamps `hooks/seen.json` (`markSeen()`, once a minute at most) whenever an agent runs its shim, so Options and a one-time `notify()` show the hint until the agent has run the current hooks.
   - **Import-safe core:** `--no-decision`, `--root-status` and `--agent` are read inside `runSubagentsHook(argv)`, never at import, so a plugin running inside `opencode --agent build` is unaffected. `isMainModule()` tolerates a virtual `argv[1]` (OpenCode's Bun binary reports `/$bunfs/root/opencode`, which `realpathSync` rejects). Exports for plugins: `recordHookEvent(event, terminal?)`, `currentPolicyText()`. `herdrmon-hook.mjs policy` prints the policy (or nothing) for any other agent.
3. **Spawn & transcript correlation:**
   - `preToolUse` / `PreToolUse` (`Task`, `Agent`, or `spawn_agent`): creates/updates `<subagent>.json` as `"working"`, recording normalized `agent`, `type`, clipped `task` (`description || prompt || message`), `promptPrefix` (first 240 chars), `model`, `background: Boolean(input.run_in_background)`, and `resumedId` (`input.resume`).
   - `subagentStart` / `SubagentStart`: correlates against an uncommitted `PreToolUse` record in the same `conversationId`/`session_id` (or creates a record if none exists), setting `childConversationId` and `transcriptPath`.
   - Child tool calls (`preToolUse` / `postToolUse` / `postToolUseFailure` whose `transcript_path` matches `.../subagents/<id>.jsonl`): binds to the matching parent spawn record via `childConversationId`, `transcriptPath`, single-active fallback, or `readTranscriptFirstPrompt()` prefix matching for parallel spawns.
   - `postToolUse` / `PostToolUse` / `*Failure` on spawn tools: extracts `agentId` / `agent_id` (`tool_output` or `tool_response`) and derived `transcriptPath`. Foreground tasks transition to `"done"` / `"error"`; background tasks (`input.run_in_background`, `output.isAsync`, or `output.status` in `running` / `running_in_background` / `started` / `async_launched`) stay `"working"` until `subagentStop`, child `stop`, or transcript completion arrives.
   - `beforeSubmitPrompt` / `UserPromptSubmit`: prunes finished or stale (`> 12h`) records in that terminal's directory.
   - `stop` / `Stop`: closes matching child transcript records or remaining foreground tasks for that `conversation_id` / `session_id`. A parent turn ending does not finish a background child. An asynchronous spawn result sets `background: true` even when the launch was originally foreground. TEAM keeps tracking the job; the overworld recalls it only once.
   - `sessionEnd` / `SessionEnd` (parent only): removes `<herdr-home>/herdrmon-subagents/<terminal>/`.
4. **Cursor root status (`--root-status`, Cursor only):** `cursorRootReport()` writes OSC 7501 to the agent's terminal (`/dev/tty`, else the nearest ancestor's tty via `ps`; `$HERDRMON_STATUS_TTY` overrides, for tests): `sessionStart` → `idle` (skipped when `hc get --json` already says `working`, since a command-line prompt fires `beforeSubmitPrompt` first), `beforeSubmitPrompt` / `postToolUse` / `postToolUseFailure` → `working`, `stop` → `done` (`error` on `status: "error"`, `idle` on `"aborted"`), `sessionEnd` → `clear`, all with `app=cursor-agent`. Events of a child transcript (`/subagents/<id>.jsonl`) never touch the root. Ported from `awesome-ai-setup`'s `mux-agent-status`. The installer leaves the flag off when `mux-agent-status` or `cursor-mux-status` is already wired, or with `--no-cursor-status`; `doctor` reports `rootStatus`.
5. **Worktree policy (`sessionStart` / `SessionStart`):** `readAgentPolicy()` reads `<herdr-home>/herdrmon/agent-policy.json` (written by `mods/herdrmon/agent-policy.js` from `shared("herdrmon.worktrees")`) and Herdr's `worktrees.directory`; when on, `sessionStartOutput()` answers `{ additional_context }` (Cursor) or `{ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }` (Claude Code, Codex, Gemini CLI). Off, the hook answers `{}` as on every other event. See [the onboarding guide](../cursor-subagents-onboarding.md#worktree-policy).

## On-Disk Record Schema

Path: `<herdr-home>/herdrmon-subagents/<HC_TERMINAL_ID>/<subagentId>.json` (atomic temp-file + `renameSync`).

```json
{
  "id": "call_or_subagent_id",
  "agent": "claude",
  "toolUseId": "toolu_01...",
  "parentTerminal": "t1hr",
  "conversationId": "parent-session-or-conv-id",
  "childConversationId": "child-subagent-id",
  "parentTranscriptPath": "/path/to/parent.jsonl",
  "type": "Explore",
  "task": "Inspect subagent wiring",
  "promptPrefix": "Inspect subagent wiring...",
  "model": "sonnet",
  "background": false,
  "transcriptPath": "/path/to/subagents/agent-child.jsonl",
  "status": "working",
  "startedAt": 1796340000000,
  "updatedAt": 1796340005000,
  "finishedAt": null
}
```

Any external multiplexer hook or Herdr mod can write or consume this directory without cross-mod JS imports. See [the onboarding & prompt guide](../cursor-subagents-onboarding.md) for adopting this contract in `awesome-ai-setup`, `cursor-mux-status`, or custom Herdr mods.

## Confirmed `hc send` deliveries

The sender must be identifiable by `HC_TERMINAL_ID`; a selected pane, terminal screen or
observed change of status is not a sender. Herdr's event stream does not expose a delivery
with both endpoints. There are two opt-in sender-side sources:

- **Agent post hooks:** Cursor `postToolUse` / Claude or Codex `PostToolUse` for a single
  literal `hc send` to an address such as `t7` or `box/t7`. An explicit successful shell exit
  or structured `hc` SendResult (Claude `tool_response.stdout`, Codex `Bash` raw JSON) confirms
  delivery. Command chains, expansions, background/incomplete results, failures, reusable names,
  and `--wait` are omitted; post hooks cannot tell when a waiting send delivered. Rerun
  `node tools/subagents-install.mjs install` to migrate `PostToolUse` matchers (`doctor` detects
  the old ones). `PreToolUse` no longer records talk.
- **Unhooked native agents/shells:** [`tools/native-bin/hc`](../../tools/native-bin/hc) runs the
  real executable with unchanged arguments and inherited stdio. A zero exit from the actual
  send, independent of the enclosing shell's exit, confirms delivery. Named targets are recorded
  by immutable address only if read-only `hc ls --json` identifies the same live terminal
  immediately before and after the send. For `send --wait`, the timestamp is the start of the
  call; a wait lasting 30 seconds or longer produces no fresh edge. The adapter does not invoke
  `hc wait` or consume any notifications. See [pane-scoped setup](../cursor-subagents-onboarding.md#native-sends-without-provider-hooks).

Neither source observes sends from an unintegrated desktop, external process or different
pane. A person replying in the UI is not attributed to the currently focused agent.
Atomic receipts in `<herdr-home>/herdrmon-talk/<encoded-sender>/<eventId>.json` contain
only `{ kind: "talk", version: 2, from, to, at }`. No message, command or stdout is saved.
The reader discards v1 (attempts), future events, and receipts at least 30 seconds old.
Writing a receipt also removes sender records older than 60 seconds. `<herdr-home>` uses
`$HERDR_APP_HOME`, otherwise `$XDG_CONFIG_HOME/herdr-app` or `~/.config/herdr-app` on Unix.
On Windows the default is `%APPDATA%\herdr-app` (with the installer’s existing `.config` fallback).

## `SubagentsStore` & QuickJS Runtime Rules (`mods/herdrmon/subagents.js`)

- **No `setTimeout`:** `herdr-app`'s QuickJS runtime provides `cx.timer.after` / `cx.timer.every`, not global `setTimeout`.
- **No retained `init` `cx` handles:** `subscribe(cx)` starts the watcher tasks via `cx.spawn(...)`
  and uses a `cx.timer.every(350, liveCx => ...)` ticker to publish store version changes.
- **Watch recovery & transcript reconciliation:** The store watches both `herdrmon-subagents/`
  and `herdrmon-talk/`, restarts failed watches, rescans every 4 s as a fallback, and calls
  `reconcileTranscripts()` on `"working"` subagents silent for `>= 20 s` (`RECONCILE_SILENT_MS`)
  to catch transcript completion if a stop hook was missed. On native Windows the store uses
  the bundled `hook-files.cjs` with Node on `PATH` for directory creation and two-level receipt
  scans; it does not depend on Unix `find` or `mkdir -p`.
- **Talk resolution and expiry:** The reader rejects future or expired events; it resolves the
  target against live terminals by exact address (including `machine/t7`), unique name or pane
  ID. Add/delete/expiry update `ver`. One cancelable `cx.timer.after` is armed for the earliest
  30-second expiry and redraws subscribers even when animations are disabled.
- **UI integration:**
  - `model.js` (`mergeParentSubagents()`): emits `kind: "hook"` (with `isHookSubagent()` accepting legacy `"cursor"`), preserves `agent` and `parentProgramName` for `subagentSourceLabel()` (`Cursor Task`, `Claude Agent`, `Codex subagent`, `OpenCode subagent`, or `Hook subagent`), keeps finished hook subagents visible for `SUBAGENT_DONE_TTL_MS = 15000`, assigns party Pokémon species via `hash(subId)`, and strips `\d+_tool_` prefixes in `shortSubId()`.
  - `party.js`: renders nested subagent rows under the parent card with `Pane`, `Chat`, and `×` buttons.
  - `world.js`, `scene-choreography.js`, & `sanctuary.js`: place up to 8 subagent Pokémon around the parent in `Town`/`Route`/`Lab`/`Mart` **and** inside choreographed scenes (`planGym`, `planCenter`, `planHouse`) via `nearbyWalkable()` / `placeSceneSubs()`, reserving distinct wild targets while `"working"` in `World`, with clickable `Inspect`, `Pane ▸`, `Reply…`, and `Stop` bubbles across all scenes.
  - `subagent.js`: live inspector (`openOverlay` or `pane.split`) parsing Cursor, Claude Code, and Codex JSONL transcripts (`parseSubagentTranscript()`) for hook subagents or tailing `hc read` for `hc run` children.
  - `reply.js`: displays a `subagentNote` clarifying that messages for in-process hook subagents target the parent terminal.

## Cursor-Specific Root Status & Open Gaps

Claude Code, Codex, and OpenCode already emit OSC 7501 root status natively in Herdr; for Cursor CLI, Herdrmon's hook now reports it (`--root-status`, above). Remaining gaps compared against external setups:

| Capability | `awesome-ai-setup` (`main` + `feat/cursor-blocked-status`) | `cursor-mux-status` | `herdrdev/herdr-app#1687` | `herdrmon` today |
|---|---|---|---|---|
| Root OSC 7501 (`idle`/`working`/`done`/`error`) | Yes (`mux-agent-status` in zsh) | Yes (POSIX `sh`, `hc report` + `/dev/tty`, Herdr + Rex) | Screen fallback only (`hc get` stays `null`) | Yes (`--root-status`, Herdr only; defers to an external hook when one is wired) |
| Startup (`beforeSubmitPrompt`-before-`sessionStart`) & Ctrl-C races | Partial (`hc get` check only; no Ctrl-C grace) | Yes (`.prompted` + `.aborted` markers) | N/A (screen polling) | Partial, as `awesome-ai-setup` (`hc get` check; no Ctrl-C grace) |
| `blocked` on `AskQuestion` / plan / approvals | Yes on `feat/cursor-blocked-status` (2s screen watcher) | No (documented limit) | Partial (`screen_status.rs` misses `AskQuestion` & `"Ready to build?"`) | Not built-in yet ([#96](https://github.com/rbobillot/herdrmon/issues/96)) |
| Resumed CLI (`--continue` / `--resume`) before first Enter | No (`sessionStart` skipped) | No (`sessionStart` skipped) | Yes (reads screen) | Tracked in [#95](https://github.com/rbobillot/herdrmon/issues/95) |
| Agent-agnostic in-process subagents + JSONL transcripts | No (`agent-arcade`/`crest` read `t.parent` only) | No | No | Yes (hook + store + inspector + overworld) |
| Self-contained `hooks.json` installer & `doctor` | Yes (`install.sh`) | Yes (`install`/`uninstall`/`doctor`) | Not needed | Yes (`subagents-install.mjs`, `rootStatus` in `doctor`) |

Tracked follow-up issues:
- [#95](https://github.com/rbobillot/herdrmon/issues/95) — Cursor CLI resumed sessions (`--continue` / `--resume`) stay a townfolk until first prompt is submitted.
- [#96](https://github.com/rbobillot/herdrmon/issues/96) — Self-contained Cursor CLI root status and installer are done; `blocked` prompt detection and the Ctrl-C race remain.

## Related Pages

- [Model & Cast](model-and-cast.md)
- [Architecture & UI Roles](architecture-and-roles.md)
- [State & Invariants](state-and-invariants.md)
- [Subagents Onboarding Guide](../cursor-subagents-onboarding.md)
