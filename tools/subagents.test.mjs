import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
  doctorSubagentHooks,
  installSubagentHooks,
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
    const [claude] = installSubagentHooks({ home, hookScript: script, cursor: false, codex: false });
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

    installSubagentHooks({ home: fakeHome });
    // Second run must be idempotent without duplicating entries
    installSubagentHooks({ home: fakeHome });

    const doc = doctorSubagentHooks({ home: fakeHome });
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
    assert.equal(codexCfg.hooks.PreToolUse[0].matcher, "spawn_agent|Agent|Task|shell|exec_command");
    assert.match(codexCfg.hooks.PostToolUse[0].matcher, /\bBash\b/);
    codexCfg.hooks.PostToolUse[0].matcher = "spawn_agent|Agent|Task";
    claudeCfg.hooks.PostToolUse[0].matcher = "Agent|Task";
    fs.writeFileSync(path.join(fakeHome, ".claude", "settings.json"), JSON.stringify(claudeCfg));
    fs.writeFileSync(codexCfgPath, JSON.stringify(codexCfg));
    for (const { missingEvents } of doctorSubagentHooks({ home: fakeHome, cursor: false })) {
      assert.deepEqual(missingEvents, ["PostToolUse"]);
    }
    installSubagentHooks({ home: fakeHome });
    for (const { missingEvents } of doctorSubagentHooks({ home: fakeHome })) assert.deepEqual(missingEvents, []);

    uninstallSubagentHooks({ home: fakeHome });
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeAfter.hooks.PreToolUse.length, 1);
    assert.equal(claudeAfter.hooks.PreToolUse[0].matcher, "Bash");
    assert.equal(claudeAfter.hooks.SubagentStart, undefined);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});
