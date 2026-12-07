// Opt-in rules Herdrmon hands to agents through its hooks (tools/subagents-hook.mjs), at
// session start. The toggle lives in shared state; the hooks run outside Herdr, so it is
// mirrored to <herdr-home>/herdrmon/agent-policy.json, the file they read.

import * as fs from "fs/promises";
import { appHome, checking, exec, notify, readTextFile, setShared, shared } from "herdr";

export const WORKTREES_KEY = "herdrmon.worktrees";

export const worktreesEnabled = () => shared(WORKTREES_KEY) === true;

// The agents connected through Herdrmon's hooks (installed.json, written by the hook installer
// that tools/install.mjs copies to <herdr-home>/herdrmon/hooks/); null until read. Without hooks
// the worktree setting can't reach any agent, so Options says so.
let hookAgents = null;
let hookState = { agents: [], pending: [], off: false, available: false };
export const installedHookAgents = () => hookAgents;
export const agentHookState = () => hookState;

export const AGENT_LABELS = { cursor: "Cursor", claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi" };
export const agentLabel = (key) => AGENT_LABELS[key] ?? key;

const hooksDir = () => `${appHome()}/herdrmon/hooks`;
const readJson = async (file) => {
  try {
    const raw = await readTextFile(file);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
// Herdr's fs/promises has exists() (no stat); Node's doesn't, so tests fall back to access().
const exists = async (file) => {
  try {
    return typeof fs.exists === "function" ? await fs.exists(file) : (await fs.access(file), true);
  } catch {
    return false;
  }
};

/** Pending: agents that only run new hooks once their user approves them (Codex) and haven't
 *  run Herdrmon's since they last changed (seen.json, written by the hook itself). */
export function pendingApprovals(installed, seen) {
  return Object.entries(installed?.agents ?? {})
    .filter(([key, info]) => info?.approval?.hint
      && !(seen?.[key] && Date.parse(seen[key]) >= Date.parse(info.approval.changedAt ?? 0)))
    .map(([agent, info]) => ({ agent, hint: info.approval.hint, since: info.approval.changedAt ?? "" }));
}

export async function loadHookAgents() {
  const [installed, seen, off, available] = await Promise.all([
    readJson(`${hooksDir()}/installed.json`),
    readJson(`${hooksDir()}/seen.json`),
    exists(`${hooksDir()}/disconnected`),
    exists(`${hooksDir()}/herdrmon-hooks.mjs`),
  ]);
  hookAgents = Object.keys(installed?.agents ?? {});
  const pending = pendingApprovals(installed, seen);
  hookState = { agents: hookAgents, pending, pendingSince: Object.fromEntries(pending.map((p) => [p.agent, p.since])), off, available };
  return hookAgents;
}

/** "Connect my agents": wires the agents found on this computer, or removes Herdrmon's hooks
 *  from all of them (and remembers it, so updates don't wire them again). */
export async function setAgentsConnected(on) {
  if (checking()) return hookAgents;
  const args = [`${hooksDir()}/herdrmon-hooks.mjs`, on ? "install" : "uninstall", "--app-home", appHome()];
  await exec("node", args).catch(() => null);
  if (on) await syncInstructions();
  return loadHookAgents();
}

export const HOOKS_HELP = "Turn on Connect my agents above.";

async function writePolicy(worktrees) {
  const dir = `${appHome()}/herdrmon`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/agent-policy.json`, `${JSON.stringify({ version: 1, worktrees }, null, 2)}\n`);
}

// Agents that read the policy from an instructions file (OpenCode 2's global AGENTS.md) get it
// rewritten by the installed hook's `sync`; the others read the JSON file themselves.
const syncInstructions = () => exec("node", [`${appHome()}/herdrmon/hooks/herdrmon-hook.mjs`, "sync"]).catch(() => {});

export function setWorktrees(on) {
  setShared(WORKTREES_KEY, on === true);
  writePolicy(on === true).then(syncInstructions).catch(() => {});
}

// Once per start, so a deleted or stale file follows the setting again.
export function syncAgentPolicy() {
  if (checking()) return;
  writePolicy(worktreesEnabled()).then(syncInstructions).catch(() => {});
  loadHookAgents().then(notifyPendingApprovals).catch(() => {});
}

// One notification per change of an agent's hooks that waits for its user's approval (Codex),
// so people who never open Settings still learn the one step left.
const NOTIFIED_KEY = "herdrmon.hookApprovalNotified";
function notifyPendingApprovals() {
  for (const { agent, hint } of hookState.pending) {
    const notified = shared(NOTIFIED_KEY) ?? {};
    if (notified[agent] === hookState.pendingSince?.[agent]) continue;
    notify({
      title: `Herdrmon: one step left for ${agentLabel(agent)}`,
      body: hint,
      level: "info",
      timeout: 20000,
      action: { name: "herdrmon.options" },
    });
    setShared(NOTIFIED_KEY, { ...notified, [agent]: hookState.pendingSince?.[agent] ?? true });
  }
}
