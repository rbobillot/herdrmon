#!/usr/bin/env node
// Cross-platform installer/updater for Herdrmon (macOS, Linux, Windows).
//
//   node tools/install.mjs                        bake art if needed, sync mod/layouts/themes into Herdr home
//   node tools/install.mjs --rebuild              re-bake art first
//   node tools/install.mjs --decomp <path>        use an existing pokeemerald checkout
//   node tools/install.mjs --music <file-or-dir>  index a soundtrack file or folder of track files
//   node tools/install.mjs --tracks <file>        YouTube-chapter timestamps file for --music
//   node tools/install.mjs --edition <key>        edition key for --music (default: emerald)
//   node tools/install.mjs --emulator             build and install the optional GB/GBC/GBA emulator (requires Rust)
//   node tools/install.mjs --agent-hooks          also wire the agent hooks (subagents, Cursor status, worktree
//                                                 policy) into the agents found here; --agents a,b to choose.
//                                                 Once installed, every update refreshes them.
//   node tools/install.mjs --permissions          print access and subprocess disclosures without changing anything
//   node tools/install.mjs --progress-json        report progress as one JSON object per line (for agents)
//
// Progress is printed as numbered phases, one line per update ("[2/4] Baking art: towns 7/12").
//
// Art isn't in this repo: tools/build-art.mjs bakes it locally from pret/pokeemerald.
// User sprites live in <herdr-home>/herdrmon/sprites/, user music lives in
// <herdr-home>/herdrmon/music/, and emulator binary/saves live in <herdr-home>/herdrmon/bin|saves/,
// so updating Herdrmon preserves all of them.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  artBuildArgs,
  artManifestCurrent,
  copyMerge,
  copySelectedFiles,
  agentHooksStep,
  isWsl,
  layoutFilesForInstall,
  parseInstallArgs,
  permissionsReport,
  preflightPackageOperations,
  resolveInstallDest,
  soundtrackInDataDir,
  syncDir,
  windowsMusicIndex,
} from "./lib/install.mjs";
import { createProgress } from "./lib/progress.mjs";

const EMERALD_SOUNDTRACK = "https://www.youtube.com/watch?v=iLd1OoCQNLs";
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
let options;
try {
  options = parseInstallArgs(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
let {
  rebuild: REBUILD,
  decomp: DECOMP,
  music: MUSIC,
  tracks: TRACKS,
  edition: EDITION,
  emulator: EMULATOR,
  agentHooks: AGENT_HOOKS,
  agents: AGENTS,
  permissions: PERMISSIONS,
  progressJson: PROGRESS_JSON,
} = options;
const progress = createProgress({ json: PROGRESS_JSON });
process.on("exit", (code) => { if (code !== 0) progress.done(false, `Install failed (exit ${code}).`); });

// In WSL, Herdr for Windows keeps its home on the Windows side: find it through interop.
const WSL = isWsl();
const wslpath = (flag, path) => execFileSync("wslpath", [flag, path], { encoding: "utf8" }).trim();
const windowsAppData = () => {
  try {
    const raw = execFileSync("cmd.exe", ["/c", "echo %APPDATA%"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], cwd: existsSync("/mnt/c") ? "/mnt/c" : undefined,
    }).trim();
    return raw && !raw.includes("%") ? wslpath("-u", raw) : null;
  } catch { return null; }
};
const DEST = resolveInstallDest({ wsl: WSL, windowsAppData });
const DEST_ON_WINDOWS = WSL && /^\/mnt\/[a-z]\//i.test(DEST);
if (PERMISSIONS) {
  console.log(permissionsReport(DEST));
  process.exit(0);
}
if (!existsSync(DEST)) {
  console.error(`Herdr home not found: ${DEST} (start the Herdr app once first)`);
  process.exit(1);
}

const AGENT_NAMES = { cursor: "Cursor", claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi" };
const TOTAL = 4 + (EMULATOR ? 1 : 0) + (DEST_ON_WINDOWS ? 0 : 1);
progress.phase("check", 1, TOTAL, "Checking install targets");
const DEST_LAYOUTS = join(DEST, "layouts");
const LAYOUT_FILES = layoutFilesForInstall(DEST_LAYOUTS);
const packageOperations = [
  { mode: "syncDir", root: DEST, src: join(REPO, "mods", "herdrmon"), dst: join(DEST, "mods", "herdrmon") },
  { mode: "copyMerge", root: DEST, src: join(REPO, "layouts"), dst: DEST_LAYOUTS },
  { mode: "copyMerge", root: DEST, src: join(REPO, "themes"), dst: join(DEST, "themes") },
];
preflightPackageOperations(packageOperations);

const artSpec = (await import(`./editions/${EDITION}.mjs`)).default;
const manifestPath = join(REPO, "mods", "herdrmon", "art", EDITION, "manifest.js");
const manifestTxt = existsSync(manifestPath) ? readFileSync(manifestPath, "utf8") : "";
const needsBake = REBUILD || !artManifestCurrent(manifestTxt, artSpec, {
  requireRevision: !DECOMP,
  hasAsset: (file) => statSync(join(dirname(manifestPath), file), { throwIfNoEntry: false })?.isFile(),
});
if (needsBake) {
  progress.phase("art", 2, TOTAL, "Baking art");
  const args = artBuildArgs(join(REPO, "tools", "build-art.mjs"), EDITION, DECOMP);
  execFileSync(process.execPath, args, { stdio: "inherit", env: progress.childEnv() });
} else {
  progress.phase("art", 2, TOTAL, "Art is up to date");
}

const userMusicDir = join(DEST, "herdrmon", "music");
const destMusicIndex = join(userMusicDir, `${EDITION}.json`);
const repoMusicIndex = join(REPO, "mods", "herdrmon", "music", `${EDITION}.json`);

if (!MUSIC && !existsSync(destMusicIndex)) {
  if (existsSync(userMusicDir)) {
    MUSIC = soundtrackInDataDir(userMusicDir, readdirSync(userMusicDir, { withFileTypes: true }));
  }
  if (!MUSIC && existsSync(repoMusicIndex)) {
    mkdirSync(userMusicDir, { recursive: true });
    cpSync(repoMusicIndex, destMusicIndex);
  }
}

if (MUSIC) {
  progress.phase("music", 3, TOTAL, "Indexing soundtrack");
  mkdirSync(userMusicDir, { recursive: true });
  const args = [join(REPO, "tools", "music-index.mjs"), MUSIC, "--edition", EDITION, "--out", destMusicIndex];
  if (TRACKS) args.push("--tracks", TRACKS);
  execFileSync(process.execPath, args, { stdio: "inherit", env: progress.childEnv() });
  if (DEST_ON_WINDOWS) {
    const index = JSON.parse(readFileSync(destMusicIndex, "utf8"));
    writeFileSync(destMusicIndex, JSON.stringify(windowsMusicIndex(index, (path) => wslpath("-w", path))));
    progress.info("WSL: wrote the soundtrack index with Windows paths for Herdr's player.");
  }
} else if (!existsSync(destMusicIndex)) {
  progress.phase("music", 3, TOTAL, "No soundtrack found");
  const runCmd = process.platform === "win32" ? "node tools\\install.mjs" : "tools/install.sh";
  progress.info(`The player stays empty until you add your own ${EDITION} soundtrack (none is shipped).`);
  if (EDITION === "emerald") {
    progress.info(`Save one MP3 of ${EMERALD_SOUNDTRACK} in ${userMusicDir} and run this installer again:`);
    progress.info("its chapters match the built-in tracklist, so no timestamps are needed. Or run:");
  } else progress.info(`Drop your ${EDITION} audio into ${userMusicDir} and run this installer again, or run:`);
  progress.info(`  ${runCmd} --music <file.mp3>                          (single file, built-in tracklist)`);
  progress.info(`  ${runCmd} --music <audio> --tracks <timestamps.txt>   (any long audio + YouTube timestamps)`);
  progress.info(`  ${runCmd} --music <folder/>                           (folder of per-track files: mp3/m4a/wav/aiff/flac)`);
} else {
  progress.phase("music", 3, TOTAL, "Soundtrack already indexed");
}

progress.phase("copy", 4, TOTAL, "Copying mod, layouts and theme");

syncDir(join(REPO, "mods", "herdrmon"), join(DEST, "mods", "herdrmon"));
copySelectedFiles(join(REPO, "layouts"), DEST_LAYOUTS, LAYOUT_FILES);
copyMerge(join(REPO, "themes"), join(DEST, "themes"));

if (EMULATOR) {
  const emuManifest = join(REPO, "tools", "emulator", "Cargo.toml");
  const binName = process.platform === "win32" ? "herdrmon-emu.exe" : "herdrmon-emu";
  const builtBin = join(REPO, "tools", "emulator", "target", "release", binName);
  const destBinDir = join(DEST, "herdrmon", "bin");
  const destBin = join(destBinDir, binName);
  try {
    execFileSync("cargo", ["--version"], { stdio: "ignore" });
  } catch {
    console.error("cargo (Rust toolchain) is required for --emulator: https://rustup.rs");
    process.exit(1);
  }
  progress.phase("emulator", 5, TOTAL, "Building optional GB/GBC/GBA emulator (herdrmon-emu)");
  execFileSync("cargo", ["build", "--locked", "--release", "--manifest-path", emuManifest], { stdio: progress.json ? ["ignore", "ignore", "inherit"] : "inherit" });
  mkdirSync(destBinDir, { recursive: true });
  cpSync(builtBin, destBin, { force: true });
  if (process.platform !== "win32") chmodSync(destBin, 0o755);
  progress.info(`Emulator installed at ${destBin}`);
}

if (DEST_ON_WINDOWS) {
  if (AGENT_HOOKS || AGENTS) progress.info("Agent hooks skipped: Herdr runs on Windows and the agents in WSL. Run node tools/subagents-install.mjs install inside WSL.");
} else {
  progress.phase("hooks", TOTAL, TOTAL, "Connecting agents");
  const { wired, off } = await agentHooksStep(REPO, DEST, { choice: AGENT_HOOKS, agents: AGENTS });
  if (off) progress.info("Agents not connected. Turn it on in Herdrmon settings → WORK → Connect my agents.");
  else if (!wired.length) progress.info("No supported agent found yet (cursor, claude, codex, gemini, opencode, pi). Herdrmon settings → WORK → Connect my agents checks again.");
  else {
    const names = wired.map((r) => AGENT_NAMES[r.agent] ?? r.agent).join(", ");
    progress.info(`Connected your agents: ${names}. Herdrmon now shows what they and their helpers are doing.`);
    for (const r of wired) if (r.approval && r.changed) progress.info(r.approval);
    progress.info("Restart any agent that is already open. Turn this off in Herdrmon settings → WORK → Connect my agents.");
  }
}

progress.info(`Herdrmon installed in ${DEST}`);
progress.info(`Switch to it: herdr-app do layout.switch '{"name":"herdrmon"}'`);
if (LAYOUT_FILES.length > 2) {
  progress.info("Existing Herdrmon-Emerald compatibility files were updated. If you merged an older KEYS.json, merge its new layout:herdrmon section before switching.");
}
progress.info("Cycle layouts later with Herdr's configured shortcut (cmd-shift-l by default on macOS).");
progress.done(true);
