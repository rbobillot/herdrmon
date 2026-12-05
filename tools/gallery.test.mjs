import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditRepository, isCanonicalMitLicense } from "./gallery-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("gallery audit passes for the repository release candidate", () => {
  const result = auditRepository(ROOT);
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.roles, 20);
  assert.equal(result.preview, "layouts/herdrmon.svg");
});

test("canonical MIT validation accepts a CRLF checkout", () => {
  const license = fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8");
  assert.equal(isCanonicalMitLicense(license.replace(/\r?\n/g, "\r\n")), true);
});

test("managed art acquisition fetches only the declared commit before detached checkout", () => {
  const source = fs.readFileSync(path.join(ROOT, "tools", "build-art.mjs"), "utf8");
  assert.doesNotMatch(source, /\b(?:git|execFileSync)\([^)]*["']clone["']/);
  assert.match(source, /git\("init", "--quiet"\)/);
  assert.match(source, /git\("remote", "add", "origin", ed\.decomp\.url\)/);
  for (const flag of ['"fetch"', '"--depth"', '"1"', '"--filter=blob:none"', '"--no-tags"', '"origin"', "ed.decomp.revision"]) {
    assert.ok(source.includes(flag), `missing pinned fetch component ${flag}`);
  }
  assert.match(source, /const fetched = git\("rev-parse", "FETCH_HEAD"\)/);
  assert.match(source, /writeFileSync\(sparseFile, `\$\{ed\.decomp\.paths\.join\("\\n"\)\}\\n`\)/);
  assert.match(source, /git\("config", "core\.sparseCheckout", "true"\)/);
  assert.match(source, /git\("config", "core\.sparseCheckoutCone", "false"\)/);
  assert.match(source, /git\("checkout", "--detach", "--force", "FETCH_HEAD"\)/);
  assert.ok(source.indexOf('"fetch"') < source.indexOf('"checkout"'));
  assert.ok(source.indexOf("writeFileSync(sparseFile") < source.indexOf('"checkout"'));
  assert.doesNotMatch(source, /git\("sparse-checkout", "set"/);
});

test("gallery audit reports malformed metadata, role coverage, recipe, licensing, and generated files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-gallery-"));
  try {
    fs.mkdirSync(path.join(root, "layouts"), { recursive: true });
    fs.mkdirSync(path.join(root, "themes"), { recursive: true });
    fs.mkdirSync(path.join(root, "mods", "herdrmon"), { recursive: true });
    fs.writeFileSync(path.join(root, "layouts", "herdrmon.json"), "{\"preview\":\"layouts/missing.svg\"}");
    fs.writeFileSync(path.join(root, "layouts", "Herdrmon-Emerald.json"), "{\"preview\":\"layouts/missing.svg\"}");
    fs.writeFileSync(path.join(root, "themes", "Herdrmon-Emerald.json"), "{broken");
    fs.writeFileSync(path.join(root, "mods", "herdrmon", "main.js"), "const ROLES = { bar: Bar };");
    fs.writeFileSync(path.join(root, "RECIPE.md"), "# Herdrmon\n## Done when\n");
    fs.writeFileSync(path.join(root, "preview.png"), "fixture");

    const result = auditRepository(root, { trackedFiles: ["mods/herdrmon/art/emerald/manifest.js"] });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes("invalid JSON")));
    assert.ok(result.errors.some((error) => error.includes("missing required gallery path: layouts/herdrmon.svg")));
    assert.ok(result.errors.some((error) => error.includes("conflict policy must name: layouts/herdrmon.svg")));
    assert.ok(result.errors.some((error) => error.includes("preview does not exist")));
    assert.ok(result.errors.some((error) => error.includes("expected 20 roles")));
    assert.ok(result.errors.some((error) => error.includes("RECIPE headings")));
    assert.ok(result.errors.some((error) => error.includes("font license")));
    assert.ok(result.errors.some((error) => error.includes("must not be tracked")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
