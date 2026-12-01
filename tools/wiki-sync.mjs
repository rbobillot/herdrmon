#!/usr/bin/env node
// Syncs docs/wiki/ to the GitHub Wiki repository (Home.md, _Sidebar.md, and topic pages),
// rewriting relative Markdown links so internal wiki pages and repo files resolve cleanly.
//
//   node tools/wiki-sync.mjs --out <dir>
//   node tools/wiki-sync.mjs --push [--remote <url>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO_URL = "https://github.com/rbobillot/herdrmon";

function rewriteTarget(raw, { repoUrl = DEFAULT_REPO_URL, branch = "main" } = {}) {
  const [pathPart, hashPart] = raw.trim().split("#");
  const anchor = hashPart ? `#${hashPart}` : "";
  if (!pathPart || /^(?:https?:|mailto:)/i.test(pathPart)) return raw;
  if (pathPart.startsWith("../../")) {
    return `${repoUrl}/blob/${branch}/${pathPart.slice(6)}${anchor}`;
  }
  const clean = pathPart.replace(/^\.\//, "");
  if (clean === "index.md") return `Home${anchor}`;
  if (clean.endsWith(".md") && !clean.includes("/")) return `${clean.slice(0, -3)}${anchor}`;
  return raw;
}

export function transformWikiPage(markdown, opts = {}) {
  // Preserve fenced code blocks and inline code spans while rewriting Markdown links.
  const parts = String(markdown ?? "").split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part.replace(/(?<!!)\[([^\]]*)\]\(([^)\s]+)\)/g, (_, label, href) => {
        return `[${label}](${rewriteTarget(href, opts)})`;
      });
    })
    .join("");
}

export function buildSidebar(wikiDir, repoUrl = DEFAULT_REPO_URL) {
  const index = readFileSync(join(wikiDir, "index.md"), "utf8");
  const lines = ["### Herdrmon Wiki", "", "- [Home](Home)"];
  for (const line of index.split(/\r?\n/)) {
    const m = line.match(/^- \[([^\]]+)\]\(([^)]+\.md)\)/);
    if (!m) continue;
    const [, label, file] = m;
    lines.push(`- [${label}](${file.replace(/\.md$/, "")})`);
  }
  lines.push("", "### Repository", "", `- [README](${repoUrl})`, `- [Contributing](${repoUrl}/blob/main/CONTRIBUTING.md)`, `- [AGENTS.md](${repoUrl}/blob/main/AGENTS.md)`);
  return `${lines.join("\n")}\n`;
}

export function exportWiki(repoRoot = REPO, outDir, opts = {}) {
  const wikiDir = join(repoRoot, "docs", "wiki");
  mkdirSync(outDir, { recursive: true });
  const files = readdirSync(wikiDir).filter((f) => f.endsWith(".md")).sort();
  const written = new Set();

  for (const f of files) {
    const outName = f === "index.md" ? "Home.md" : f;
    const content = transformWikiPage(readFileSync(join(wikiDir, f), "utf8"), opts);
    writeFileSync(join(outDir, outName), content);
    written.add(outName);
  }
  writeFileSync(join(outDir, "_Sidebar.md"), buildSidebar(wikiDir, opts.repoUrl));
  written.add("_Sidebar.md");
  return [...written].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const outArg = opt("out");
  const doPush = argv.includes("--push");

  if (!outArg && !doPush) {
    console.error("usage: node tools/wiki-sync.mjs --out <dir> | --push [--remote <url>]");
    process.exit(2);
  }

  if (outArg) {
    const files = exportWiki(REPO, resolve(outArg));
    console.log(`exported ${files.length} wiki files → ${resolve(outArg)}`);
  }

  if (doPush) {
    const remote = opt("remote") ?? process.env.WIKI_REMOTE ?? "git@github.com:rbobillot/herdrmon.wiki.git";
    const tmp = mkdtempSync(join(tmpdir(), "herdrmon-wiki-"));
    try {
      execFileSync("git", ["clone", remote, tmp], { stdio: "inherit" });
      for (const existing of readdirSync(tmp)) {
        if (existing.endsWith(".md")) rmSync(join(tmp, existing));
      }
      const files = exportWiki(REPO, tmp);
      const git = (...a) => execFileSync("git", a, { cwd: tmp, encoding: "utf8" });
      git("add", "-A");
      const status = git("status", "--porcelain").trim();
      if (!status) {
        console.log("GitHub Wiki already up to date.");
      } else {
        git("commit", "-m", "docs: sync wiki from docs/wiki/");
        execFileSync("git", ["push", "origin", "HEAD"], { cwd: tmp, stdio: "inherit" });
        console.log(`pushed ${files.length} wiki files to ${remote}`);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}
