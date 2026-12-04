// Native Windows has neither POSIX mkdir -p nor find -maxdepth.
// Only called with paths under the local Herdr hook store, never terminal text.
const fs = require("node:fs");
const path = require("node:path");
const [action, ...paths] = process.argv.slice(2);
if (action === "mkdir") {
  for (const dir of paths) fs.mkdirSync(dir, { recursive: true });
} else if (action === "list") {
  const files = [];
  function scan(dir, depth) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".json")) files.push(file);
      else if (depth && entry.isDirectory()) scan(file, depth - 1);
    }
  }
  scan(paths[0], 1);
  process.stdout.write(JSON.stringify(files));
} else if (action === "remove") {
  fs.rmSync(paths[0], { force: true });
} else {
  process.exitCode = 2;
}
