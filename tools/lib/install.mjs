import { pathToFileURL } from "node:url";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { AUDIO_EXTS } from "./music.mjs";

export function parseInstallArgs(argv) {
  const options = {
    rebuild: false,
    decomp: "",
    music: "",
    tracks: "",
    edition: "emerald",
    emulator: false,
    agentHooks: null, // null: connect agents unless the person turned that off before
    agents: null,
    permissions: false,
    progressJson: false,
  };
  const value = (name, index) => {
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`${name} requires a value`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--rebuild") options.rebuild = true;
    else if (arg === "--decomp") options.decomp = value(arg, i++);
    else if (arg === "--music") options.music = value(arg, i++);
    else if (arg === "--tracks") options.tracks = value(arg, i++);
    else if (arg === "--edition") options.edition = value(arg, i++);
    else if (arg === "--emulator") options.emulator = true;
    else if (arg === "--agent-hooks") options.agentHooks = true;
    else if (arg === "--no-agent-hooks") options.agentHooks = false;
    else if (arg === "--agents") options.agents = value(arg, i++).split(",").map((a) => a.trim()).filter(Boolean);
    else if (arg === "--permissions") options.permissions = true;
    else if (arg === "--progress-json") options.progressJson = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  return options;
}

export function artBuildArgs(script, edition, decomp = "") {
  return [script, "--edition", edition, ...(decomp ? ["--decomp", decomp] : [])];
}

export function artManifestCurrent(source, edition, { requireRevision = true, hasAsset = () => true } = {}) {
  const text = String(source ?? "");
  const schema = [
    "iconShiny", "iconCols", "walkVer", "brendan_red", '"sceneVer":5', '"locations":',
    '"terrainAnchors":', '"entrance":', '"ground":', '"water":', '"scene":{"kind":"', "fly_bird",
  ];
  if (!text || schema.some((token) => !text.includes(token))) return false;
  if (edition.bigWalkers?.groudon && edition.bigWalkers?.kyogre) {
    if (!/"walkVer":3\b/.test(text)) return false;
    for (const key of ["groudon", "kyogre"]) {
      const file = `walkers/${key}.png`;
      const start = text.indexOf(`"${key}":{"file":"${file}"`);
      // The baked walker entry has one nested object (faces).
      const entry = start < 0 ? "" : text.slice(start).match(/^[^{]+\{[^{}]*"faces":\{[^{}]+\}\}/)?.[0] ?? "";
      if (!/"cols":6\b/.test(entry) || !hasAsset(file)) return false;
    }
  }
  if (edition.balls) {
    const ballSchema = ['"iconWhite":', '"balls":', '"ballFrame":', '"ballVer":1', '"ball_open":'];
    const files = ["effects/ball_open.png", ...Object.keys(edition.balls).map((ball) => `balls/${ball}.png`)];
    if (ballSchema.some((token) => !text.includes(token))
      || files.some((file) => !text.includes(`"${file}"`) || !hasAsset(file))) return false;
  }
  if (edition.items) {
    const files = ["bag/bag.png", ...Object.keys(edition.items).map((key) => `items/${key}.png`)];
    if (!text.includes('"itemVer":1') || files.some((file) => !text.includes(`"${file}"`) || !hasAsset(file))) return false;
  }
  if (edition.pc) {
    const files = ["pc/hand.png", ...Object.keys(edition.pc.wallpapers).map((name) => `pc/${name}.png`)];
    if (!text.includes('"pcVer":1') || files.some((file) => !text.includes(`"${file}"`) || !hasAsset(file))) return false;
  }
  if (edition.surfVariants) {
    let art;
    try { art = JSON.parse(text.trim().replace(/^export default\s+/, "").replace(/;$/, "")); } catch { return false; }
    if (art.surfVer !== 1) return false;
    const sprite = (bucket, key, fw, fh, frames, cols, faces) => {
      const sheet = art[bucket]?.[key], file = `${bucket}/${key}.png`;
      return sheet?.file === file && sheet.fw === fw && sheet.fh === fh && sheet.frames === frames
        && (cols == null || sheet.cols === cols)
        && Object.entries(faces ?? {}).every(([face, index]) =>
          sheet.faces?.[face]?.length === 1 && sheet.faces[face][0] === index)
        && hasAsset(file);
    };
    const riders = { down: 0, up: 2, left: 4, right: 6, mount_down: 1, mount_up: 3, mount_left: 5, mount_right: 7 };
    const blob = { down: 0, up: 1, left: 2, right: 3 };
    if (Object.keys(edition.playerVariants ?? {}).some((who) => ["red", "green", "blue"]
      .some((color) => !sprite("walkers", `${who}_surf_${color}`, 32, 32, 6, 8, riders)))) return false;
    if (["swimmer_m", "swimmer_f"].some((key) => !sprite("walkers", key, 16, 32, 9))) return false;
    if (!sprite("effects", "surf_blob", 32, 32, 3, 4, blob)
      || ["water_surfacing", "ripple"].some((key) => !sprite("effects", key, 16, 16, 5))) return false;
    for (const [bucket, entries] of [["towns", edition.towns ?? []], ["locations", edition.locations ?? []]]) {
      if (entries.some(({ key }) => !Array.isArray(art[bucket]?.[key]?.surf))) return false;
    }
    for (const [bucket, keys] of Object.entries(edition.surfVariants.pools ?? {})) {
      for (const key of keys) {
        const slots = art[bucket]?.[key]?.waterWild?.slots;
        if (!Array.isArray(slots) || slots.length !== 5 || slots.some((slot, i) => {
          const { species, min, max, rate } = slot ?? {};
          return !Object.hasOwn(art.mons ?? {}, species) || !Number.isInteger(min) || !Number.isInteger(max)
            || min < 1 || min > max || max > 100 || rate !== [60, 30, 5, 4, 1][i];
        })) return false;
      }
    }
  }
  if ((edition.locations ?? []).some(({ key }) => !text.includes(`"file":"locations/${key}.png"`))) return false;
  if ((edition.locations ?? []).some(({ scene }) => scene?.kind && !text.includes(`"kind":"${scene.kind}"`))) return false;
  if ((edition.locations ?? []).some(({ scene }) => scene?.choreography
    && !text.includes(`"kind":"${scene.kind}","choreography":true`))) return false;
  return !requireRevision || text.includes(edition.decomp.revision);
}

/** Whether this Linux is WSL, where the Herdr app (and its home) run on the Windows side. */
export function isWsl({ platform = process.platform, env = process.env, procVersion = () => readFileSync("/proc/version", "utf8") } = {}) {
  if (platform !== "linux") return false;
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return true;
  try { return /microsoft/i.test(procVersion()); } catch { return false; }
}

export function resolveInstallDest({
  env = process.env,
  platform = process.platform,
  home = homedir(),
  exists = existsSync,
  wsl = false,
  windowsAppData = () => null,
} = {}) {
  const paths = platform === "win32" ? win32 : posix;
  if (env.HERDR_APP_HOME) return paths.resolve(env.HERDR_APP_HOME);
  if (wsl) {
    // Herdr on Windows keeps its home in %APPDATA%\herdr-app even when its terminals run in WSL.
    const appData = windowsAppData();
    const winHome = appData ? posix.join(appData, "herdr-app") : null;
    if (winHome && exists(winHome)) return winHome;
  }
  const dotConfig = paths.join(home, ".config", "herdr-app");
  if (platform === "win32") {
    const appData = env.APPDATA ? paths.join(env.APPDATA, "herdr-app") : null;
    if (appData && exists(appData)) return appData;
    if (exists(dotConfig)) return dotConfig;
    return appData ?? dotConfig;
  }
  const xdg = env.XDG_CONFIG_HOME ? paths.join(env.XDG_CONFIG_HOME, "herdr-app") : null;
  if (xdg && exists(xdg)) return xdg;
  return dotConfig;
}

export function soundtrackInDataDir(dir, entries) {
  const audio = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && AUDIO_EXTS.has(extname(entry.name).toLowerCase()))
    .map((entry) => join(dir, entry.name));
  return audio.length > 1 ? dir : (audio[0] ?? "");
}

export function layoutFilesForInstall(destLayouts, exists = existsSync) {
  const canonical = ["herdrmon.json", "herdrmon.svg"];
  const legacy = ["Herdrmon-Emerald.json", "Herdrmon-Emerald.svg"];
  return legacy.some((name) => exists(join(destLayouts, name))) ? [...canonical, ...legacy] : canonical;
}

function lstatIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function rejectSymlink(path, stat = lstatIfPresent(path)) {
  if (stat?.isSymbolicLink()) throw new Error(`unsafe destination symlink: ${path}`);
  return stat;
}

function within(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

function assertNoSymlinkBelow(root, target) {
  const absoluteRoot = resolve(root);
  const absoluteTarget = resolve(target);
  if (!within(absoluteRoot, absoluteTarget)) throw new Error(`destination escapes package root: ${target}`);
  let current = absoluteRoot;
  rejectSymlink(current);
  const rel = relative(absoluteRoot, absoluteTarget);
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    const stat = lstatIfPresent(current);
    if (!stat) break;
    rejectSymlink(current, stat);
  }
}

function assertTreeHasNoSymlinks(path) {
  const stat = rejectSymlink(path);
  if (!stat?.isDirectory()) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    assertTreeHasNoSymlinks(join(path, entry.name));
  }
}

function assertSourceHasNoSymlinks(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`package source must not contain symlinks: ${path}`);
  if (!stat.isDirectory()) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    assertSourceHasNoSymlinks(join(path, entry.name));
  }
}

function assertDirectoryOrMissing(path) {
  const stat = rejectSymlink(path);
  if (stat && !stat.isDirectory()) throw new Error(`destination root must be a directory: ${path}`);
}

function preflightSyncDir(src, dst, root = dst) {
  assertSourceHasNoSymlinks(src);
  assertNoSymlinkBelow(root, dst);
  assertDirectoryOrMissing(dst);
  assertTreeHasNoSymlinks(dst);
}

function preflightCopyMerge(src, dst, root = dst) {
  assertSourceHasNoSymlinks(src);
  assertNoSymlinkBelow(root, dst);
  assertDirectoryOrMissing(dst);
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (entry.name !== ".DS_Store") assertTreeHasNoSymlinks(join(dst, entry.name));
  }
}

export function preflightPackageOperations(operations) {
  for (const operation of operations) {
    if (operation.mode === "syncDir") preflightSyncDir(operation.src, operation.dst, operation.root);
    else if (operation.mode === "copyMerge") preflightCopyMerge(operation.src, operation.dst, operation.root);
    else throw new Error(`unknown package operation: ${operation.mode}`);
  }
}

function destinationBoundary(dst) {
  rejectSymlink(dst);
  mkdirSync(dst, { recursive: true });
  rejectSymlink(dst);
  const lexical = resolve(dst);
  const real = realpathSync(dst);
  return { lexical, real };
}

function assertSafeWrite(boundary, target) {
  const absolute = resolve(target);
  if (!within(boundary.lexical, absolute)) throw new Error(`destination escapes package root: ${target}`);
  assertNoSymlinkBelow(boundary.lexical, absolute);
  if (absolute === boundary.lexical) {
    if (realpathSync(absolute) !== boundary.real) throw new Error(`resolved destination escapes package root: ${target}`);
    return;
  }
  let parent = dirname(absolute);
  while (!lstatIfPresent(parent)) {
    const next = dirname(parent);
    if (next === parent) throw new Error(`cannot resolve destination parent: ${target}`);
    parent = next;
  }
  const realParent = realpathSync(parent);
  if (!within(boundary.real, realParent)) throw new Error(`resolved destination escapes package root: ${target}`);
}

function removeDestination(boundary, target) {
  assertSafeWrite(boundary, target);
  assertTreeHasNoSymlinks(target);
  rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

function ensureDestinationDir(boundary, target) {
  assertSafeWrite(boundary, target);
  const stat = rejectSymlink(target);
  if (stat && !stat.isDirectory()) removeDestination(boundary, target);
  mkdirSync(target, { recursive: true });
  assertSafeWrite(boundary, target);
  if (!within(boundary.real, realpathSync(target))) {
    throw new Error(`resolved destination escapes package root: ${target}`);
  }
}

function copyPackageFile(boundary, source, target) {
  assertSafeWrite(boundary, target);
  const stat = rejectSymlink(target);
  if (stat) removeDestination(boundary, target);
  copyFileSync(source, target, constants.COPYFILE_EXCL);
}

function syncDirContents(src, dst, boundary) {
  ensureDestinationDir(boundary, dst);
  const keep = new Set(["gpui-kit.d.ts", "jsconfig.json", ".claude"]);
  const srcEntries = readdirSync(src, { withFileTypes: true }).filter((entry) => entry.name !== ".DS_Store");
  const srcNames = new Set(srcEntries.map((entry) => entry.name));
  for (const entry of readdirSync(dst, { withFileTypes: true })) {
    if (keep.has(entry.name)) continue;
    const source = join(src, entry.name);
    const target = join(dst, entry.name);
    const dstStat = rejectSymlink(target);
    if (!srcNames.has(entry.name) || entry.name === ".DS_Store") {
      removeDestination(boundary, target);
      continue;
    }
    const srcStat = lstatSync(source);
    if (srcStat.isSymbolicLink()) throw new Error(`package source must not contain symlinks: ${source}`);
    if (srcStat.isDirectory()) {
      if (dstStat && !dstStat.isDirectory()) removeDestination(boundary, target);
      syncDirContents(source, target, boundary);
    } else if (dstStat?.isDirectory()) {
      removeDestination(boundary, target);
    }
  }
  for (const entry of srcEntries) {
    const source = join(src, entry.name);
    const target = join(dst, entry.name);
    const srcStat = lstatSync(source);
    if (srcStat.isSymbolicLink()) throw new Error(`package source must not contain symlinks: ${source}`);
    if (srcStat.isDirectory()) syncDirContents(source, target, boundary);
    else copyPackageFile(boundary, source, target);
  }
}

export function syncDir(src, dst) {
  preflightSyncDir(src, dst);
  const boundary = destinationBoundary(dst);
  syncDirContents(src, dst, boundary);
}

function copyMergeContents(srcDir, dstDir, boundary) {
  ensureDestinationDir(boundary, dstDir);
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const source = join(srcDir, entry.name);
    const target = join(dstDir, entry.name);
    const srcStat = lstatSync(source);
    if (srcStat.isSymbolicLink()) throw new Error(`package source must not contain symlinks: ${source}`);
    if (srcStat.isDirectory()) copyMergeContents(source, target, boundary);
    else copyPackageFile(boundary, source, target);
  }
}

export function copyMerge(srcDir, dstDir) {
  preflightCopyMerge(srcDir, dstDir);
  const boundary = destinationBoundary(dstDir);
  copyMergeContents(srcDir, dstDir, boundary);
}

export function copySelectedFiles(srcDir, dstDir, names) {
  preflightCopyMerge(srcDir, dstDir);
  const sourceRoot = resolve(srcDir);
  const boundary = destinationBoundary(dstDir);
  for (const name of names) {
    const source = resolve(sourceRoot, name);
    if (source === sourceRoot || !within(sourceRoot, source)) {
      throw new Error(`package source escapes root: ${name}`);
    }
    const stat = lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error(`package source must not contain symlinks: ${source}`);
    if (!stat.isFile()) throw new Error(`selected package source must be a file: ${source}`);
    const target = join(dstDir, name);
    ensureDestinationDir(boundary, dirname(target));
    copyPackageFile(boundary, source, target);
  }
}

export function permissionsReport(dest) {
  return [
    "Herdrmon installer/updater permissions (no changes made):",
    "- Network/process: git fetches the pinned pret/pokeemerald source only when managed art is missing or rebuilt.",
    "- Process: Node bakes art; optional --music probes audio; optional --emulator runs cargo build --locked --release.",
    "- Repository writes: managed art uses .cache/<edition-source> and mods/herdrmon/art/<edition>; --emulator builds under tools/emulator/target.",
    `- Reads/writes same-name package targets under ${dest}: mods/herdrmon, layouts/herdrmon.json, layouts/herdrmon.svg, themes/Herdrmon-Emerald.json; existing compatibility layouts/Herdrmon-Emerald.json and layouts/Herdrmon-Emerald.svg are updated only when already installed.`,
    `- User-data writes: --music writes an index under ${join(dest, "herdrmon", "music")}; --emulator copies its binary under ${join(dest, "herdrmon", "bin")}.`,
    `- Agent hooks (on by default; --no-agent-hooks, or Herdrmon settings → WORK → Connect my agents, turns them off and later updates respect that): copies the hook core and its installer to ${join(dest, "herdrmon", "hooks")}, then edits the config of each agent found (or named with --agents): ~/.cursor/hooks.json, ~/.claude/settings.json, ~/.codex/hooks.json, ~/.gemini/settings.json, ~/.gemini/config/hooks.json (Antigravity; a "herdrmon" entry) (one-time .herdrmon-bak backups, other hooks kept), and writes ~/.config/opencode/plugins/herdrmon.js, ~/.config/opencode/herdrmon-opencode/ (listed in its cli.json; while the worktree setting is on, a marked block of ~/.config/opencode/AGENTS.md) and ~/.pi/agent/extensions/herdrmon.ts. Remove them with: node ${join(dest, "herdrmon", "hooks", "herdrmon-hooks.mjs")} uninstall.`,
    `- Preserves existing user data under ${join(dest, "herdrmon")} and unrelated mod/layout/theme names.`,
    "- Soundtrack discovery is limited to an explicit --music path or Herdrmon's own music data directory; home Music/Downloads are not scanned.",
    "- Runtime network remains off unless the user explicitly sets herdrmon.net=true.",
  ].join("\n");
}

/** A music index written from WSL for Herdr on Windows: its audio paths become Windows paths
 *  (`convert` is `wslpath -w`), since play.ps1 reads them on the Windows side. */
export function windowsMusicIndex(index, convert) {
  const out = { ...index };
  if (out.file) out.file = convert(out.file);
  if (out.dir) out.dir = convert(out.dir);
  if (Array.isArray(out.tracks)) out.tracks = out.tracks.map((t) => (t.file ? { ...t, file: convert(t.file) } : t));
  return out;
}

/** Copies the agent hook core and its installer to <dest>/herdrmon/hooks/, where they outlive the
 *  checkout and where Herdrmon's "Connect my agents" switch runs them. Returns the installer module. */
export async function copyAgentHookFiles(repo, dest) {
  const dir = join(dest, "herdrmon", "hooks");
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(repo, "tools", "subagents-hook.mjs"), join(dir, "herdrmon-hook.mjs"));
  copyFileSync(join(repo, "tools", "subagents-install.mjs"), join(dir, "herdrmon-hooks.mjs"));
  return import(`${pathToFileURL(join(dir, "herdrmon-hooks.mjs")).href}?t=${Date.now()}`);
}

/** The install's agent-hook step. choice true (--agent-hooks) or false (--no-agent-hooks) is the
 *  person's answer; null (default) connects agents unless they turned that off before.
 *  Returns { wired: installer results, off: true when agents stay disconnected }. */
export async function agentHooksStep(repo, dest, { choice = null, agents = null, home } = {}) {
  const installer = await copyAgentHookFiles(repo, dest);
  if (choice === false) {
    installer.uninstallSubagentHooks({ ...(home ? { home } : {}), appHome: dest });
    return { wired: [], off: true };
  }
  if (choice === null && !agents && installer.agentsDisconnected(dest)) return { wired: [], off: true };
  return { wired: await installAgentHooks(repo, dest, { agents, home }), off: false };
}

/** Copies the hook files, then wires the agents: `agents` (names), else the ones already
 *  recorded (an update) and the ones found on this computer. Returns the installer's results. */
export async function installAgentHooks(repo, dest, { agents = null, home } = {}) {
  const installer = await copyAgentHookFiles(repo, dest);
  const dir = join(dest, "herdrmon", "hooks");
  const marker = installer.markerPath(dest);
  const recorded = existsSync(marker) ? Object.keys(JSON.parse(readFileSync(marker, "utf8")).agents ?? {}) : [];
  // An update also connects agents installed since (agy after Gemini, say), so nobody has to.
  const found = installer.detectAgents(...(home ? [home] : []));
  return installer.installSubagentHooks({
    ...(home ? { home } : {}),
    hookScript: join(dir, "herdrmon-hook.mjs"),
    appHome: dest,
    agents: agents ?? installer.AGENT_KEYS.filter((a) => recorded.includes(a) || found.includes(a)),
  });
}

/** Whether a previous --agent-hooks left hooks to keep current. */
export function agentHooksInstalled(dest) {
  return existsSync(join(dest, "herdrmon", "hooks", "installed.json"));
}
