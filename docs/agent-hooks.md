# Agent hooks

Herdrmon sees every agent Herdr sees, with no setup. **Agent hooks** ("Connect my agents") tell
Herdrmon what Herdr can't see from a terminal, and they let Herdrmon pass its settings to agents:

| With hooks | Without hooks |
|---|---|
| In-process subagents (Task, Agent, `spawn_agent`, OpenCode's `task`) walk beside their parent, with a live inspector | Only subagents started as their own terminal (`hc run`) show |
| `cursor-agent` is listed as an agent (idle, working, done, error) | Cursor shows as a plain program, since it doesn't report its status ([details](#cursor-status)) |
| **WORK → Agents use worktrees** reaches your agents | The setting shows **Connect agents first** and changes nothing |
| An agent's `hc send` draws a short line to the agent it messaged | The same, for sends made with `tools/native-bin/hc` only |

Hooks act only inside a Herdr terminal (`$HC_TERMINAL_ID`). Elsewhere they answer `{}` and do nothing.

## Install

The install connects the agents it finds on this computer, unless the person says no. When an
agent installs Herdrmon from the gallery, it asks that once, in plain words, before installing.
**Herdrmon settings → WORK → Connect my agents** turns it on or off later, lists the connected
agents and shows any step left. From a checkout:

```sh
node tools/install.mjs                               # connects the agents found (the default)
node tools/install.mjs --no-agent-hooks              # removes them, and updates keep them off
node tools/install.mjs --agent-hooks --agents pi,claude
```

The install always copies the hook (`herdrmon-hook.mjs`) and its installer (`herdrmon-hooks.mjs`)
to `<herdr-home>/herdrmon/hooks/`, so they keep working after you delete the checkout and the
settings switch can run them. Connecting writes `installed.json` there, the record Herdrmon's
settings read. Turning it off (the switch, `--no-agent-hooks`, or `uninstall`) leaves a
`disconnected` file, so later updates don't connect the agents again; turning it on removes it.
Each update copies the new hook and rewires the same agents.

`<herdr-home>` is `~/.config/herdr-app` (macOS, Linux) or `%APPDATA%\herdr-app` (Windows).

```sh
node ~/.config/herdr-app/herdrmon/hooks/herdrmon-hooks.mjs doctor      # what is wired, per agent
node ~/.config/herdr-app/herdrmon/hooks/herdrmon-hooks.mjs uninstall   # remove every adapter
```

Restart agents that were already open: an agent loads its hooks when it starts.

**Codex asks you to approve new or changed hooks once**, with `/hooks` in Codex; nothing else can
approve them for you. Until it runs Herdrmon's hook, the settings show the step and Herdrmon posts
it once as a notification. The hook records when each agent last ran it in `hooks/seen.json`, and
`installed.json` keeps when Codex's hooks last changed (`approval.changedAt`).

## Agents

One core handles every agent. Each agent gets a small adapter in the form it supports:

| Agent | Adapter | Subagents | Status | Worktree policy |
|---|---|---|---|---|
| Cursor (`cursor-agent`) | command hooks in `~/.cursor/hooks.json` | `Task` and its child transcripts | reported by Herdrmon | at session start |
| Claude Code | command hooks in `~/.claude/settings.json` | `Agent` / `Task`, `SubagentStart` / `SubagentStop` | native | at session start |
| Codex | command hooks in `~/.codex/hooks.json` | `SubagentStart` / `SubagentStop` (`spawn_agent` in older versions) | native | at session start |
| Gemini CLI | command hooks in `~/.gemini/settings.json` | (not tracked: its subagents run as tools) | native | at session start |
| Antigravity CLI (`agy`) | a `herdrmon` entry in `~/.gemini/config/hooks.json`, beside Herdr's own `herdr` entry | `invoke_subagent`, shown when it finishes | native | at session start (an injected system message) |
| OpenCode 2 | CLI plugin `~/.config/opencode/herdrmon-opencode/` (listed in `cli.json`) | child sessions | native | a marked block of `~/.config/opencode/AGENTS.md`, applied at once |
| OpenCode 1 | plugin `~/.config/opencode/plugins/herdrmon.js` | `task` | native | in every request, so a change applies at once |
| Pi | extension `~/.pi/agent/extensions/herdrmon.ts` | (Pi has none) | native | in every run, so a change applies at the next prompt |
| Any other agent | [the contract below](#any-other-agent) | | | |

The installer keeps your own hooks and backs each JSON file up once (`.herdrmon-bak`). For
OpenCode and Pi it writes only its own files, which start with `// installed by Herdrmon`, and
uninstall removes nothing else.

**OpenCode 2** runs its plugins in two places. The shared server loads `plugins/herdrmon.js`, but
it can't tell which terminal a session belongs to, so that file does nothing in OpenCode 2. Its
CLI plugin runs in each terminal and records child sessions as subagents. OpenCode 2 has no way
to add instructions to one request without replacing the agent's whole prompt. So the worktree
rule goes into a marked block of OpenCode's global `AGENTS.md`, which it re-reads while running.
Your own text in that file is kept. While the rule is on, it applies to every OpenCode session
on the computer, not only those in Herdr.

## Cursor status

Herdr lists a program as an agent when the program reports its status with OSC 7501.
`cursor-agent` doesn't, so the Cursor hook reports it for Cursor: idle when the session starts,
working on each prompt and tool call, done when the turn ends (error if it failed, idle if you
stopped it), and removed when you quit. A subagent finishing never marks its parent done.

If another hook already reports Cursor's status (`mux-agent-status` from awesome-ai-setup, or
`cursor-mux-status`), Herdrmon leaves the status to that hook, so it is never reported twice.
`doctor` shows which hook reports it. To turn Herdrmon's off, run
`herdrmon-hooks.mjs install --no-cursor-status`.

Known gaps: Cursor runs no hook while it waits for you, so a Cursor agent waiting for an answer
or an approval still shows working, never blocked. A session resumed with `--resume` gets no
session start, so it shows up at its first prompt.

## Worktree policy

**Herdrmon ▾ → WORK → Agents use worktrees** (off by default) asks agents to do feature and fix
work in a dedicated git worktree on its own branch, never in the main checkout. Questions,
reviews and read-only work don't need one. The worktree goes in Herdr's worktree folder
(`worktrees.directory` in Herdr's `settings.json`, `~/.herdr/worktrees` by default) as
`<folder>/<repo>/<branch, with / as ->`, the layout of Herdr's New worktree dialog, so its space
nests under the repo. Agents never remove a worktree unless you ask, and they name the
worktrees they created at the end.

Herdrmon saves the setting to `<herdr-home>/herdrmon/agent-policy.json`, the file the hooks read,
then runs `herdrmon-hook.mjs sync`, which rewrites the instructions files recorded in
`hooks/installed.json` (OpenCode 2's `AGENTS.md`). Cursor, Claude Code, Codex and Gemini CLI get the rule when
a session starts. OpenCode and Pi follow a change while running.

## Any other agent

Every adapter above uses the same core. An agent Herdrmon has no adapter for can use it three
ways, from whatever extension point that agent has:

1. **Command hooks.** Run `node <herdr-home>/herdrmon/hooks/herdrmon-hook.mjs --agent <name>` and
   pass one JSON event on stdin, shaped like Claude Code's hook payloads:

   ```json
   { "hook_event_name": "PreToolUse", "tool_name": "Task", "tool_use_id": "call_1",
     "tool_input": { "description": "Map the repo", "prompt": "…" }, "session_id": "s1" }
   ```

   The core understands `SessionStart`, `PreToolUse` / `PostToolUse` / `PostToolUseFailure`
   (spawn tools `Task`, `Agent`, `spawn_agent`), `SubagentStart` / `SubagentStop`,
   `UserPromptSubmit` (or Gemini's `BeforeAgent`), `Stop` (or `AfterAgent`) and `SessionEnd`, in
   PascalCase or camelCase. It answers `{}`, or
   on `SessionStart` with the worktree policy as `hookSpecificOutput.additionalContext`.
2. **The policy alone.** `node <herdr-home>/herdrmon/hooks/herdrmon-hook.mjs policy` prints the
   worktree rule when it is on, and nothing otherwise. Put its output in the agent's instructions
   at session start, from a hook, a wrapper script or a prompt template.
3. **A plugin in JavaScript.** Import the core and call
   `recordHookEvent(event)` with the event above, and `currentPolicyText()` for the rule (`""`
   when it is off), as the OpenCode plugin does.

Or skip the core: write the subagent records to `<herdr-home>/herdrmon-subagents/<HC_TERMINAL_ID>/<id>.json`
yourself (schema in [the wiki](wiki/cursor-and-subagents.md#on-disk-record-schema)).

Kimi, Copilot CLI, Amp and others can use 1 or 2 today.

**Antigravity's `PreToolUse` is a permission gate.** It reads every answer as a decision, and an
empty one denies the tool, so Herdrmon doesn't use it: it records `invoke_subagent` children on
`PostToolUse`. Its payloads are camelCase (`hookEventName`, `toolCall`); the core maps them
(`normalizeHookPayload()`), and a `Stop` with `fullyIdle: false` doesn't end the turn. A dedicated adapter is a
small addition to `tools/subagents-install.mjs`: a detection rule, a file to write, and its
uninstall.
