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
//
// Art isn't in this repo: tools/build-art.mjs bakes it locally from pret/pokeemerald.
// User sprites live in <herdr-home>/herdrmon/sprites/, user music lives in
// <herdr-home>/herdrmon/music/, and emulator binary/saves live in <herdr-home>/herdrmon/bin|saves/,
// so updating Herdrmon preserves all of them.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIO_EXTS } from "./lib/music.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
let REBUILD = false, DECOMP = "", MUSIC = "", TRACKS = "", EDITION = "emerald", EMULATOR = false;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--rebuild") REBUILD = true;
  else if (a === "--decomp") DECOMP = argv[++i] ?? "";
  else if (a === "--music") MUSIC = argv[++i] ?? "";
  else if (a === "--tracks") TRACKS = argv[++i] ?? "";
  else if (a === "--edition") EDITION = argv[++i] ?? "emerald";
  else if (a === "--emulator") EMULATOR = true;
  else {
    console.error(`unknown option: ${a}`);
    process.exit(2);
  }
}

function resolveDest() {
  if (process.env.HERDR_APP_HOME) return resolve(process.env.HERDR_APP_HOME);
  const home = homedir();
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ? join(process.env.APPDATA, "herdr-app") : null;
    const dotCfg = join(home, ".config", "herdr-app");
    if (appData && existsSync(appData)) return appData;
    if (existsSync(dotCfg)) return dotCfg;
    return appData ?? dotCfg;
  }
  const xdg = process.env.XDG_CONFIG_HOME ? join(process.env.XDG_CONFIG_HOME, "herdr-app") : null;
  const dotCfg = join(home, ".config", "herdr-app");
  if (xdg && existsSync(xdg)) return xdg;
  return dotCfg;
}

const DEST = resolveDest();
if (!existsSync(DEST)) {
  console.error(`Herdr home not found: ${DEST} (start the Herdr app once first)`);
  process.exit(1);
}

const manifestPath = join(REPO, "mods", "herdrmon", "art", "emerald", "manifest.js");
const manifestTxt = existsSync(manifestPath) ? readFileSync(manifestPath, "utf8") : "";
const needsBake = REBUILD || !manifestTxt || !manifestTxt.includes("iconShiny") || !manifestTxt.includes("iconCols") || !manifestTxt.includes("walkVer") || !manifestTxt.includes("brendan_red") || !manifestTxt.includes("fly_bird");
if (needsBake) {
  const args = [join(REPO, "tools", "build-art.mjs")];
  if (DECOMP) args.push("--decomp", DECOMP);
  execFileSync(process.execPath, args, { stdio: "inherit" });
}

function findSoundtrack(dir, depth = 0, nameRe = /emerald.*soundtrack/i) {
  if (!existsSync(dir)) return null;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const d of entries) {
    if (d.name.startsWith(".")) continue;
    const p = join(dir, d.name);
    if (d.isFile() && AUDIO_EXTS.has(extname(d.name).toLowerCase()) && (!nameRe || nameRe.test(d.name))) return p;
    if (d.isDirectory() && depth < 1) {
      const hit = findSoundtrack(p, depth + 1, nameRe);
      if (hit) return hit;
    }
  }
  return null;
}

const userMusicDir = join(DEST, "herdrmon", "music");
const destMusicIndex = join(userMusicDir, `${EDITION}.json`);
const repoMusicIndex = join(REPO, "mods", "herdrmon", "music", `${EDITION}.json`);

if (!MUSIC && !existsSync(destMusicIndex)) {
  if (existsSync(userMusicDir)) {
    const audioHere = readdirSync(userMusicDir, { withFileTypes: true })
      .filter((d) => d.isFile() && !d.name.startsWith(".") && AUDIO_EXTS.has(extname(d.name).toLowerCase()));
    if (audioHere.length > 1) MUSIC = userMusicDir;
    else if (audioHere.length === 1) MUSIC = join(userMusicDir, audioHere[0].name);
  }
  if (!MUSIC && existsSync(repoMusicIndex)) {
    mkdirSync(userMusicDir, { recursive: true });
    cpSync(repoMusicIndex, destMusicIndex);
  }
  if (!MUSIC && !existsSync(destMusicIndex)) {
    const home = homedir();
    MUSIC = findSoundtrack(join(home, "Music")) ?? findSoundtrack(join(home, "Downloads")) ?? "";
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

const syncDir = (src, dst) => {
  mkdirSync(dst, { recursive: true });
  const keep = new Set(["gpui-kit.d.ts", "jsconfig.json", ".claude"]);
  const srcNames = new Set(readdirSync(src));
  for (const d of readdirSync(dst, { withFileTypes: true })) {
    if (keep.has(d.name)) continue;
    const dstPath = join(dst, d.name);
    if (!srcNames.has(d.name) || d.name === ".DS_Store") {
      rmSync(dstPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } else if (d.isDirectory()) {
      syncDir(join(src, d.name), dstPath);
    }
  }
  for (const d of readdirSync(src, { withFileTypes: true })) {
    if (d.name === ".DS_Store") continue;
    const s = join(src, d.name), t = join(dst, d.name);
    if (d.isDirectory()) syncDir(s, t);
    else cpSync(s, t, { force: true });
  }
};
const copyMerge = (srcDir, dstDir) => {
  mkdirSync(dstDir, { recursive: true });
  for (const d of readdirSync(srcDir, { withFileTypes: true })) {
    if (d.name === ".DS_Store") continue;
    cpSync(join(srcDir, d.name), join(dstDir, d.name), { recursive: true, force: true });
  }
};

mkdirSync(join(DEST, "mods"), { recursive: true });
syncDir(join(REPO, "mods", "herdrmon"), join(DEST, "mods", "herdrmon"));
copyMerge(join(REPO, "layouts"), join(DEST, "layouts"));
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
  execFileSync("cargo", ["build", "--release", "--manifest-path", emuManifest], { stdio: "inherit" });
  mkdirSync(destBinDir, { recursive: true });
  cpSync(builtBin, destBin, { force: true });
  if (process.platform !== "win32") chmodSync(destBin, 0o755);
  console.log(`Emulator installed at ${destBin}`);
}

console.log(`Herdrmon installed in ${DEST}`);
console.log(`Switch to it: herdr-app do layout.switch '{"name":"Herdrmon-Emerald"}'  (ctrl-shift-l cycles back)`);
