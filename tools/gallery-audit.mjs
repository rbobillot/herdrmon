#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REQUIRED_ROLES = [
  "bar", "party-head", "party", "world", "pane", "frame", "tracks", "keys", "fly",
  "space-menu", "sprites", "fonts", "options", "tabs", "reply", "subagent", "sanctuary", "emulator", "emu-bar", "bag",
];

const REQUIRED_PATHS = [
  "layouts/herdrmon.json",
  "layouts/herdrmon.svg",
  "layouts/Herdrmon-Emerald.json",
  "layouts/Herdrmon-Emerald.svg",
  "themes/Herdrmon-Emerald.json",
  "mods/herdrmon",
  "RECIPE.md",
  "preview.png",
  "LICENSE",
  "NOTICE.md",
  "SECURITY.md",
];
const RECIPE_HEADINGS = ["# Herdrmon", "## What you see", "## How it behaves", "## Built from", "## Watch out", "## Done when"];
const FIRST_INSTALL_TARGETS = [
  "mods/herdrmon",
  "layouts/herdrmon.json",
  "layouts/herdrmon.svg",
  "layouts/Herdrmon-Emerald.json",
  "layouts/Herdrmon-Emerald.svg",
  "themes/Herdrmon-Emerald.json",
];
const GENERATED_PREFIXES = ["mods/herdrmon/art/", "mods/herdrmon/music/", ".cache/", "tools/emulator/target/"];

function rolesFromMain(source) {
  const body = source.match(/const ROLES\s*=\s*\{([^;]+)\};/s)?.[1] ?? "";
  return [...body.matchAll(/(?:^|,)\s*(?:"([^"]+)"|([A-Za-z][\w-]*))\s*:/g)].map((match) => match[1] ?? match[2]);
}

export function isCanonicalMitLicense(source) {
  const license = String(source).replace(/\r\n/g, "\n").trim();
  return license.startsWith("MIT License\n") && license.endsWith("SOFTWARE.");
}

export function auditRepository(root, { trackedFiles } = {}) {
  const errors = [];
  for (const path of REQUIRED_PATHS) {
    const full = join(root, path);
    if (!existsSync(full)) errors.push(`missing required gallery path: ${path}`);
    else if (path === "mods/herdrmon" && !statSync(full).isDirectory()) errors.push(`${path} must be a directory`);
  }

  let layout = null;
  for (const path of ["layouts/herdrmon.json", "themes/Herdrmon-Emerald.json"]) {
    try {
      const parsed = JSON.parse(readFileSync(join(root, path), "utf8"));
      if (path.startsWith("layouts/")) layout = parsed;
    } catch (error) {
      errors.push(`invalid JSON in ${path}: ${error.message}`);
    }
  }
  if (layout?.preview) {
    if (!existsSync(join(root, layout.preview))) errors.push(`layout preview does not exist: ${layout.preview}`);
  } else if (layout) {
    errors.push("layout preview metadata is missing");
  }

  try {
    const recipe = readFileSync(join(root, "RECIPE.md"), "utf8");
    const headings = recipe.split(/\r?\n/).filter((line) => /^#{1,2} /.test(line));
    if (JSON.stringify(headings) !== JSON.stringify(RECIPE_HEADINGS)) {
      errors.push(`RECIPE headings must be exactly: ${RECIPE_HEADINGS.join(" → ")}`);
    }
    const firstInstall = recipe.match(/refuse a first install if([\s\S]*?)already exists/)?.[1] ?? "";
    for (const path of FIRST_INSTALL_TARGETS) {
      if (!firstInstall.includes(path)) errors.push(`RECIPE first-install conflict policy must name: ${path}`);
    }
  } catch { /* required path already reports this */ }

  try {
    const roles = rolesFromMain(readFileSync(join(root, "mods/herdrmon/main.js"), "utf8"));
    if (JSON.stringify(roles) !== JSON.stringify(REQUIRED_ROLES)) {
      errors.push(`expected ${REQUIRED_ROLES.length} roles in canonical order, found ${roles.length}: ${roles.join(", ")}`);
    }
  } catch (error) {
    errors.push(`cannot inspect mods/herdrmon/main.js: ${error.message}`);
  }

  for (const path of ["mods/herdrmon/fonts/OFL.txt", "mods/herdrmon/fonts/OFL-Silkscreen.txt"]) {
    if (!existsSync(join(root, path))) errors.push(`missing bundled font license: ${path}`);
  }
  try {
    if (!isCanonicalMitLicense(readFileSync(join(root, "LICENSE"), "utf8"))) {
      errors.push("LICENSE must contain only the canonical MIT license text");
    }
  } catch { /* required path already reports this */ }

  let tracked = trackedFiles;
  if (!tracked) {
    try {
      tracked = execFileSync("git", ["-C", root, "ls-files"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
    } catch (error) {
      errors.push(`cannot inspect tracked files: ${error.message}`);
      tracked = [];
    }
  }
  for (const path of tracked) {
    if (GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix))) errors.push(`generated path must not be tracked: ${path}`);
  }

  return { ok: errors.length === 0, errors, roles: REQUIRED_ROLES.length, preview: layout?.preview ?? null };
}

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(here, "..");
  const result = auditRepository(root);
  if (!result.ok) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`gallery audit passed (${result.roles} roles, preview ${result.preview})`);
  }
}
