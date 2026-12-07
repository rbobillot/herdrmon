import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CURSOR_SUBAGENT_DONE_TTL_MS,
  SUBAGENT_DONE_TTL_MS,
  formatElapsedMs,
  isHookSubagent,
  mergeParentSubagents,
  parseSubagentTranscript,
  subagentSourceLabel,
} from "../mods/herdrmon/subagents-model.js";

import {
  detectAgents,
  doctorSubagentHooks,
  installSubagentHooks,
  markerPath,
  uninstallSubagentHooks,
} from "./subagents-install.mjs";
import { parseTalkRecord } from "../mods/herdrmon/interactions.js";

const HOOK_SCRIPT = path.join(import.meta.dirname, "subagents-hook.mjs");
const CURSOR_COMPAT_HOOK_SCRIPT = path.join(import.meta.dirname, "cursor-subagents-hook.mjs");

function runHook(event, { appHome, terminalId = "t1hr", args = [], script = HOOK_SCRIPT } = {}) {
  const env = { ...process.env, HERDR_APP_HOME: appHome };
  if (terminalId == null) delete env.HC_TERMINAL_ID;
  else env.HC_TERMINAL_ID = terminalId;
  return spawnSync(process.execPath, [script, ...args], {
    input: event == null ? "" : JSON.stringify(event),
    encoding: "utf8",
    env,
  });
}

test("v1 attempts, future and expired deliveries are never talk edges", () => {
  const row = { version: 2, kind: "talk", from: "t1", to: "t3", at: 1 };
  assert.deepEqual(parseTalkRecord(row, 30_000), row);
  assert.equal(parseTalkRecord(row, 30_001), null);
  assert.equal(parseTalkRecord(row, 0), null);
  assert.equal(parseTalkRecord({ ...row, version: 1 }, 5), null);
});

test("installed shell shim writes isolated, content-free talk records from a foreign cwd", { skip: process.platform === "win32" }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-talk-"));
  try {
    const cwd = path.join(tmp, "foreign"), home = path.join(tmp, "home"), config = path.join(tmp, "xdg");
    const script = path.join(tmp, "standalone hook.mjs");
    fs.mkdirSync(cwd);
    fs.copyFileSync(HOOK_SCRIPT, script); // No sibling modules are available to the hook.
    const [claude] = installSubagentHooks({ home, hookScript: script, agents: ["claude"] });
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: config, HC_TERMINAL_ID: "t1hr" };
    delete env.HERDR_APP_HOME;
    const run = (event, customEnv = env) => {
      const res = spawnSync(claude.shimPath, { cwd, env: customEnv, input: JSON.stringify(event), encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout.trim(), "{}");
    };
    const send = { hook_event_name: "PostToolUse", tool_name: "Bash", session_id: "claude-1",
      tool_input: { command: `hc send --force --if idle machine/t7 'only for the peer; &'` },
      tool_response: { stdout: '{"turn":2,"started":null,"status":null}', stderr: "", interrupted: false } };
    const app = path.join(config, "herdr-app"), talkDir = path.join(app, "herdrmon-talk", "t1hr");
    run(send);
    const first = fs.readdirSync(talkDir);
    assert.equal(first.length, 1);
    const row = JSON.parse(fs.readFileSync(path.join(talkDir, first[0]), "utf8"));
    assert.deepEqual(row, { kind: "talk", version: 2, from: "t1hr", to: "machine/t7", at: row.at });
    assert.ok(Date.now() - row.at >= 0 && Date.now() - row.at < 5_000);
    assert.equal(fs.existsSync(path.join(app, "herdrmon-subagents")), false);
    fs.writeFileSync(path.join(talkDir, "stale.json"), JSON.stringify({ ...row, at: row.at - 61_000 }));
    run({ ...send, tool_input: { command: "hc send t3 hi" } });
    const files = fs.readdirSync(talkDir).sort();
    assert.equal(files.length, 2);
    assert.ok(files.includes(first[0]) && !files.includes("stale.json"));
    for (const hook_event_name of ["UserPromptSubmit", "Stop", "SessionEnd"]) run({ hook_event_name });
    assert.deepEqual(fs.readdirSync(talkDir).sort(), files);
    const other = path.join(tmp, "override");
    run(send, { ...env, HERDR_APP_HOME: other, HC_TERMINAL_ID: ".." });
    assert.equal(fs.existsSync(other), false);
    run(send, { ...env, HERDR_APP_HOME: other });
    assert.equal(fs.readdirSync(path.join(other, "herdrmon-talk", "t1hr")).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("shell hooks require a completed direct delivery, never an attempted or ambiguously successful command", (t) => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "hook-delivery-"));
  t.after(() => fs.rmSync(appHome, { recursive: true, force: true }));
  const dir = path.join(appHome, "herdrmon-talk", "t1hr");
  const cursor = { hook_event_name: "postToolUse", tool_name: "Shell",
    conversation_id: "cursor-1", tool_input: { command: 'hc send --json t2 "private text"' },
    tool_output: JSON.stringify({ exitCode: 0, stdout: "private output", stderr: "" }) };
  const codex = { hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "call_1", session_id: "s",
    tool_input: { command: "hc send remote/t7 secret" },
    tool_response: '{"turn":3,"started":true,"wait":null,"status":"working"}' };
  const run = (event, agent = "cursor") => {
    const res = runHook(event, { appHome, args: ["--agent", agent] });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), "{}");
  };
  for (const hook_event_name of ["preToolUse", "postToolUseFailure"]) run({ ...cursor, hook_event_name });
  for (const command of [
    "hc send t2 hi || true", "exit 0 && hc send t2 hi", "false && hc send t2 hi; true",
    "hc send t2 hi | cat", "hc send t2 hi &", "hc send t2 hi >file", "hc send t2 hi\ntrue",
    "sh -nc 'hc send t2 hi'", 'hc send "$TARGET" hi', "hc send t2 $TEXT", "hc send t2 `echo hi`",
    "echo 'hc send t2 hi'", "hc send t2 {hi,bye}", "hc send --wait t2 hi", "hc send --help t2 hi",
    "hc --skill", "hc send --if --help t2 hi", "hc send t2 ''", "hc send t1hr hi",
    "HC_TERMINAL_ID=t2 hc send t3 hi", "FAKE=/opt/bin/hc send t3 hi",
  ]) run({ ...cursor, tool_input: { command } });
  for (const fields of [{ run_in_background: true }, { block_until_ms: 0 }, { env: { HC_SOCKET: "/elsewhere" } }]) {
    run({ ...cursor, tool_input: { ...cursor.tool_input, ...fields } });
  }
  for (const output of [null, {}, { exitCode: 1 }, { exitCode: null }, { exitCode: 0, interrupted: true },
    { status: "running", exitCode: 0 }, { backgroundTaskId: "job", exitCode: 0 }, { error: "denied", exitCode: 0 }]) {
    run({ ...cursor, tool_output: JSON.stringify(output) });
  }
  for (const raw of ["", "Permission denied", '{"exitCode":0}', '{"error":{"kind":"blocked"}}']) {
    run({ ...codex, tool_response: raw }, "codex");
  }
  run({ ...codex, tool_target_is_remote: true }, "codex");
  assert.equal(fs.existsSync(dir), false, "no attempt should create a record");
  run(cursor);
  run(codex, "codex");
  run({ ...codex, tool_name: "exec_command", tool_input: { cmd: ["hc", "send", "--", "t9", "-hi"] } }, "codex");
  const records = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f))));
  assert.deepEqual(records.map((r) => r.to).sort(), ["remote/t7", "t2", "t9"]);
  for (const r of records) assert.deepEqual(r, { kind: "talk", version: 2, from: "t1hr", to: r.to, at: r.at });
});

test("pane-scoped hc passes through the real process and records only fresh successful sends", { skip: process.platform === "win32" }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "native-delivery-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, "bin"), scoped = path.join(tmp, "selected pane"), cwd = path.join(tmp, "foreign cwd");
  for (const dir of [bin, scoped, cwd]) fs.mkdirSync(dir);
  const adapter = path.join(import.meta.dirname, "native-bin", "hc");
  fs.symlinkSync(adapter, path.join(scoped, "hc"));
  const real = path.join(bin, "hc");
  fs.writeFileSync(real, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "ls") {
  const swapped = fs.existsSync("swapped");
  console.log(JSON.stringify({ terminals: [{ name: "peer", state: "live", address: swapped ? "t9" : "t7" }] }));
} else if (process.env.DIE) {
  process.kill(process.pid, "SIGTERM");
} else {
  if (process.env.SWAP) fs.writeFileSync("swapped", "");
  process.stdout.write(JSON.stringify([args, fs.readFileSync(0, "utf8"), process.cwd(), process.env.TEST_VALUE]));
  process.stderr.write("native stderr");
  process.exitCode = Number(process.env.TEST_CODE || 0);
}`, { mode: 0o755 });
  const app = path.join(tmp, "app"), env = { ...process.env, HC_TERMINAL_ID: "t1",
    HERDR_APP_HOME: app, PATH: [scoped, path.dirname(adapter), bin, process.env.PATH].join(path.delimiter), TEST_VALUE: "intact" };
  delete env.HERDRMON_REAL_HC;
  const invoke = (args, extra = {}) => spawnSync("hc", args,
    { env: { ...env, ...extra }, cwd, input: "stdin stays native", encoding: "utf8", timeout: 5000 });
  const dir = path.join(app, "herdrmon-talk", "t1");
  const rows = () => fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f)))) : [];
  const direct = ["send", "--if=idle", "--force", "machine/t2", "private $() text\nsecond line"];
  const ok = invoke(direct);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stderr, "native stderr");
  assert.deepEqual(JSON.parse(ok.stdout), [direct, "stdin stays native", fs.realpathSync(cwd), "intact"]);
  assert.equal(invoke(["send", "--wait", "peer", "via alias"], { HERDRMON_REAL_HC: real }).status, 0);
  assert.deepEqual(rows().map((r) => r.to).sort(), ["machine/t2", "t7"]);
  // The fake CLI returns success for its help/no-ops too.
  for (const args of [["send", "--help", "t7", "text"], ["wait", "t7"], ["send", "unknown", "text"]]) {
    assert.equal(invoke(args).status, 0);
  }
  assert.equal(invoke(direct, { TEST_CODE: "19" }).status, 19);
  assert.equal(invoke(direct, { DIE: "1" }).signal, "SIGTERM");
  assert.equal(invoke(direct, { HC_TERMINAL_ID: "" }).status, 0);
  assert.equal(invoke(direct, { HC_SOCKET: "other", HC_TERMINAL_SOCKET: "own" }).status, 0);
  assert.equal(invoke(["send", "peer", "alias reassigned"], { SWAP: "1" }).status, 0);
  // Advance wall time after every read: a long send --wait completion isn't a new delivery.
  const clock = path.join(tmp, "clock.cjs");
  fs.writeFileSync(clock, "let now = Date.now(); Date.now = () => (now += 31000);");
  assert.equal(invoke(["send", "--wait", "t2", "long turn"], { NODE_OPTIONS: `--require "${clock}"` }).status, 0);
  const failed = spawnSync("/bin/sh", ["-c", "hc send t8 'oops' || true"],
    { cwd, env: { ...env, TEST_CODE: "1" }, encoding: "utf8" });
  assert.equal(failed.status, 0);
  assert.deepEqual(rows().map((r) => r.to).sort(), ["machine/t2", "t7"], "no masked or stale delivery");
  for (const r of rows()) assert.deepEqual(r, { kind: "talk", version: 2, from: "t1", to: r.to, at: r.at });
});

test("direct adapter invocation requires neither an executable shim nor shell configuration", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "direct-hc-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  // Node itself is a native executable on every platform; use the local script as its send verb.
  fs.writeFileSync(path.join(tmp, "send"), `process.stdout.write(JSON.stringify(process.argv.slice(2)))`);
  const env = { ...process.env, HERDRMON_REAL_HC: process.execPath, HC_TERMINAL_ID: "t5", HERDR_APP_HOME: tmp };
  const args = ["t7", "a & b \"quoted\""];
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "native-bin", "hc"), "send", ...args],
    { cwd: tmp, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), args);
  const dir = path.join(tmp, "herdrmon-talk", "t5");
  assert.equal(fs.readdirSync(dir).length, 1);
});

test("parseSubagentTranscript extracts Cursor prompt, tools, replies, and turn_ended", () => {
  const jsonl = [
    JSON.stringify({
      role: "user",
      message: {
        content: [{ type: "text", text: "<timestamp>Today</timestamp>\n<user_query>\nInspect subagents\n</user_query>" }],
      },
    }),
    JSON.stringify({
      role: "assistant",
      message: {
        content: [
          { type: "tool_use", name: "ReadFile", input: { path: "mods/herdrmon/model.js" } },
          { type: "tool_use", name: "Shell", input: { command: "git status" } },
          { type: "text", text: "Found the cast logic." },
        ],
      },
    }),
    JSON.stringify({ type: "turn_ended", status: "done" }),
  ].join("\n");

  const parsed = parseSubagentTranscript(jsonl);
  assert.equal(parsed.prompt, "Inspect subagents");
  assert.equal(parsed.ended, true);
  assert.equal(parsed.endStatus, "done");
  assert.deepEqual(parsed.entries, [
    { kind: "tool", name: "ReadFile", detail: "mods/herdrmon/model.js" },
    { kind: "tool", name: "Shell", detail: "git status" },
    { kind: "text", name: "Reply", detail: "Found the cast logic." },
  ]);
});

test("parseSubagentTranscript extracts Claude Code and Codex JSONL formats", () => {
  const claudeJsonl = [
    JSON.stringify({
      type: "user",
      agentId: "a1b2c3",
      message: { role: "user", content: "Inspect the git cache implementation" },
    }),
    JSON.stringify({
      type: "assistant",
      agentId: "a1b2c3",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", name: "Read", input: { file_path: "mods/herdrmon/git.js" } },
          { type: "text", text: "Checking cache TTLs now." },
        ],
      },
    }),
  ].join("\n");

  const parsedClaude = parseSubagentTranscript(claudeJsonl);
  assert.equal(parsedClaude.prompt, "Inspect the git cache implementation");
  assert.equal(parsedClaude.ended, false);
  assert.deepEqual(parsedClaude.entries, [
    { kind: "tool", name: "Read", detail: "mods/herdrmon/git.js" },
    { kind: "text", name: "Reply", detail: "Checking cache TTLs now." },
  ]);

  const codexJsonl = [
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "Review PR diff" } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell_command", arguments: JSON.stringify({ cmd: "git diff" }) } }),
    JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Looks clean." } }),
    JSON.stringify({ type: "event_msg", payload: { type: "task_complete" } }),
  ].join("\n");

  const parsedCodex = parseSubagentTranscript(codexJsonl);
  assert.equal(parsedCodex.prompt, "Review PR diff");
  assert.equal(parsedCodex.ended, true);
  assert.deepEqual(parsedCodex.entries, [
    { kind: "tool", name: "shell_command", detail: "git diff" },
    { kind: "text", name: "Reply", detail: "Looks clean." },
  ]);
});

test("mergeParentSubagents merges hc run terminals and active/recent hook subagents across agents", () => {
  assert.equal(CURSOR_SUBAGENT_DONE_TTL_MS, SUBAGENT_DONE_TTL_MS);
  const now = 100000;
  const parent = { address: "t1hr", tabSettled: true, cwd: "/repo", app: "claude", program: { key: "claude", name: "Claude Code" } };
  const terminals = [
    { address: "t1k2", parent: "t1hr", status: "working", name: "reviewer", title: "review", program: { name: "Claude" } },
    { address: "t999", parent: "other", status: "working", name: "ignored" },
  ];
  const hooks = [
    { id: "cb2abc", agent: "cursor", parentTerminal: "t1hr", type: "explore", task: "Check hooks", model: "sonnet", status: "working", background: true, startedAt: now - 5000 },
    { id: "t2edef", parentTerminal: "t1hr", type: "generalPurpose", task: "Recent", status: "done", startedAt: now - 9000, finishedAt: now - 3000 },
    { id: "b62old", agent: "codex", parentTerminal: "t1hr", type: "explore", task: "Expired", status: "done", startedAt: now - 60000, finishedAt: now - SUBAGENT_DONE_TTL_MS - 1000 },
  ];
  const subs = mergeParentSubagents(parent, terminals, hooks, {
    now,
    pickSpecies: (id) => `mon-${id}`,
    isShiny: () => false,
    paneByTerminal: { t1k2: { pane: "p1", tab: "kept" } }, tabs: { kept: { settled: false } },
  });
  assert.equal(subs.length, 3);
  assert.equal(subs[0].kind, "terminal");
  assert.equal(subs[0].pane, "p1");
  assert.equal(subs[0].tabSettled, false, "kept children use their own tab's state");
  assert.equal(subs[1].kind, "hook");
  assert.equal(isHookSubagent(subs[1]), true);
  assert.equal(subs[1].agent, "cursor");
  assert.equal(subagentSourceLabel(subs[1]), "Cursor Task");
  assert.equal(subs[1].subagentId, "cb2abc");
  assert.equal(subs[1].status, "working");
  assert.equal(subs[1].background, true);
  assert.equal(subs[1].tabSettled, true);
  assert.equal(subs[2].agent, "claude");
  assert.equal(subagentSourceLabel(subs[2]), "Claude Agent");
  assert.equal(subs[2].subagentId, "t2edef");
  assert.equal(subs[2].status, "done");
  assert.equal(isHookSubagent({ kind: "cursor" }), true);
  assert.equal(subagentSourceLabel({ kind: "hook", agent: "opencode" }), "OpenCode subagent");
});

test("formatElapsedMs formats seconds, minutes, and hours", () => {
  assert.equal(formatElapsedMs(4900), "4s");
  assert.equal(formatElapsedMs(125000), "2m 05s");
  assert.equal(formatElapsedMs(3660000), "1h 1m");
});

test("subagents hook records subagentStart/Stop, keeps cursor wrapper compatible, and cleans up", () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-hook-"));
  try {
    const startRes = runHook({
      hook_event_name: "subagentStart",
      conversation_id: "conv-1",
      subagent_id: "cb2a10",
      subagent_type: "explore",
      subagent_model: "claude-4.5-sonnet",
      task: "Search codebase for hooks",
      transcript_path: "/tmp/chats/conv-1/conv-1.jsonl",
    }, { appHome, args: ["--no-decision"], script: CURSOR_COMPAT_HOOK_SCRIPT });
    assert.equal(startRes.status, 1);
    assert.equal(startRes.stdout, "");

    const subFile = path.join(appHome, "herdrmon-subagents", "t1hr", "cb2a10.json");
    assert.equal(fs.existsSync(subFile), true);
    const started = JSON.parse(fs.readFileSync(subFile, "utf8"));
    assert.equal(started.status, "working");
    assert.equal(started.agent, "cursor");
    assert.equal(started.type, "explore");
    assert.equal(started.transcriptPath, "/tmp/chats/conv-1/subagents/cb2a10.jsonl");

    const stopRes = runHook({
      hook_event_name: "subagentStop",
      conversation_id: "conv-1",
      subagent_id: "cb2a10",
      status: "completed",
      agent_transcript_path: "/tmp/chats/conv-1/subagents/cb2a10.jsonl",
    }, { appHome, script: CURSOR_COMPAT_HOOK_SCRIPT });
    assert.equal(stopRes.status, 0);
    assert.equal(stopRes.stdout.trim(), "{}");
    const stopped = JSON.parse(fs.readFileSync(subFile, "utf8"));
    assert.equal(stopped.status, "done");
    assert.ok(stopped.finishedAt >= started.startedAt);

    const promptRes = runHook({ hook_event_name: "beforeSubmitPrompt", conversation_id: "conv-1" }, { appHome });
    assert.equal(promptRes.status, 0);
    assert.equal(fs.existsSync(subFile), false);

    runHook({
      hook_event_name: "subagentStart",
      conversation_id: "conv-1",
      subagent_id: "t2eb62",
      subagent_type: "generalPurpose",
    }, { appHome, args: ["--no-decision"] });
    const stopParentRes = runHook({ hook_event_name: "stop", conversation_id: "conv-1", status: "aborted" }, { appHome });
    assert.equal(stopParentRes.status, 0);
    const afterStop = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "t2eb62.json"), "utf8"));
    assert.equal(afterStop.status, "done");

    const endRes = runHook({ hook_event_name: "sessionEnd", conversation_id: "conv-1" }, { appHome });
    assert.equal(endRes.status, 0);
    assert.equal(fs.existsSync(path.join(appHome, "herdrmon-subagents", "t1hr")), false);
  } finally {
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

test("subagents hook tracks Cursor CLI preToolUse(Task), parallel child transcripts, background tasks, and postToolUse", () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-cli-hook-"));
  const convDir = path.join(appHome, "agent-transcripts", "parent-conv");
  const subDir = path.join(convDir, "subagents");
  fs.mkdirSync(subDir, { recursive: true });
  const sub1Transcript = path.join(subDir, "sub-uuid-1.jsonl");
  const sub2Transcript = path.join(subDir, "sub-uuid-2.jsonl");
  fs.writeFileSync(sub1Transcript, JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "Prompt one: inspect party.js" }] } }) + "\n");
  fs.writeFileSync(sub2Transcript, JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "Prompt two: inspect world.js" }] } }) + "\n");

  try {
    const t1 = runHook({
      hook_event_name: "preToolUse",
      conversation_id: "parent-conv",
      transcript_path: path.join(convDir, "parent-conv.jsonl"),
      tool_name: "Task",
      tool_use_id: "tool_task_1",
      tool_input: {
        subagent_type: "explore",
        description: "Inspect party.js",
        prompt: "Prompt one: inspect party.js",
        model: "claude-4.5-sonnet",
      },
    }, { appHome, args: ["--no-decision"] });
    assert.equal(t1.status, 1);
    assert.equal(t1.stdout, "");

    runHook({
      hook_event_name: "preToolUse",
      conversation_id: "parent-conv",
      transcript_path: path.join(convDir, "parent-conv.jsonl"),
      tool_name: "Task",
      tool_use_id: "tool_task_2",
      tool_input: {
        subagent_type: "generalPurpose",
        description: "Inspect world.js",
        prompt: "Prompt two: inspect world.js",
        run_in_background: true,
      },
    }, { appHome, args: ["--no-decision"] });

    runHook({
      hook_event_name: "preToolUse",
      conversation_id: "sub-uuid-2",
      transcript_path: sub2Transcript,
      tool_name: "ReadFile",
    }, { appHome, args: ["--no-decision"] });

    const rec1 = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_1.json"), "utf8"));
    const rec2 = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_2.json"), "utf8"));
    assert.equal(rec1.status, "working");
    assert.equal(rec1.transcriptPath, null);
    assert.equal(rec2.status, "working");
    assert.equal(rec2.background, true);
    assert.equal(rec2.transcriptPath, sub2Transcript);

    runHook({
      hook_event_name: "postToolUse",
      conversation_id: "parent-conv",
      transcript_path: path.join(convDir, "parent-conv.jsonl"),
      tool_name: "Task",
      tool_use_id: "tool_task_1",
      tool_output: JSON.stringify({ agentId: "sub-uuid-1" }),
    }, { appHome });
    const rec1Done = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_1.json"), "utf8"));
    assert.equal(rec1Done.status, "done");
    assert.equal(rec1Done.transcriptPath, sub1Transcript);

    runHook({
      hook_event_name: "postToolUse",
      conversation_id: "parent-conv",
      transcript_path: path.join(convDir, "parent-conv.jsonl"),
      tool_name: "Task",
      tool_use_id: "tool_task_2",
      tool_output: JSON.stringify({ agentId: "sub-uuid-2", status: "running_in_background" }),
    }, { appHome });
    const rec2Still = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_2.json"), "utf8"));
    assert.equal(rec2Still.status, "working");
    assert.equal(rec2Still.background, true);

    // Providers can move a foreground invocation into the background at post time.
    runHook({ hook_event_name: "postToolUse", tool_name: "Task", tool_use_id: "async-only",
      tool_output: { isAsync: true, agentId: "late-background" } }, { appHome });
    const asyncOnly = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "async-only.json"), "utf8"));
    assert.equal(asyncOnly.background, true);
    assert.equal(asyncOnly.finishedAt, null);

    runHook({ hook_event_name: "stop", conversation_id: "parent-conv" }, { appHome });
    assert.equal(JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_2.json"), "utf8")).status, "working");

    runHook({
      hook_event_name: "stop",
      conversation_id: "sub-uuid-2",
      transcript_path: sub2Transcript,
      status: "completed",
    }, { appHome });
    const rec2Done = JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon-subagents", "t1hr", "tool_task_2.json"), "utf8"));
    assert.equal(rec2Done.status, "done");
  } finally {
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

test("subagents hook tracks Claude Code PascalCase PreToolUse(Agent) + SubagentStart correlation, Codex, and OpenCode", () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-multi-agent-hook-"));
  const claudeDir = path.join(appHome, ".claude", "projects", "repo", "session-1", "subagents");
  fs.mkdirSync(claudeDir, { recursive: true });
  const claudeTranscript = path.join(claudeDir, "agent-abc999.jsonl");
  fs.writeFileSync(claudeTranscript, JSON.stringify({ type: "user", message: { role: "user", content: "Explore model" } }) + "\n");

  try {
    // Claude Code fires PreToolUse(Agent), then SubagentStart with a separate agent_id
    const pre = runHook({
      hook_event_name: "PreToolUse",
      session_id: "session-1",
      transcript_path: path.join(appHome, ".claude", "projects", "repo", "session-1.jsonl"),
      tool_name: "Agent",
      tool_use_id: "toolu_01",
      tool_input: {
        subagent_type: "Explore",
        description: "Explore model.js",
        prompt: "Inspect mods/herdrmon/model.js",
        model: "sonnet",
      },
    }, { appHome });
    assert.equal(pre.status, 0);
    assert.equal(pre.stdout.trim(), "{}");

    runHook({
      hook_event_name: "SubagentStart",
      session_id: "session-1",
      agent_id: "abc999",
      agent_type: "Explore",
      agent_transcript_path: claudeTranscript,
    }, { appHome });

    const termDir = path.join(appHome, "herdrmon-subagents", "t1hr");
    const filesAfterStart = fs.readdirSync(termDir).filter((f) => f.endsWith(".json"));
    assert.deepEqual(filesAfterStart, ["toolu_01.json"]);
    const claudeRec = JSON.parse(fs.readFileSync(path.join(termDir, "toolu_01.json"), "utf8"));
    assert.equal(claudeRec.agent, "claude");
    assert.equal(claudeRec.childConversationId, "abc999");
    assert.equal(claudeRec.transcriptPath, claudeTranscript);
    assert.equal(claudeRec.task, "Explore model.js");
    assert.equal(claudeRec.status, "working");

    runHook({
      hook_event_name: "SubagentStop",
      session_id: "session-1",
      agent_id: "abc999",
      agent_type: "Explore",
      agent_transcript_path: claudeTranscript,
    }, { appHome });
    const claudeStopped = JSON.parse(fs.readFileSync(path.join(termDir, "toolu_01.json"), "utf8"));
    assert.equal(claudeStopped.status, "done");

    // Codex spawn_agent + explicit --agent opencode
    runHook({
      hook_event_name: "PreToolUse",
      session_id: "codex-1",
      transcript_path: "/Users/me/.codex/sessions/rollout-1.jsonl",
      tool_name: "spawn_agent",
      tool_use_id: "call_codex_1",
      tool_input: { message: "Write unit tests" },
    }, { appHome });
    const codexRec = JSON.parse(fs.readFileSync(path.join(termDir, "call_codex_1.json"), "utf8"));
    assert.equal(codexRec.agent, "codex");
    assert.equal(codexRec.task, "Write unit tests");

    runHook({
      hook_event_name: "SubagentStart",
      session_id: "oc-1",
      agent_id: "oc_sub_1",
      agent_type: "general",
      task: "Refactor helper",
    }, { appHome, args: ["--agent", "opencode"] });
    const ocRec = JSON.parse(fs.readFileSync(path.join(termDir, "oc_sub_1.json"), "utf8"));
    assert.equal(ocRec.agent, "opencode");
    assert.equal(ocRec.status, "working");

    runHook({ hook_event_name: "UserPromptSubmit", session_id: "session-1" }, { appHome });
    assert.equal(fs.existsSync(path.join(termDir, "toolu_01.json")), false);
    assert.equal(fs.existsSync(path.join(termDir, "oc_sub_1.json")), true);

    runHook({ hook_event_name: "SessionEnd", session_id: "session-1" }, { appHome });
    assert.equal(fs.existsSync(termDir), false);
  } finally {
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

const THREE = ["cursor", "claude", "codex"];

test("subagents-install wires Cursor, Claude Code, and Codex idempotently while preserving existing hooks", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-hooks-install-"));
  try {
    fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, ".claude", "settings.json"), JSON.stringify({
      model: "opus",
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "existing-guard" }] }],
      },
    }, null, 2));

    installSubagentHooks({ home: fakeHome, agents: THREE });
    // Second run must be idempotent without duplicating entries
    installSubagentHooks({ home: fakeHome, agents: THREE });

    const doc = doctorSubagentHooks({ home: fakeHome, agents: THREE });
    for (const row of doc) {
      assert.equal(row.shimExists, true, row.agent);
      assert.deepEqual(row.missingEvents, [], row.agent);
    }

    const claudeCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeCfg.model, "opus");
    assert.equal(claudeCfg.hooks.PreToolUse.length, 2);
    assert.equal(claudeCfg.hooks.PreToolUse[0].matcher, "Bash");
    assert.equal(claudeCfg.hooks.PreToolUse[1].matcher, "Agent|Task|Bash");
    assert.equal(claudeCfg.hooks.PostToolUse[0].matcher, "Agent|Task|Bash");
    assert.equal(claudeCfg.hooks.SubagentStart.length, 1);
    assert.equal(fs.existsSync(path.join(fakeHome, ".claude", "settings.json.herdrmon-bak")), true);

    const cursorCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, ".cursor", "hooks.json"), "utf8"));
    assert.equal(cursorCfg.hooks.preToolUse.length, 1);
    assert.equal(cursorCfg.hooks.preToolUse[0].command, "./hooks/herdrmon-subagents --no-decision");

    const codexCfgPath = path.join(fakeHome, ".codex", "hooks.json");
    const codexCfg = JSON.parse(fs.readFileSync(codexCfgPath, "utf8"));
    assert.equal(codexCfg.hooks.PreToolUse[0].matcher, "spawn_agent|Agent|Task|Bash|shell|exec_command");
    assert.ok(codexCfg.hooks.SubagentStart && codexCfg.hooks.SubagentStop, "Codex reports its children with SubagentStart / SubagentStop");
    assert.equal(codexCfg.hooks.SessionEnd.at(-1).hooks[0].timeout, 3, "Codex clamps SessionEnd hooks to 3 s");
    assert.match(codexCfg.hooks.PostToolUse[0].matcher, /\bBash\b/);
    codexCfg.hooks.PostToolUse[0].matcher = "spawn_agent|Agent|Task";
    claudeCfg.hooks.PostToolUse[0].matcher = "Agent|Task";
    fs.writeFileSync(path.join(fakeHome, ".claude", "settings.json"), JSON.stringify(claudeCfg));
    fs.writeFileSync(codexCfgPath, JSON.stringify(codexCfg));
    for (const { missingEvents } of doctorSubagentHooks({ home: fakeHome, agents: ["claude", "codex"] })) {
      assert.deepEqual(missingEvents, ["PostToolUse"]);
    }
    installSubagentHooks({ home: fakeHome, agents: THREE });
    for (const { missingEvents } of doctorSubagentHooks({ home: fakeHome, agents: THREE })) assert.deepEqual(missingEvents, []);

    uninstallSubagentHooks({ home: fakeHome, agents: THREE });
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeAfter.hooks.PreToolUse.length, 1);
    assert.equal(claudeAfter.hooks.PreToolUse[0].matcher, "Bash");
    assert.equal(claudeAfter.hooks.SubagentStart, undefined);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

// A fake hc that reports FAKE_HC_STATE as the terminal's state, and a file standing in for the tty.
function cursorStatusRun(t, event, { state = "", args = ["--agent", "cursor", "--root-status"] } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-status-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, "bin"), tty = path.join(tmp, "tty");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "hc"), '#!/bin/sh\nprintf \'{"status":{"state":"%s"}}\\n\' "$FAKE_HC_STATE"\n');
  fs.chmodSync(path.join(bin, "hc"), 0o755);
  fs.writeFileSync(tty, "");
  const res = spawnSync(process.execPath, [HOOK_SCRIPT, ...args], {
    input: JSON.stringify(event),
    encoding: "utf8",
    env: {
      ...process.env,
      HERDR_APP_HOME: path.join(tmp, "app"),
      HC_TERMINAL_ID: "t1hr",
      HERDRMON_STATUS_TTY: tty,
      FAKE_HC_STATE: state,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    },
  });
  return { status: res.status, stdout: res.stdout.trim(), report: fs.readFileSync(tty, "utf8").replace(/^\x1b\]7501;|\x1b\\$/g, "") };
}

test("--root-status reports cursor-agent's state with OSC 7501, like awesome-ai-setup's mux-agent-status", { skip: process.platform === "win32" }, (t) => {
  const run = (event, opts) => cursorStatusRun(t, { conversation_id: "c1", ...event }, opts);
  assert.equal(run({ hook_event_name: "sessionStart" }).report, "state=idle:app=cursor-agent");
  // A prompt on the command line can fire beforeSubmitPrompt first: sessionStart leaves it working.
  assert.equal(run({ hook_event_name: "sessionStart" }, { state: "working" }).report, "");
  assert.equal(run({ hook_event_name: "beforeSubmitPrompt", prompt: "hi" }).report, "state=working:app=cursor-agent");
  assert.equal(run({ hook_event_name: "postToolUse", tool_name: "Shell" }).report, "state=working:app=cursor-agent");
  assert.equal(run({ hook_event_name: "stop", status: "completed" }).report, "state=done:app=cursor-agent");
  assert.equal(run({ hook_event_name: "stop", status: "error" }).report, "state=error:app=cursor-agent");
  assert.equal(run({ hook_event_name: "stop", status: "aborted" }).report, "state=idle:app=cursor-agent");
  assert.equal(run({ hook_event_name: "sessionEnd" }).report, "state=clear");
  // A subagent's own turn ending is not the root's.
  const child = run({ hook_event_name: "stop", status: "completed", transcript_path: "/x/agent-transcripts/c1/subagents/s1.jsonl" });
  assert.equal(child.report, "");
  // Without the flag, or for another agent, nothing is reported; hooks always answer {}.
  assert.equal(run({ hook_event_name: "stop" }, { args: ["--agent", "cursor"] }).report, "");
  assert.equal(run({ hook_event_name: "Stop" }, { args: ["--agent", "claude", "--root-status"] }).report, "");
  const blocked = run({ hook_event_name: "preToolUse", tool_name: "Shell" }, { args: ["--agent", "cursor", "--root-status", "--no-decision"] });
  assert.equal(blocked.status, 1);
  assert.equal(blocked.stdout, "");
  assert.equal(run({ hook_event_name: "stop" }).stdout, "{}");
});

test("the worktree policy reaches each agent's session start only when turned on", (t) => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-policy-"));
  t.after(() => fs.rmSync(appHome, { recursive: true, force: true }));
  const start = (agent, hook_event_name) => JSON.parse(runHook({ hook_event_name, session_id: "s1" }, { appHome, args: ["--agent", agent] }).stdout);
  assert.deepEqual(start("claude", "SessionStart"), {});

  fs.mkdirSync(path.join(appHome, "herdrmon"));
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  const claude = start("claude", "SessionStart").hookSpecificOutput;
  assert.equal(claude.hookEventName, "SessionStart");
  assert.match(claude.additionalContext, /worktree add ~\/\.herdr\/worktrees\/<repo>\/<slug>/);
  assert.equal(start("codex", "SessionStart").hookSpecificOutput.hookEventName, "SessionStart");

  // Herdr's own worktree folder setting is the one the policy names.
  fs.writeFileSync(path.join(appHome, "settings.json"), JSON.stringify({ worktrees: { directory: "~/dev/worktree/" } }));
  assert.match(start("cursor", "sessionStart").additional_context, /worktree add ~\/dev\/worktree\/<repo>\/<slug>/);
  // Other events never carry it.
  assert.equal(runHook({ hook_event_name: "Stop", session_id: "s1" }, { appHome, args: ["--agent", "claude"] }).stdout.trim(), "{}");

  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: false }));
  assert.deepEqual(start("cursor", "sessionStart"), {});
});

test("subagents-install reports Cursor's root status itself, unless another hook already does", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-status-install-"));
  try {
    const [cursor] = installSubagentHooks({ home, agents: ["cursor"] });
    assert.equal(cursor.rootStatus, "herdrmon");
    const cfgPath = path.join(home, ".cursor", "hooks.json");
    let cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(cfg.hooks.sessionStart[0].command, "./hooks/herdrmon-subagents --root-status");
    assert.equal(cfg.hooks.stop[0].command, "./hooks/herdrmon-subagents --root-status");
    assert.equal(cfg.hooks.preToolUse[0].command, "./hooks/herdrmon-subagents --no-decision");
    assert.equal(cfg.hooks.subagentStop[0].command, "./hooks/herdrmon-subagents");
    assert.equal(doctorSubagentHooks({ home, agents: ["cursor"] })[0].rootStatus, "herdrmon");

    // awesome-ai-setup's mux-agent-status already reports it: never twice.
    cfg.hooks.stop.unshift({ command: "./hooks/mux-agent-status stop", timeout: 5 });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));
    assert.equal(installSubagentHooks({ home, agents: ["cursor"] })[0].rootStatus, "external");
    cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(cfg.hooks.stop.length, 2);
    assert.equal(cfg.hooks.stop[1].command, "./hooks/herdrmon-subagents");
    assert.equal(cfg.hooks.sessionStart[0].command, "./hooks/herdrmon-subagents");
    assert.equal(doctorSubagentHooks({ home, agents: ["cursor"] })[0].rootStatus, "external");

    cfg.hooks.stop.shift();
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));
    assert.equal(installSubagentHooks({ home, agents: ["cursor"], cursorStatus: false })[0].rootStatus, "off");
    assert.equal(doctorSubagentHooks({ home, agents: ["cursor"] })[0].rootStatus, "missing");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("OpenCode and Pi adapters are plugins that import the core: task subagents and the live worktree policy", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-plugins-"));
  const saved = { HC_TERMINAL_ID: process.env.HC_TERMINAL_ID, HERDR_APP_HOME: process.env.HERDR_APP_HOME };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const home = path.join(tmp, "home"), appHome = path.join(tmp, "app");
  const results = installSubagentHooks({ home, appHome, agents: ["opencode", "pi"] });
  assert.deepEqual(results.map((r) => r.agent), ["opencode", "pi"]);
  const opencodeFile = path.join(home, ".config", "opencode", "plugins", "herdrmon.js");
  const piFile = path.join(home, ".pi", "agent", "extensions", "herdrmon.ts");
  assert.ok(fs.existsSync(opencodeFile) && fs.existsSync(piFile));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(markerPath(appHome), "utf8")).agents), ["opencode", "pi"]);

  process.env.HC_TERMINAL_ID = "t1hr";
  process.env.HERDR_APP_HOME = appHome;
  const { HerdrmonPlugin } = await import(`${pathToFileURL(opencodeFile).href}?${Date.now()}`);
  const hooks = await HerdrmonPlugin({});
  const system = () => { const out = { system: ["base"] }; return hooks["experimental.chat.system.transform"]({}, out).then(() => out.system); };
  assert.deepEqual(await system(), ["base"]);

  // Turned on in Herdrmon: the very next request carries it, no restart.
  fs.mkdirSync(path.join(appHome, "herdrmon"), { recursive: true });
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  const [, policy] = await system();
  assert.match(policy, /Herdrmon worktree policy/);

  await hooks["tool.execute.before"]({ tool: "task", sessionID: "ses1", callID: "call1" }, { args: { description: "Map the repo", prompt: "Map it", subagent_type: "explore" } });
  const recFile = path.join(appHome, "herdrmon-subagents", "t1hr", "call1.json");
  let rec = JSON.parse(fs.readFileSync(recFile, "utf8"));
  assert.equal(rec.agent, "opencode");
  assert.equal(rec.status, "working");
  assert.equal(rec.task, "Map the repo");
  await hooks["tool.execute.before"]({ tool: "bash", sessionID: "ses1", callID: "call2" }, { args: {} });
  assert.equal(fs.existsSync(path.join(appHome, "herdrmon-subagents", "t1hr", "call2.json")), false);
  await hooks["tool.execute.after"]({ tool: "task", sessionID: "ses1", callID: "call1", args: {} }, { output: "done" });
  rec = JSON.parse(fs.readFileSync(recFile, "utf8"));
  assert.equal(rec.status, "done");

  // Pi: its own prompt section, removed again when the policy is off.
  const piCopy = path.join(tmp, "pi-extension.mjs"); // Node runs the extension's JavaScript; Pi itself loads .ts
  fs.copyFileSync(piFile, piCopy);
  const { default: piExtension } = await import(pathToFileURL(piCopy).href);
  const handlers = {};
  piExtension({ on: (name, fn) => { handlers[name] = fn; } });
  const event = { systemPromptOptions: { sections: {} } };
  await handlers.before_agent_start(event);
  assert.match(event.systemPromptOptions.sections.herdrmon_worktrees, /worktree add/);
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: false }));
  await handlers.before_agent_start(event);
  assert.equal("herdrmon_worktrees" in event.systemPromptOptions.sections, false);

  assert.deepEqual(doctorSubagentHooks({ home, agents: ["opencode", "pi"] }).map((r) => [r.agent, r.shimExists, r.missingEvents.length]),
    [["opencode", true, 0], ["pi", true, 0]]);
  // Uninstall removes only Herdrmon's files, and the record once nothing is left.
  fs.writeFileSync(path.join(home, ".pi", "agent", "extensions", "mine.ts"), "export default () => {}\n");
  uninstallSubagentHooks({ home, appHome, agents: ["opencode", "pi"] });
  assert.equal(fs.existsSync(opencodeFile) || fs.existsSync(piFile), false);
  assert.ok(fs.existsSync(path.join(home, ".pi", "agent", "extensions", "mine.ts")));
  assert.equal(fs.existsSync(markerPath(appHome)), false);
});

test("install wires only the agents this computer has, and records them for Herdrmon's settings", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-detect-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "home"), appHome = path.join(tmp, "app"), bin = path.join(tmp, "bin");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "opencode"), "#!/bin/sh\n");
  const savedPath = process.env.PATH;
  process.env.PATH = bin; // only this fake opencode is on PATH
  try {
    assert.deepEqual(detectAgents(home), ["claude", "opencode"]);
    const res = installSubagentHooks({ home, appHome });
    assert.deepEqual(res.map((r) => r.agent), ["claude", "opencode"]);
  } finally {
    process.env.PATH = savedPath;
  }
  const marker = JSON.parse(fs.readFileSync(markerPath(appHome), "utf8"));
  assert.deepEqual(Object.keys(marker.agents), ["claude", "opencode"]);
  assert.equal(fs.existsSync(path.join(home, ".cursor")), false);
  uninstallSubagentHooks({ home, appHome, agents: ["claude"] });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(markerPath(appHome), "utf8")).agents), ["opencode"]);
});

test("Gemini CLI: hooks in ~/.gemini/settings.json (millisecond timeouts) beside the user's settings, and its turn events", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-gemini-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "home"), appHome = path.join(tmp, "app");
  const cfgPath = path.join(home, ".gemini", "settings.json");
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } } }));

  installSubagentHooks({ home, appHome, agents: ["gemini"], hookScript: HOOK_SCRIPT });
  installSubagentHooks({ home, appHome, agents: ["gemini"], hookScript: HOOK_SCRIPT }); // idempotent
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  assert.equal(cfg.security.auth.selectedType, "gemini-api-key");
  assert.deepEqual(Object.keys(cfg.hooks), ["SessionStart", "BeforeAgent", "AfterAgent", "SessionEnd"]);
  for (const groups of Object.values(cfg.hooks)) {
    assert.equal(groups.length, 1);
    assert.equal(groups[0].hooks[0].timeout, 5000);
    assert.match(groups[0].hooks[0].command, /\.gemini\/hooks\/herdrmon-subagents/);
  }
  const shim = fs.readFileSync(path.join(home, ".gemini", "hooks", "herdrmon-subagents"), "utf8");
  assert.match(shim, /--agent 'gemini'/);
  assert.deepEqual(doctorSubagentHooks({ home, agents: ["gemini"] })[0].missingEvents, []);

  // AfterAgent ends the turn like Stop: a working record of this terminal becomes done.
  const termDir = path.join(appHome, "herdrmon-subagents", "t1hr");
  fs.mkdirSync(termDir, { recursive: true });
  fs.writeFileSync(path.join(termDir, "c1.json"), JSON.stringify({ id: "c1", status: "working", startedAt: Date.now(), updatedAt: Date.now() }));
  runHook({ hook_event_name: "AfterAgent", session_id: "g1" }, { appHome, args: ["--agent", "gemini"] });
  assert.equal(JSON.parse(fs.readFileSync(path.join(termDir, "c1.json"), "utf8")).status, "done");

  uninstallSubagentHooks({ home, appHome, agents: ["gemini"] });
  const after = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  assert.equal(after.security.auth.selectedType, "gemini-api-key");
  assert.deepEqual(after.hooks ?? {}, {});
  assert.equal(fs.existsSync(path.join(home, ".gemini", "hooks", "herdrmon-subagents")), false);
});

test("Antigravity CLI: a named hook beside Herdr's in ~/.gemini/config/hooks.json, and its camelCase events", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-agy-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "home"), appHome = path.join(tmp, "app");
  const cfgPath = path.join(home, ".gemini", "config", "hooks.json");
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  const herdr = { PreInvocation: [{ type: "command", command: "bash herdr-agent-state.sh session", timeout: 10 }] };
  fs.writeFileSync(cfgPath, JSON.stringify({ herdr }));

  installSubagentHooks({ home, appHome, agents: ["antigravity"], hookScript: HOOK_SCRIPT });
  installSubagentHooks({ home, appHome, agents: ["antigravity"], hookScript: HOOK_SCRIPT });
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  assert.deepEqual(cfg.herdr, herdr);
  assert.deepEqual(Object.keys(cfg.herdrmon), ["SessionStart", "PostToolUse", "Stop"]); // no PreToolUse: {} would deny
  assert.equal(cfg.herdrmon.SessionStart[0].command, "~/.gemini/config/hooks/herdrmon-subagents"); // flat
  assert.equal(cfg.herdrmon.PostToolUse[0].matcher, "invoke_subagent"); // grouped
  assert.match(fs.readFileSync(path.join(home, ".gemini", "config", "hooks", "herdrmon-subagents"), "utf8"), /--agent 'antigravity'/);
  assert.deepEqual(doctorSubagentHooks({ home, agents: ["antigravity"] })[0].missingEvents, []);

  const run = (event) => runHook(event, { appHome, args: ["--agent", "antigravity"] });
  const common = { conversationId: "conv-1", transcriptPath: "/w/.gemini/antigravity-cli/transcript.jsonl", modelName: "auto", cwd: "/w" };
  const termDir = path.join(appHome, "herdrmon-subagents", "t1hr");
  const call = { id: "toolu_9", name: "invoke_subagent", args: { TypeName: "DeepInvestigator", Workspace: "inherit", Prompt: "Map the repo" } };
  run({ ...common, hookEventName: "PostToolUse", toolCall: call, stepIdx: 4 });
  const rec = JSON.parse(fs.readFileSync(path.join(termDir, "toolu_9.json"), "utf8"));
  assert.deepEqual([rec.agent, rec.type, rec.task, rec.status], ["antigravity", "DeepInvestigator", "Map the repo", "done"]);

  // A Stop while background work continues leaves working records alone.
  fs.writeFileSync(path.join(termDir, "bg.json"), JSON.stringify({ id: "bg", status: "working", startedAt: Date.now(), updatedAt: Date.now() }));
  run({ ...common, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", fullyIdle: false });
  assert.equal(JSON.parse(fs.readFileSync(path.join(termDir, "bg.json"), "utf8")).status, "working");
  run({ ...common, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", fullyIdle: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(termDir, "bg.json"), "utf8")).status, "done");

  // The worktree rule goes in as an injected system message.
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  const out = JSON.parse(run({ ...common, hookEventName: "SessionStart" }).stdout);
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /worktree add/);

  uninstallSubagentHooks({ home, appHome, agents: ["antigravity"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, "utf8")), { herdr });
});

test("`policy` prints the worktree policy for any other agent, and nothing when off or outside Herdr", (t) => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-policy-cli-"));
  t.after(() => fs.rmSync(appHome, { recursive: true, force: true }));
  const run = (terminalId = "t1hr") => spawnSync(process.execPath, [HOOK_SCRIPT, "policy"], {
    encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: appHome, HC_TERMINAL_ID: terminalId ?? "" },
  });
  assert.equal(run().stdout, "");
  fs.mkdirSync(path.join(appHome, "herdrmon"));
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  const on = run();
  assert.equal(on.status, 0);
  assert.match(on.stdout, /^Herdrmon worktree policy/);
  assert.equal(run("").stdout, "");
});

test("OpenCode 2: the CLI plugin records child sessions and keeps the policy block of the global AGENTS.md in step", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-opencode2-"));
  const saved = { HC_TERMINAL_ID: process.env.HC_TERMINAL_ID, HERDR_APP_HOME: process.env.HERDR_APP_HOME };
  let dispose;
  t.after(() => {
    dispose?.();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const home = path.join(tmp, "home"), appHome = path.join(tmp, "app");
  const oc = path.join(home, ".config", "opencode");
  fs.mkdirSync(oc, { recursive: true });
  fs.writeFileSync(path.join(oc, "cli.json"), JSON.stringify({ theme: { name: "system" }, plugins: ["./herdr-opencode"] }));
  fs.writeFileSync(path.join(oc, "AGENTS.md"), "# My rules\n\nBe brief.\n");
  const [res] = installSubagentHooks({ home, appHome, agents: ["opencode"] });
  assert.equal(res.cliRegistered, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(oc, "cli.json"), "utf8")).plugins, ["./herdr-opencode", "./herdrmon-opencode"]);
  // The server plugin has the default export OpenCode 2 requires.
  const server = await import(`${pathToFileURL(path.join(oc, "plugins", "herdrmon.js")).href}?${Date.now()}`);
  assert.equal(server.default.id, "herdrmon.opencode");
  assert.equal(typeof server.default.setup, "function");
  assert.equal(typeof server.default.server, "function");

  process.env.HC_TERMINAL_ID = "t1hr";
  process.env.HERDR_APP_HOME = appHome;
  fs.mkdirSync(path.join(appHome, "herdrmon"), { recursive: true });
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  const cli = await import(`${pathToFileURL(path.join(oc, "herdrmon-opencode", "tui.js")).href}?${Date.now()}`);
  let listener;
  const api = { data: { listen: (fn) => { listener = fn; return () => {}; }, session: { get: (id) => (id === "child1" ? { title: "Explore the repo" } : undefined) } } };
  dispose = cli.default.setup(api);
  const settle = () => new Promise((r) => setTimeout(r, 50));
  await settle();
  const agentsMd = () => fs.readFileSync(path.join(oc, "AGENTS.md"), "utf8");
  assert.match(agentsMd(), /^# My rules\n\nBe brief\.\n\n<!-- herdrmon:agent-policy:start/);
  assert.match(agentsMd(), /Herdrmon worktree policy/);

  listener({ details: { type: "session.created", data: { sessionID: "child1", parentID: "root1" } } });
  listener({ details: { type: "session.created", data: { sessionID: "root2" } } }); // a new root session is no subagent
  await settle();
  const recDir = path.join(appHome, "herdrmon-subagents", "t1hr");
  let rec = JSON.parse(fs.readFileSync(path.join(recDir, "child1.json"), "utf8"));
  assert.deepEqual([rec.agent, rec.status, rec.task, rec.conversationId], ["opencode", "working", "Explore the repo", "root1"]);
  assert.deepEqual(fs.readdirSync(recDir), ["child1.json"]);
  listener({ details: { type: "session.execution.failed", data: { sessionID: "child1" } } });
  await settle();
  rec = JSON.parse(fs.readFileSync(path.join(recDir, "child1.json"), "utf8"));
  assert.equal(rec.status, "error");

  // Off in Herdrmon: its switch runs `sync`, which rewrites every recorded instructions file.
  // The block goes, the person's own rules stay. No OpenCode needs to be running.
  assert.deepEqual(JSON.parse(fs.readFileSync(markerPath(appHome), "utf8")).agents.opencode.instructions, [path.join(oc, "AGENTS.md")]);
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: false }));
  const sync = () => spawnSync(process.execPath, [HOOK_SCRIPT, "sync"], { encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: appHome, HC_TERMINAL_ID: "" } });
  assert.equal(sync().status, 0);
  assert.equal(agentsMd(), "# My rules\n\nBe brief.\n");
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: true }));
  sync();
  assert.match(agentsMd(), /Herdrmon worktree policy/);
  fs.writeFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), JSON.stringify({ version: 1, worktrees: false }));
  sync();
  const { syncPolicyBlock } = await import(pathToFileURL(HOOK_SCRIPT).href);

  assert.deepEqual(doctorSubagentHooks({ home, agents: ["opencode"] })[0].missingEvents, []);
  syncPolicyBlock(path.join(oc, "AGENTS.md"), "rule");
  uninstallSubagentHooks({ home, appHome, agents: ["opencode"] });
  assert.equal(agentsMd(), "# My rules\n\nBe brief.\n");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(oc, "cli.json"), "utf8")).plugins, ["./herdr-opencode"]);
  assert.equal(fs.existsSync(path.join(oc, "herdrmon-opencode")), false);
});

test("the Herdrmon switch writes agent-policy.json and rewrites the recorded instruction files", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-switch-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const appHome = path.join(tmp, "app"), hooks = path.join(appHome, "herdrmon", "hooks");
  const agentsMd = path.join(tmp, "AGENTS.md");
  fs.mkdirSync(hooks, { recursive: true });
  fs.copyFileSync(HOOK_SCRIPT, path.join(hooks, "herdrmon-hook.mjs"));
  fs.writeFileSync(path.join(hooks, "installed.json"), JSON.stringify({ version: 1, agents: { opencode: { instructions: [agentsMd] }, claude: {} } }));
  fs.writeFileSync(agentsMd, "# Mine\n");

  // A stand-in for Herdr's mod API, enough for agent-policy.js.
  const { execFile } = await import("node:child_process");
  const state = new Map();
  globalThis.__herdrStub = {
    appHome: () => appHome,
    checking: () => false,
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    readTextFile: async (f) => fs.readFileSync(f, "utf8"),
    notify: () => "n1",
    exec: (cmd, args) => new Promise((ok, ko) => execFile(cmd === "node" ? process.execPath : cmd, args,
      { env: { ...process.env, HERDR_APP_HOME: appHome } }, (e, out) => (e ? ko(e) : ok(out)))),
  };
  const stub = path.join(tmp, "herdr-stub.mjs");
  fs.writeFileSync(stub, ["appHome", "checking", "shared", "setShared", "readTextFile", "exec", "notify"]
    .map((n) => `export const ${n} = (...a) => globalThis.__herdrStub.${n}(...a);`).join("\n"));
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "mods", "herdrmon", "agent-policy.js"), "utf8")
    .replace(/from "herdr"/, `from ${JSON.stringify(pathToFileURL(stub).href)}`);
  const mod = path.join(tmp, "agent-policy.mjs");
  fs.writeFileSync(mod, src);
  const policy = await import(pathToFileURL(mod).href);

  const settle = async (check) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 30));
  };
  const policyFile = () => JSON.parse(fs.readFileSync(path.join(appHome, "herdrmon", "agent-policy.json"), "utf8"));
  assert.deepEqual(await policy.loadHookAgents(), ["opencode", "claude"]);

  policy.setWorktrees(true);
  assert.equal(policy.worktreesEnabled(), true);
  await settle(() => fs.readFileSync(agentsMd, "utf8").includes("worktree"));
  assert.equal(policyFile().worktrees, true);
  assert.match(fs.readFileSync(agentsMd, "utf8"), /^# Mine\n[\s\S]*worktree add/);

  policy.setWorktrees(false);
  await settle(() => !fs.readFileSync(agentsMd, "utf8").includes("worktree"));
  assert.equal(policyFile().worktrees, false);
  assert.equal(fs.readFileSync(agentsMd, "utf8").trim(), "# Mine");

  // Codex waits for its user's approval until its hook runs after the last change.
  const approval = { hint: "In Codex, type /hooks and approve Herdrmon's hooks (once).", changedAt: "2026-12-07T10:00:00.000Z" };
  const installed = { agents: { codex: { approval }, claude: {} } };
  assert.deepEqual(policy.pendingApprovals(installed, {}).map((p) => p.agent), ["codex"]);
  assert.deepEqual(policy.pendingApprovals(installed, { codex: "2026-12-07T09:00:00.000Z" }).map((p) => p.agent), ["codex"]);
  assert.deepEqual(policy.pendingApprovals(installed, { codex: "2026-12-07T11:00:00.000Z" }), []);
  // The hook itself records that it ran.
  runHook({ hook_event_name: "Stop", session_id: "s" }, { appHome, args: ["--agent", "codex"] });
  const seen = JSON.parse(fs.readFileSync(path.join(hooks, "seen.json"), "utf8"));
  assert.ok(Date.parse(seen.codex) > Date.parse(approval.changedAt));
  delete globalThis.__herdrStub;
});

test("the core imports cleanly when the host's argv[1] is a virtual path (OpenCode's Bun binary)", async () => {
  const saved = process.argv[1];
  process.argv[1] = "/$bunfs/root/opencode";
  try {
    const core = await import(`${pathToFileURL(HOOK_SCRIPT).href}?bunfs=${Date.now()}`);
    assert.equal(typeof core.syncPolicyBlock, "function");
  } finally {
    process.argv[1] = saved;
  }
});
