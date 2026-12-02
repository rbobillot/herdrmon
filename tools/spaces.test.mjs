import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import * as S from "../mods/herdrmon/spaces.js";
import { isShiny, SHINY_ODDS } from "../mods/herdrmon/shiny.js";
import { MOVES_BY_TYPE, pickAttack } from "../mods/herdrmon/attacks.js";
import { extractLastAgentMessage, extractShellCommandResult, formatSpeechSnippet } from "../mods/herdrmon/speech.js";
import { TYPES } from "../mods/herdrmon/editions/pokedex.js";
import { matchTrackFiles, parseAfinfoDuration, parseTimestamp, parseTracksFile, probeHeaderDuration } from "../tools/lib/music.mjs";
import { lintWiki } from "../tools/wiki-lint.mjs";
import { transformWikiPage } from "../tools/wiki-sync.mjs";
import { GIT_CACHE_LIMIT, gitFetchArgs, networkEnabled, retainedCacheKeys } from "../mods/herdrmon/network-policy.js";

const appearanceModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "appearance.js");
const settingsModelModule = path.join(import.meta.dirname, "..", "mods", "herdrmon", "settings-model.js");

test("game colorways keep legacy sprite keys while exposing version names and distinct chrome", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.COLORWAY_KEYS, ["green", "red", "blue"]);
  assert.deepEqual(A.COLORWAY_KEYS.map((key) => A.colorway(key).label), ["Emerald", "Ruby", "Sapphire"]);
  assert.equal(A.colorway("unknown").key, "green");
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).chrome)).size, 3);
  assert.equal(new Set(A.COLORWAY_KEYS.map((key) => A.colorway(key).bright)).size, 3);
  assert.equal(A.needsCompactColorPicker(14), false);
  assert.equal(A.needsCompactColorPicker(15), true);
  assert.equal(A.needsCompactColorPicker(20), true);
  const modDir = path.join(import.meta.dirname, "..", "mods", "herdrmon");
  const modSources = fs.readdirSync(modDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(modDir, name), "utf8"));
  const optionsSource = fs.readFileSync(path.join(modDir, "options.js"), "utf8");
  assert.equal(modSources.some((source) => /\bP\.emerald(?:Lo)?\b/.test(source)), false);
  assert.match(fs.readFileSync(path.join(modDir, "bar.js"), "utf8"), /\.bg\(P\.versionLo\)/);
  assert.match(optionsSource, /"Game color"/);
  assert.match(optionsSource, /needsCompactColorPicker\(uiSize\(\)\)/);
  assert.match(optionsSource, /"hm-opt-tc-current"/);
  assert.match(optionsSource, /X\.art\.walkers\[`\$\{key\}_\$\{trainerColor\}`\]/);
});

test("typography defaults use Silkscreen and scale pixel/UI text from stable design sizes", async () => {
  assert.equal(fs.existsSync(appearanceModule), true, "appearance.js must define testable visual preferences");
  const A = await import(pathToFileURL(appearanceModule));
  assert.deepEqual(A.FONT_DEFAULTS.region, { family: "Silkscreen", size: 15 });
  assert.deepEqual(A.FONT_DEFAULTS.pixel, { family: "Silkscreen", size: 13 });
  assert.deepEqual(A.FONT_DEFAULTS.ui, { family: "Silkscreen", size: 10 });
  assert.equal(A.scaleFontSize(16, A.FONT_DEFAULTS.pixel.size, A.FONT_DESIGN_SIZES.pixel), 13);
  assert.equal(A.scaleFontSize(12, A.FONT_DEFAULTS.ui.size, A.FONT_DESIGN_SIZES.ui), 10);
  const layout = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(layout.ui_font, "Silkscreen");
  assert.equal(layout.background, "#303030");
  assert.equal(layout.children.find((child) => child.id === "party")?.background, "#303030");
});

test("Herdrmon has a canonical layout identity and preserves the Emerald compatibility source", () => {
  const root = path.join(import.meta.dirname, "..");
  const canonical = JSON.parse(fs.readFileSync(path.join(root, "layouts", "herdrmon.json"), "utf8"));
  const legacy = JSON.parse(fs.readFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "utf8"));
  assert.equal(canonical.preview, "layouts/herdrmon.svg");
  assert.deepEqual({ ...canonical, preview: undefined }, { ...legacy, preview: undefined });
  assert.equal(fs.existsSync(path.join(root, "layouts", "herdrmon.svg")), true);
  const keyScopes = JSON.parse(fs.readFileSync(path.join(root, "KEYS.json"), "utf8"));
  assert.deepEqual(keyScopes["layout:herdrmon"], keyScopes["layout:Herdrmon-Emerald"]);
});

test("Herdrmon settings and keys expose concise, meaningful groups", async () => {
  const root = path.join(import.meta.dirname, "..");
  assert.equal(fs.existsSync(settingsModelModule), true, "settings-model.js must define testable settings navigation");
  const model = await import(pathToFileURL(settingsModelModule));
  assert.deepEqual(model.OPTION_SECTIONS.map(({ id }) => id), ["look", "work", "sound", "tools"]);
  assert.deepEqual(model.OPTION_SECTIONS.map(({ label }) => label), ["LOOK", "WORK", "SOUND", "TOOLS"]);
  assert.equal(new Set(model.OPTION_SECTIONS.map(({ species }) => species)).size, model.OPTION_SECTIONS.length);
  assert.deepEqual(model.KEY_GROUPS.map(({ id }) => id), ["navigation", "world", "music", "settings"]);
  assert.equal(model.KEY_GROUPS.every(({ entries }) => entries.length >= 5), true);
  assert.deepEqual(model.EMULATOR_KEY_GROUPS.map(({ id }) => id), ["movement", "actions", "system"]);

  const optionsSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "options.js"), "utf8");
  const keysSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "keys.js"), "utf8");
  const barSource = fs.readFileSync(path.join(root, "mods", "herdrmon", "bar.js"), "utf8");
  const partySource = fs.readFileSync(path.join(root, "mods", "herdrmon", "party.js"), "utf8");
  assert.match(optionsSource, /"HERDRMON SETTINGS"/);
  assert.match(optionsSource, /OPTION_SECTIONS/);
  assert.match(keysSource, /KEY_GROUPS/);
  assert.match(keysSource, /EMULATOR_KEY_GROUPS/);
  assert.match(barSource, /role: "keys"[\s\S]*kind: "dialog"[\s\S]*width: 900[\s\S]*height: 640/);
  assert.match(optionsSource, /text_color\(active \? P\.line : P\.paper\)/);
  assert.match(partySource, /actionBtn\("hm-sp-fly"/);
  assert.match(partySource, /actionBtn\("hm-sp-new"/);
  assert.match(partySource, /actionBtn[\s\S]*text_color\(P\.line\)/);
});

test("parseRevParse detects main checkout vs linked worktree", () => {
  const main = S.parseRevParse("/Users/a/repo\n/Users/a/repo/.git\nmain\n");
  assert.deepEqual(main, { top: "/Users/a/repo", common: "/Users/a/repo/.git", name: "repo", linked: false, branch: "main" });

  const wt = S.parseRevParse("/Users/a/.herdr/worktrees/feat-x\n/Users/a/repo/.git\nfeat/x\n");
  assert.deepEqual(wt, { top: "/Users/a/.herdr/worktrees/feat-x", common: "/Users/a/repo/.git", name: "repo", linked: true, branch: "feat/x" });
});

test("parseStatus extracts branch, ahead/behind and dirty count", () => {
  const out = "# branch.head feat/fly\n# branch.ab +2 -3\n1 .M N... 100644 100644 100644 a b src/a.js\n? untracked.txt\n";
  assert.deepEqual(S.parseStatus(out), { branch: "feat/fly", ahead: 2, behind: 3, dirty: 2 });
});

test("nestSpaces groups linked worktrees under main checkout and uses ghost when 2+ without main", () => {
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const rows = [
    { i: 0, w: { id: "s1", name: "repo", active: false, status: "idle", tabs: [] }, g: { repo, name: "repo", linked: false } },
    { i: 1, w: { id: "s2", name: "other", active: false, status: null, tabs: [] }, g: null },
    { i: 2, w: { id: "s3", name: "feat-x", active: true, status: "working", tabs: [] }, g: { repo, name: "repo", linked: true } },
  ];
  const nested = S.nestSpaces(rows);
  assert.deepEqual(nested.map((r) => [r.w.id, r.tree]), [["s1", null], ["s3", "└─"], ["s2", null]]);

  const collapsed = S.collapseRows(nested, new Set([S.memberKey(nested[0])]));
  assert.equal(collapsed.length, 2);
  assert.equal(collapsed[0].shut, true);
  assert.equal(collapsed[0].hidden, 1);
  assert.equal(collapsed[0].hiddenStatus, "working");
  assert.equal(collapsed[0].holdsActive, true);

  const orphanTwo = S.nestSpaces([rows[2], { ...rows[2], i: 3, w: { ...rows[2].w, id: "s4", name: "feat-y", active: false } }]);
  assert.equal(orphanTwo[0].ghost, true);
  assert.equal(orphanTwo[1].tree, "├─");
  assert.equal(orphanTwo[2].tree, "└─");
});

test("placeText omits trunk branches and duplicate names", () => {
  assert.equal(S.placeText({ name: "herdrmon", repo: "herdrmon", branch: "main", tree: null }).tail, "");
  assert.equal(S.placeText({ name: "feat-fly", repo: "herdrmon", branch: "feat/fly", tree: "└─" }).tail, "feat/fly");
  assert.equal(S.placeText({ name: "work", repo: "herdrmon", branch: "feat/fly", tree: null }).tail, "herdrmon · feat/fly");
});

test("parsePr and gymBadge map PR states to Gym badges", () => {
  const passing = S.parsePr({ number: 12, title: "Fly picker", state: "OPEN", isDraft: false, url: "https://github.com/o/r/pull/12", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }], reviewDecision: "APPROVED" });
  assert.equal(S.gymBadge(passing).text, "✓#12");
  assert.equal(S.gymBadge(passing).tone, "pass");
  const merged = S.parsePr({ number: 9, state: "MERGED", url: "https://github.com/o/r/pull/9" });
  assert.equal(S.gymBadge(merged).text, "★#9");
  assert.equal(S.gymBadge(merged).tone, "merged");
  const closed = S.parsePr({ number: 7, state: "CLOSED", url: "https://github.com/o/r/pull/7" });
  assert.equal(S.gymBadge(closed).text, "#7");
  assert.equal(S.gymBadge(closed).tone, "closed");
  const draft = S.parsePr({ number: 16, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/16", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
  assert.equal(S.gymBadge(draft).text, "#16");
  assert.equal(S.gymBadge(draft).tone, "draft");
  const draftFail = S.parsePr({ number: 17, state: "OPEN", isDraft: true, url: "https://github.com/o/r/pull/17", statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] });
  assert.equal(S.gymBadge(draftFail).text, "✕#17");
  assert.equal(S.gymBadge(draftFail).tone, "draft");
});

test("assignTowns keeps existing towns stable, inherits repo town for worktrees, and frees closed towns", () => {
  const townList = [{ key: "littleroot", name: "LITTLEROOT" }, { key: "oldale", name: "OLDALE" }, { key: "petalburg", name: "PETALBURG" }];
  const repo = JSON.stringify([null, "/Users/a/repo/.git"]);
  const sp = [
    { id: "a", name: "a" },
    { id: "b", name: "b" },
    { id: "wt", name: "wt" },
  ];
  const gitOf = (s) => (s.id === "a" ? { repo, linked: false } : s.id === "wt" ? { repo, linked: true } : null);
  const first = S.assignTowns(townList, sp, {}, gitOf);
  assert.equal(first.towns.a.key, "littleroot");
  assert.equal(first.towns.b.key, "oldale");
  assert.equal(first.towns.wt.key, "littleroot");
  assert.equal(first.towns.wt.linked, true);

  // Close 'b', keep 'a' and 'wt', add 'c' -> 'c' reuses freed 'oldale', 'a' stays 'littleroot'.
  const next = S.assignTowns(townList, [sp[0], sp[2], { id: "c", name: "c" }], first.known, gitOf, { prune: true });
  assert.equal(next.towns.a.key, "littleroot");
  assert.equal(next.towns.c.key, "oldale");
});

test("filterBlocks keeps parent if child worktree matches", () => {
  const blocks = [
    [{ w: { id: "s1", name: "repo" }, g: { name: "repo", branch: "main" } }, { w: { id: "s2", name: "fix-auth" }, g: { name: "repo", branch: "fix/auth" }, route: "Route 104" }],
  ];
  const hit = S.filterBlocks(blocks, "auth", () => ({ name: "PETALBURG" }), () => null);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].length, 2);
  assert.equal(hit[0][1].w.id, "s2");
});

test("sortBlocks keeps pinned first and sorts by manual, recent, name, and status", () => {
  const blocks = [
    [{ i: 0, w: { id: "a", name: "zebra", status: "idle", tabs: [{ changed_at: 100 }] } }],
    [
      { i: 1, w: { id: "b", name: "alpha", status: "working", tabs: [{ changed_at: 300 }] } },
      { i: 2, tree: "├─", w: { id: "b2", name: "wt-zeta", status: "idle", tabs: [{ changed_at: 50 }] } },
      { i: 3, tree: "└─", w: { id: "b1", name: "wt-alpha", status: "blocked", tabs: [{ changed_at: 400 }] } },
    ],
    [{ i: 4, w: { id: "c", name: "mid", status: "blocked", tabs: [{ changed_at: 200 }] } }],
  ];

  // Manual with pinned 'a' -> 'a' moves first, others stay in index order
  const manual = S.sortBlocks(blocks, { sort: "manual", pinned: ["a"] });
  assert.deepEqual(manual.map((b) => b[0].w.id), ["a", "b", "c"]);

  // Name -> pinned 'a' first, then 'b' ("alpha") before 'c' ("mid"), and kids sorted alphabetically with updated tree glyphs
  const byName = S.sortBlocks(blocks, { sort: "name", pinned: ["a"] });
  assert.deepEqual(byName.map((b) => b[0].w.id), ["a", "b", "c"]);
  assert.deepEqual(byName[1].slice(1).map((k) => [k.w.id, k.tree]), [["b1", "├─"], ["b2", "└─"]]);

  // Recent -> activeId wins, then recent/changed_at descending
  const byRecent = S.sortBlocks(blocks, { sort: "recent", recent: { c: 1000 }, activeId: "a" });
  assert.deepEqual(byRecent.map((b) => b[0].w.id), ["a", "c", "b"]);

  // Status -> blocked blocks ('b' has blocked kid 'b1', 'c' is blocked) ahead of idle 'a'
  const byStatus = S.sortBlocks(blocks, { sort: "status", recent: { c: 500 } });
  assert.deepEqual(byStatus.map((b) => b[0].w.id), ["c", "b", "a"]);
});

test("sortBlocks keeps Pokemons sanctuary space above pinned and unpinned spaces", () => {
  const blocks = [
    [{ i: 0, w: { id: "s1", name: "alpha", named: true, machine: null, status: "blocked", tabs: [] } }],
    [{ i: 1, w: { id: "s2", name: "zeta", named: true, machine: null, status: "idle", tabs: [] } }],
    [{ i: 2, w: { id: "pk", name: "Pokemons", named: true, machine: null, status: "idle", tabs: [] } }],
  ];
  assert.equal(S.isSanctuarySpace(blocks[2][0]), true);
  assert.equal(S.sanctuarySpace(blocks.map((b) => b[0].w))?.id, "pk");
  for (const sort of ["manual", "recent", "name", "status"]) {
    const out = S.sortBlocks(blocks, { sort, pinned: ["s2"] });
    assert.deepEqual(out.map((b) => b[0].w.id), ["pk", "s2", "s1"]);
  }
});

test("isShiny is deterministic, respects odds bounds, and hits roughly 1/N", () => {
  assert.equal(SHINY_ODDS, 128);
  assert.equal(isShiny("agent-1", 0), false);
  assert.equal(isShiny("agent-1", -5), false);
  assert.equal(isShiny("agent-1", 1), true);
  assert.equal(isShiny("agent-xyz", 128), isShiny("agent-xyz", 128));

  let hits = 0;
  for (let i = 0; i < 6400; i++) if (isShiny(`sample-${i}`, 128)) hits++;
  assert.ok(hits >= 25 && hits <= 85, `expected ~50 shinies out of 6400, got ${hits}`);
});

test("parseTimestamp and parseTracksFile handle YouTube chapter formats", () => {
  assert.equal(parseTimestamp("0:00"), 0);
  assert.equal(parseTimestamp("2:15"), 135);
  assert.equal(parseTimestamp("1:02:03"), 3723);
  assert.equal(parseTimestamp("0:75"), null);

  const parsed = parseTracksFile([
    "# comment",
    "0:00 Title Screen",
    "2. 2:15 - Littleroot Town",
    "[4:30] Route 101",
    "Petalburg City 1:05:10",
  ].join("\n"));
  assert.deepEqual(parsed, [
    [0, "Title Screen"],
    [135, "Littleroot Town"],
    [270, "Route 101"],
    [3910, "Petalburg City"],
  ]);
});

test("matchTrackFiles uses strict numbers first, then exact/unambiguous fuzzy names, and reports unmatched", () => {
  const tracklist = [
    [0, "Title Screen"],
    [50, "Littleroot Town"],
    [100, "Route 101"],
    [150, "Petalburg City"],
    [200, "Wild Battle"],
  ];
  const files = [
    "/music/001 Intro Override.mp3",
    "/music/Littleroot Town.flac",
    "/music/Route 101.m4a",
    "/music/Battle Wild.wav",
    "/music/bonus_mystery_track.mp3",
  ];
  const res = matchTrackFiles(files, tracklist);
  assert.deepEqual(res.matched.map((m) => [m.n, m.how, m.base]), [
    [1, "number", "001 Intro Override.mp3"],
    [2, "exact", "Littleroot Town.flac"],
    [3, "exact", "Route 101.m4a"],
    [5, "fuzzy", "Battle Wild.wav"],
  ]);
  assert.deepEqual(res.unmatchedTracks.map((t) => t.n), [4]);
  assert.deepEqual(res.unmatchedFiles, ["bonus_mystery_track.mp3"]);
  assert.equal(parseAfinfoDuration("estimated duration: 142.385442 sec"), 142.385442);
});

test("lintWiki passes on the repository wiki with zero broken links or orphans", () => {
  const res = lintWiki();
  assert.equal(res.ok, true, res.errors.join("; "));
  assert.ok(res.pages.length >= 8);
});

test("transformWikiPage rewrites wiki and repo-relative links without touching code spans", () => {
  const src = "See [Roles](architecture-and-roles.md), [Home](index.md#pages), [Agents](../../AGENTS.md), and `[x](keep.md)`.";
  const out = transformWikiPage(src);
  assert.equal(
    out,
    "See [Roles](architecture-and-roles), [Home](Home#pages), [Agents](https://github.com/rbobillot/herdrmon/blob/main/AGENTS.md), and `[x](keep.md)`.",
  );
});

test("probeHeaderDuration reads WAV, AIFF, and FLAC headers without external tools", () => {
  // Minimal 2-second 44100 Hz 16-bit mono PCM WAV header
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + 176400, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(176400, 40);
  assert.equal(probeHeaderDuration(wav, ".wav"), 2);

  // Minimal 3-second 44100 Hz AIFF header
  const aiff = Buffer.alloc(38);
  aiff.write("FORM", 0, "ascii");
  aiff.writeUInt32BE(30, 4);
  aiff.write("AIFF", 8, "ascii");
  aiff.write("COMM", 12, "ascii");
  aiff.writeUInt32BE(18, 16);
  aiff.writeUInt16BE(1, 20);
  aiff.writeUInt32BE(44100 * 3, 22);
  aiff.writeUInt16BE(16, 26);
  // 44100 as 80-bit IEEE 754 extended BE: exp=0x400E, mantissa=0xAC44000000000000
  aiff.writeUInt16BE(0x400e, 28);
  aiff.writeUInt32BE(0xac440000, 30);
  aiff.writeUInt32BE(0, 34);
  assert.equal(probeHeaderDuration(aiff, ".aiff"), 3);

  // Minimal 4-second 44100 Hz FLAC STREAMINFO block
  const flac = Buffer.alloc(42);
  flac.write("fLaC", 0, "ascii");
  flac[4] = 0x80; // last metadata block, type 0 (STREAMINFO)
  flac[5] = 0; flac[6] = 0; flac[7] = 34;
  // bytes 8+10..8+17: 20-bit sampleRate (44100 = 0x0AC44), 3-bit ch, 5-bit bps, 36-bit totalSamples (176400 = 0x2B110)
  flac[18] = 0x0a; flac[19] = 0xc4; flac[20] = 0x40;
  flac.writeUInt32BE(44100 * 4, 21);
  assert.equal(probeHeaderDuration(flac, ".flac"), 4);
});

test("MOVES_BY_TYPE covers every Pokédex type with 1-3 attack animations", () => {
  const allTypes = new Set(Object.values(TYPES).flat());
  assert.equal(allTypes.size, 17);
  for (const t of allTypes) {
    const moves = MOVES_BY_TYPE[t];
    assert.ok(Array.isArray(moves) && moves.length >= 1 && moves.length <= 3, `expected 1-3 moves for ${t}`);
    for (const m of moves) {
      assert.ok(m.name && Array.isArray(m.layers) && m.layers.length >= 1, `invalid move ${m?.name} in ${t}`);
    }
  }
  const fire = pickAttack("charmander", false, "t1");
  assert.equal(fire.type, "fire");
  const custom = pickAttack("my-sprite", true, "t2");
  assert.equal(custom.type, "normal");
});

test("play.sh ranges slices and plays multiple consecutive tracks without clobbering source path", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-play-test-"));
  try {
    const src = path.join(tmpDir, "soundtrack.mp3");
    fs.writeFileSync(src, Buffer.from("AAAAABBBBBBBCCCCC"));
    const log = path.join(tmpDir, "played.log");
    const binDir = path.join(tmpDir, "bin");
    fs.mkdirSync(binDir);
    const mockAfplay = path.join(binDir, "afplay");
    fs.writeFileSync(mockAfplay, `#!/bin/sh\necho "$2:$(cat "$3")" >> "${log}"\n`, { mode: 0o755 });

    execFileSync("sh", ["mods/herdrmon/play.sh", "ranges", src, "0.5", "0", "5", "5", "12", "12", "17"], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
    });

    const played = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.deepEqual(played, ["0.5:AAAAA", "0.5:BBBBBBB", "0.5:CCCCC"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("extractLastAgentMessage parses Claude Code, Cursor Agent, and blocked prompts cleanly", () => {
  const claude = [
    "❯ let's just open an issue",
    "",
    "  Ran 1 shell command",
    "",
    "⏺ I opened the issue: [Issue #1](https://github.com/rbobillot/herdrmon/issues/1)",
    "",
    "  It records the CPU measurement and the plan.",
    "",
    "✻ Baked for 15s · done 1:24 AM",
    "",
    "※ recap: Old summary that should not override the real answer.",
    "  ⎿  Read mods/herdrmon/bar.js (88 lines)",
    "⏺ Compacted while idle, before the prompt cache expired · turn off in settings.json",
    "────────────────────────────────────────────────────────",
    "❯ simulate it",
    "────────────────────────────────────────────────────────",
    "  ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n");
  const claudeOut = extractLastAgentMessage(claude, { status: "done" });
  assert.equal(claudeOut, "I opened the issue: Issue #1\nIt records the CPU measurement and the plan.");

  const claudeBlocked = [
    "⏺ Ready to apply the patch.",
    "",
    "Do you want to proceed with editing world.js?",
    "❯ 1. Yes",
    "  2. No",
  ].join("\n");
  assert.equal(extractLastAgentMessage(claudeBlocked, { status: "blocked" }), "Do you want to proceed with editing world.js?");

  const cursor = [
    "  $ hc ls --json",
    "    {\"terminals\": []}",
    "",
    "  Finished Update body and wait for tests",
    "",
    "  On the current head (fa3adf3a):",
    "  • Flyway applied all 22 migrations.",
    "  • Spans still arrive in stg Datadog.",
    "",
    "  My offer from the last message still stands: want me to post a note?",
    "",
    "  Explored available MCP tools cursor · AwaitShell",
    "  Waited for shell",
    " ⢁⠊ Running  85.3k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
    "  Gemini 4 Hydrogen · 25.1% · 2 files edited   Run Everything",
    "  ~/Perso/herdrmon · main",
  ].join("\n");
  const cursorOut = extractLastAgentMessage(cursor, { status: "working" });
  assert.equal(
    cursorOut,
    "On the current head (fa3adf3a):\n• Flyway applied all 22 migrations.\n• Spans still arrive in stg Datadog.\nMy offer from the last message still stands: want me to post a note?",
  );

  const truncated = formatSpeechSnippet("Alpha beta gamma delta epsilon zeta eta theta iota kappa", 30);
  assert.ok(truncated.length <= 30 && truncated.endsWith("…"));

  const workingToolOnly = [
    "  $ node --test tools/spaces.test.mjs",
    "    ✔ all passed",
    " ⠘⠤ Running  76.78k tokens",
    " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
    "  → Add a follow-up",
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
  ].join("\n");
  assert.equal(extractLastAgentMessage(workingToolOnly, { status: "working" }), "Running: node --test tools/spaces.test.mjs");
});

test("extractShellCommandResult tracks running output, exit codes, and prompt stripping", () => {
  const before = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯",
  ].join("\n");

  const running = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ sleep 2 && ls; echo \"[exit:$?]\"",
    "partial output",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, running, "sleep 2 && ls", { tagged: true, busy: true }),
    { finished: false, exitCode: null, output: "partial output" },
  );

  const ok = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, ok, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "hi" },
  );

  const fail = [
    "~/herdrmon ❯ ls",
    "AGENTS.md README.md",
    "~/herdrmon ❯ ls /nope; echo \"[exit:$?]\"",
    "ls: /nope: No such file or directory",
    "[exit:2]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, fail, "ls /nope", { tagged: true, busy: false }),
    { finished: true, exitCode: 2, output: "ls: /nope: No such file or directory" },
  );

  const repeatedBefore = [
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  const repeatedAfter = [
    repeatedBefore,
    "~/herdrmon ❯ echo hi; echo \"[exit:$?]\"",
    "hi2",
    "[exit:1]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(repeatedBefore, repeatedAfter, "echo hi", { tagged: true, busy: false }),
    { finished: true, exitCode: 1, output: "hi2" },
  );

  assert.deepEqual(
    extractShellCommandResult(before, [before, "~/herdrmon ❯ pwd", "/tmp", "~/herdrmon ❯"].join("\n"), "pwd", { tagged: false, busy: false }),
    { finished: true, exitCode: null, output: "/tmp" },
  );

  // Output containing the command string itself must not truncate earlier output lines.
  const echoSelfAfter = [
    before,
    "~/herdrmon ❯ test -d .; echo \"[exit:$?]\"",
    "before line",
    "test -d . mentioned in output",
    "[exit:0]",
    "~/herdrmon ❯",
  ].join("\n");
  assert.deepEqual(
    extractShellCommandResult(before, echoSelfAfter, "test -d .", { tagged: true, busy: false }),
    { finished: true, exitCode: 0, output: "before line\ntest -d . mentioned in output" },
  );
});

test("network policy is opt-in and fetch is direct, portable, and non-interactive", () => {
  assert.equal(networkEnabled(undefined), false);
  assert.equal(networkEnabled(false), false);
  assert.equal(networkEnabled(true), true);
  const args = gitFetchArgs();
  assert.equal(args.at(-2), "fetch");
  assert.equal(args.at(-1), "--quiet");
  assert.ok(args.includes("credential.interactive=never"));
  assert.ok(args.includes("core.askPass=herdrmon-no-interactive-askpass"));
  assert.ok(args.includes("core.sshCommand=ssh -o BatchMode=yes"));
  assert.equal(args.some((arg) => arg === "env" || arg.includes("direnv")), false);
  assert.equal(args.some((arg) => arg === "credential.helper="), false);
});

test("direct fetch policy keeps configured helpers and runs without a shell wrapper", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-fetch-test-"));
  try {
    const remote = path.join(root, "remote.git");
    const work = path.join(root, "work");
    execFileSync("git", ["init", "--bare", "--quiet", remote]);
    execFileSync("git", ["init", "--quiet", work]);
    execFileSync("git", ["-C", work, "remote", "add", "origin", remote]);
    execFileSync("git", gitFetchArgs(), { cwd: work });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("git cache retention preserves live keys and caps stale address churn", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `where-${i}`);
  const live = keys.slice(-12);
  const kept = retainedCacheKeys(keys, live);
  assert.equal(kept.size, GIT_CACHE_LIMIT);
  for (const key of live) assert.equal(kept.has(key), true);
  assert.equal(kept.has("where-0"), false);
  assert.equal(kept.has("where-999"), true);

  const allLive = keys.slice(-250);
  const keptLive = retainedCacheKeys(keys, allLive);
  assert.equal(keptLive.size, allLive.length);
  for (const key of allLive) assert.equal(keptLive.has(key), true);
});
