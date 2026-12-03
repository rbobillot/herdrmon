import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  artBuildArgs,
  artManifestCurrent,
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

function symlinkDirOrSkip(t, target, link) {
  try {
    fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch (error) {
    if (["EACCES", "EPERM", "ENOTSUP", "UNKNOWN"].includes(error?.code)) {
      t.skip(`symlink creation is not permitted on this platform (${error.code})`);
      return false;
    }
    throw error;
  }
}

function symlinkFileOrSkip(t, target, link) {
  try {
    fs.symlinkSync(target, link, "file");
    return true;
  } catch (error) {
    if (["EACCES", "EPERM", "ENOTSUP", "UNKNOWN"].includes(error?.code)) {
      t.skip(`symlink creation is not permitted on this platform (${error.code})`);
      return false;
    }
    throw error;
  }
}

test("installer arguments preserve updater defaults and validate valued flags", () => {
  assert.deepEqual(parseInstallArgs([]), {
    rebuild: false,
    decomp: "",
    music: "",
    tracks: "",
    edition: "emerald",
    emulator: false,
    permissions: false,
  });
  assert.equal(parseInstallArgs(["--rebuild", "--emulator", "--permissions"]).permissions, true);
  assert.equal(parseInstallArgs(["--decomp", "/tmp/poke emerald", "--edition", "emerald"]).decomp, "/tmp/poke emerald");
  assert.throws(() => parseInstallArgs(["--music"]), /requires a value/);
  assert.throws(() => parseInstallArgs(["--update"]), /unknown option/);
  assert.deepEqual(
    artBuildArgs("/repo/tools/build-art.mjs", "ruby", "/src/pokeruby"),
    ["/repo/tools/build-art.mjs", "--edition", "ruby", "--decomp", "/src/pokeruby"],
  );
});

test("art schema validation requires every declared scene map and the managed revision", () => {
  const edition = {
    decomp: { revision: "pinned-revision" },
    locations: [
      { key: "route117" },
      { key: "gym", scene: { kind: "gym", choreography: true } },
      { key: "house", scene: { kind: "house", choreography: true } },
    ],
  };
  const schema = [
    "iconShiny", "iconCols", "walkVer", "brendan_red", '"sceneVer":5', '"locations":',
    '"terrainAnchors":', '"entrance":', '"ground":', '"water":',
    "fly_bird", '"file":"locations/route117.png"', '"file":"locations/gym.png"',
    '"file":"locations/house.png"', '"scene":{"kind":"gym","choreography":true',
    '"scene":{"kind":"house","choreography":true', "pinned-revision",
  ].join(" ");
  assert.equal(artManifestCurrent(schema, edition), true);
  assert.equal(artManifestCurrent(schema.replace('"file":"locations/gym.png"', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"scene":{"kind":"gym","choreography":true', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"choreography":true', '"choreography":false'), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"sceneVer":5', '"sceneVer":4'), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"terrainAnchors":', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace('"ground":', ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace("pinned-revision", ""), edition), false);
  assert.equal(artManifestCurrent(schema.replace("pinned-revision", ""), edition, { requireRevision: false }), true);
});

test("destination resolution covers explicit, XDG, macOS/Linux, and Windows homes", () => {
  assert.equal(resolveInstallDest({ env: { HERDR_APP_HOME: "/tmp/herdr" }, home: "/home/a" }), path.resolve("/tmp/herdr"));
  assert.equal(resolveInstallDest({
    env: { XDG_CONFIG_HOME: "/cfg" },
    platform: "linux",
    home: "/home/a",
    exists: (p) => p === "/cfg/herdr-app",
  }), "/cfg/herdr-app");
  assert.equal(resolveInstallDest({
    env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
    platform: "win32",
    home: "C:\\Users\\a",
    exists: () => false,
  }), path.win32.join("C:\\Users\\a\\AppData\\Roaming", "herdr-app"));
});

test("implicit soundtrack discovery is restricted to Herdrmon's data directory", () => {
  const dir = "/herdr-home/herdrmon/music";
  const file = (name) => ({ name, isFile: () => true });
  assert.equal(soundtrackInDataDir(dir, [file("Emerald OST.mp3")]), path.join(dir, "Emerald OST.mp3"));
  assert.equal(soundtrackInDataDir(dir, [file("001.mp3"), file("002.flac")]), dir);
  assert.equal(soundtrackInDataDir(dir, [file(".hidden.mp3"), file("notes.txt")]), "");
  const report = permissionsReport("/herdr-home").replaceAll("\\", "/");
  assert.match(report, /Music\/Downloads are not scanned/);
  assert.match(report, /layouts\/herdrmon\.json/);
  assert.match(report, /layouts\/herdrmon\.svg/);
  assert.match(report, /layouts\/Herdrmon-Emerald\.svg/);
  assert.match(report, /\.cache\/<edition-source>/);
  assert.match(report, /mods\/herdrmon\/art\/<edition>/);
  assert.match(report, /tools\/emulator\/target/);
  assert.match(report, /herdr-home\/herdrmon\/music/);
  assert.match(report, /herdr-home\/herdrmon\/bin/);
  assert.doesNotMatch(report, /overwrite unrelated/);
});

test("fresh installs expose only herdrmon while updates retain the legacy layout alias", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-layouts-"));
  try {
    assert.deepEqual(layoutFilesForInstall(root), ["herdrmon.json", "herdrmon.svg"]);
    fs.writeFileSync(path.join(root, "Herdrmon-Emerald.json"), "{}");
    assert.deepEqual(layoutFilesForInstall(root), [
      "herdrmon.json",
      "herdrmon.svg",
      "Herdrmon-Emerald.json",
      "Herdrmon-Emerald.svg",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("same-name updater sync removes stale package files but preserves injected development files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-install-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(path.join(dst, "nested"), { recursive: true });
    fs.mkdirSync(path.join(dst, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(src, "main.js"), "new");
    fs.writeFileSync(path.join(src, "nested", "asset.txt"), "new asset");
    fs.writeFileSync(path.join(dst, "main.js"), "old");
    fs.writeFileSync(path.join(dst, "stale.js"), "stale");
    fs.writeFileSync(path.join(dst, "gpui-kit.d.ts"), "injected");
    fs.writeFileSync(path.join(dst, ".claude", "local"), "keep");

    syncDir(src, dst);

    assert.equal(fs.readFileSync(path.join(dst, "main.js"), "utf8"), "new");
    assert.equal(fs.readFileSync(path.join(dst, "nested", "asset.txt"), "utf8"), "new asset");
    assert.equal(fs.existsSync(path.join(dst, "stale.js")), false);
    assert.equal(fs.readFileSync(path.join(dst, "gpui-kit.d.ts"), "utf8"), "injected");
    assert.equal(fs.readFileSync(path.join(dst, ".claude", "local"), "utf8"), "keep");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("layout/theme merge updates exact names and leaves neighboring targets untouched", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-merge-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
    fs.writeFileSync(path.join(src, "Herdrmon-Emerald.json"), "{\"new\":true}");
    fs.writeFileSync(path.join(src, "Herdrmon-Emerald.svg"), "<svg>new</svg>");
    fs.writeFileSync(path.join(dst, "Herdrmon-Emerald.json"), "{\"old\":true}");
    fs.writeFileSync(path.join(dst, "Other.json"), "{\"keep\":true}");
    copyMerge(src, dst);
    assert.equal(fs.readFileSync(path.join(dst, "Herdrmon-Emerald.json"), "utf8"), "{\"new\":true}");
    assert.equal(fs.readFileSync(path.join(dst, "Herdrmon-Emerald.svg"), "utf8"), "<svg>new</svg>");
    assert.equal(fs.readFileSync(path.join(dst, "Other.json"), "utf8"), "{\"keep\":true}");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("selected layout copy rejects destination symlinks and leaves external files unchanged", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-selected-link-"));
  try {
    const src = path.join(root, "src");
    const dst = path.join(root, "dst");
    const external = path.join(root, "external.json");
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
    fs.writeFileSync(path.join(src, "herdrmon.json"), "{\"package\":true}");
    fs.writeFileSync(path.join(src, "herdrmon.svg"), "<svg/>");
    fs.writeFileSync(external, "{\"external\":true}");
    if (!symlinkFileOrSkip(t, external, path.join(dst, "herdrmon.json"))) return;

    assert.throws(
      () => copySelectedFiles(src, dst, ["herdrmon.json", "herdrmon.svg"]),
      /unsafe destination symlink/,
    );
    assert.equal(fs.readFileSync(external, "utf8"), "{\"external\":true}");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("syncDir rejects root and nested destination symlinks without changing external files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-sync-link-"));
  try {
    const src = path.join(root, "src");
    const external = path.join(root, "external");
    const linkedRoot = path.join(root, "linked-root");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(src, "nested", "sentinel.txt"), "package");
    fs.writeFileSync(path.join(external, "sentinel.txt"), "external");
    if (!symlinkDirOrSkip(t, external, linkedRoot)) return;

    assert.throws(() => syncDir(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");

    fs.rmSync(linkedRoot);
    fs.mkdirSync(linkedRoot);
    fs.symlinkSync(external, path.join(linkedRoot, "nested"), process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => syncDir(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("copyMerge rejects root and nested destination symlinks without changing external files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-merge-link-"));
  try {
    const src = path.join(root, "src");
    const external = path.join(root, "external");
    const linkedRoot = path.join(root, "linked-root");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(src, "nested", "sentinel.txt"), "package");
    fs.writeFileSync(path.join(external, "sentinel.txt"), "external");
    if (!symlinkDirOrSkip(t, external, linkedRoot)) return;

    assert.throws(() => copyMerge(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");

    fs.rmSync(linkedRoot);
    fs.mkdirSync(linkedRoot);
    fs.symlinkSync(external, path.join(linkedRoot, "nested"), process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => copyMerge(src, linkedRoot), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(external, "sentinel.txt"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("package preflight rejects every operation before an earlier target can be mutated", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdrmon-preflight-link-"));
  try {
    const syncSrc = path.join(root, "sync-src");
    const syncDst = path.join(root, "sync-dst");
    const mergeSrc = path.join(root, "merge-src");
    const external = path.join(root, "external");
    const mergeDst = path.join(root, "merge-dst");
    fs.mkdirSync(syncSrc);
    fs.mkdirSync(syncDst);
    fs.mkdirSync(mergeSrc);
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(syncSrc, "main.js"), "new");
    fs.writeFileSync(path.join(syncDst, "main.js"), "old");
    fs.writeFileSync(path.join(mergeSrc, "layout.json"), "new");
    fs.writeFileSync(path.join(external, "layout.json"), "external");
    if (!symlinkDirOrSkip(t, external, mergeDst)) return;

    assert.throws(() => preflightPackageOperations([
      { mode: "syncDir", src: syncSrc, dst: syncDst },
      { mode: "copyMerge", src: mergeSrc, dst: mergeDst },
    ]), /unsafe destination symlink/);
    assert.equal(fs.readFileSync(path.join(syncDst, "main.js"), "utf8"), "old");
    assert.equal(fs.readFileSync(path.join(external, "layout.json"), "utf8"), "external");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
