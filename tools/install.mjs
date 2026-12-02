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
//   node tools/install.mjs --permissions          print access and subprocess disclosures without changing anything
//
// Art isn't in this repo: tools/build-art.mjs bakes it locally from pret/pokeemerald.
// User sprites live in <herdr-home>/herdrmon/sprites/, user music lives in
// <herdr-home>/herdrmon/music/, and emulator binary/saves live in <herdr-home>/herdrmon/bin|saves/,
// so updating Herdrmon preserves all of them.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  artBuildArgs,
  copyMerge,
  copySelectedFiles,
  layoutFilesForInstall,
  parseInstallArgs,
  permissionsReport,
  preflightPackageOperations,
  resolveInstallDest,
  soundtrackInDataDir,
  syncDir,
} from "./lib/install.mjs";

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
  permissions: PERMISSIONS,
} = options;

const DEST = resolveInstallDest();
if (PERMISSIONS) {
  console.log(permissionsReport(DEST));
  process.exit(0);
}
if (!existsSync(DEST)) {
  console.error(`Herdr home not found: ${DEST} (start the Herdr app once first)`);
  process.exit(1);
}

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
const needsBake = REBUILD || !manifestTxt || !manifestTxt.includes("iconShiny") || !manifestTxt.includes("iconCols")
  || !manifestTxt.includes("walkVer") || !manifestTxt.includes("brendan_red")
  || !manifestTxt.includes("fly_bird") || (!DECOMP && !manifestTxt.includes(artSpec.decomp.revision));
if (needsBake) {
  const args = artBuildArgs(join(REPO, "tools", "build-art.mjs"), EDITION, DECOMP);
  execFileSync(process.execPath, args, { stdio: "inherit" });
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
  mkdirSync(userMusicDir, { recursive: true });
  const args = [join(REPO, "tools", "music-index.mjs"), MUSIC, "--edition", EDITION, "--out", destMusicIndex];
  if (TRACKS) args.push("--tracks", TRACKS);
  execFileSync(process.execPath, args, { stdio: "inherit" });
} else if (!existsSync(destMusicIndex)) {
  const runCmd = process.platform === "win32" ? "node tools\\install.mjs" : "tools/install.sh";
  console.log(`No soundtrack found: the player stays empty.`);
  console.log(`Drop your ${EDITION} audio into ${userMusicDir} (e.g. from https://www.youtube.com/watch?v=iLd1OoCQNLs) or run:`);
  console.log(`  ${runCmd} --music <file.mp3>                          (single file, built-in tracklist)`);
  console.log(`  ${runCmd} --music <audio> --tracks <timestamps.txt>   (any long audio + YouTube timestamps)`);
  console.log(`  ${runCmd} --music <folder/>                           (folder of per-track files: mp3/m4a/wav/aiff/flac)`);
}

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
  console.log("Building optional GB/GBC/GBA emulator (herdrmon-emu)...");
  execFileSync("cargo", ["build", "--locked", "--release", "--manifest-path", emuManifest], { stdio: "inherit" });
  mkdirSync(destBinDir, { recursive: true });
  cpSync(builtBin, destBin, { force: true });
  if (process.platform !== "win32") chmodSync(destBin, 0o755);
  console.log(`Emulator installed at ${destBin}`);
}

console.log(`Herdrmon installed in ${DEST}`);
console.log(`Switch to it: herdr-app do layout.switch '{"name":"herdrmon"}'`);
if (LAYOUT_FILES.length > 2) {
  console.log("Existing Herdrmon-Emerald compatibility files were updated. If you merged an older KEYS.json, merge its new layout:herdrmon section before switching.");
}
console.log("Cycle layouts later with Herdr's configured shortcut (cmd-shift-l by default on macOS).");
