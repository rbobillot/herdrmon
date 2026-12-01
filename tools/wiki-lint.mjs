#!/usr/bin/env node
// Zero-dependency lint script for the Herdrmon LLM Wiki (docs/wiki/).
//
//   node tools/wiki-lint.mjs              check wiki structure, index coverage, and internal links
//   node tools/wiki-lint.mjs --diff       also warn if code changed without updating docs/wiki/
//   node tools/wiki-lint.mjs --diff --strict   fail if --diff sees code changes without docs/wiki/ updates
//   node tools/wiki-lint.mjs --base main  compare git diff against <ref> instead of working tree
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

function stripCode(md) {
  return String(md ?? "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]+`/g, "");
}

function extractLinks(md) {
  const out = [];
  const clean = stripCode(md);
  const re = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const raw = m[1].trim().split(/\s+/)[0];
    if (!raw || /^(?:https?:|mailto:|#)/i.test(raw)) continue;
    const target = raw.split("#")[0];
    if (target) out.push(target);
  }
  return out;
}

export function lintWiki(repoRoot = REPO) {
  const wikiDir = join(repoRoot, "docs", "wiki");
  const errors = [];
  const warnings = [];

  if (!existsSync(wikiDir)) {
    return { ok: false, pages: [], errors: [`Missing wiki directory: ${wikiDir}`], warnings };
  }

  const indexPath = join(wikiDir, "index.md");
  const logPath = join(wikiDir, "log.md");
  if (!existsSync(indexPath)) errors.push("Missing docs/wiki/index.md");
  if (!existsSync(logPath)) errors.push("Missing docs/wiki/log.md");

  const pages = readdirSync(wikiDir)
    .filter((f) => f.endsWith(".md"))
    .sort();

  const indexLinks = existsSync(indexPath)
    ? new Set(extractLinks(readFileSync(indexPath, "utf8")).map((t) => resolve(wikiDir, t)))
    : new Set();

  for (const page of pages) {
    const full = join(wikiDir, page);
    if (page !== "index.md" && page !== "log.md" && !indexLinks.has(full)) {
      errors.push(`Orphan page not linked from docs/wiki/index.md: docs/wiki/${page}`);
    }
    const text = readFileSync(full, "utf8");
    if (!text.trim()) errors.push(`Empty wiki page: docs/wiki/${page}`);
    for (const target of extractLinks(text)) {
      const resolved = resolve(wikiDir, target);
      if (!existsSync(resolved)) {
        errors.push(`Broken link in docs/wiki/${page}: ${target}`);
      }
    }
  }

  return { ok: errors.length === 0, pages, errors, warnings };
}

export function checkDiff(repoRoot = REPO, base = null) {
  const args = base ? ["diff", "--name-only", `${base}...HEAD`] : ["status", "--porcelain"];
  const raw = execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  const files = base
    ? raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : raw.split(/\r?\n/).map((l) => l.slice(3).trim().replace(/^.* -> /, "")).filter(Boolean);
  const codeTouched = files.filter((f) => /^(?:mods|tools|layouts)\/|^KEYS\.json$/.test(f) && f !== "tools/wiki-lint.mjs");
  const wikiTouched = files.some((f) => f.startsWith("docs/wiki/"));
  return { codeTouched, wikiTouched, stale: codeTouched.length > 0 && !wikiTouched };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const wantDiff = argv.includes("--diff");
  const strict = argv.includes("--strict");
  const baseIdx = argv.indexOf("--base");
  const base = baseIdx >= 0 ? argv[baseIdx + 1] : null;

  const res = lintWiki(REPO);
  if (wantDiff) {
    try {
      const d = checkDiff(REPO, base);
      if (d.stale) {
        const msg = `Code changed without docs/wiki/ update (${d.codeTouched.slice(0, 5).join(", ")}${d.codeTouched.length > 5 ? ", …" : ""})`;
        if (strict) res.errors.push(msg);
        else res.warnings.push(msg);
      }
    } catch (err) {
      res.warnings.push(`Skipped --diff check: ${err.message}`);
    }
  }

  for (const w of res.warnings) console.warn(`WARN: ${w}`);
  for (const e of res.errors) console.error(`ERROR: ${e}`);
  if (res.errors.length > 0) process.exit(1);
  console.log(`wiki lint passed (${res.pages.length} pages in docs/wiki/)`);
}
