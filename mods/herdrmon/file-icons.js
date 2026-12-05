// What a file looks like in the Bag: the item (a TM tinted by the file's type, a TM Case for a
// folder) and the mark on its corner (the language's or tool's logo on its brand colour).
// Pure, no Herdr imports, so release tests can load it.
//
// Logos: Simple Icons v16.36.0 (CC0 1.0), in icons/brands/ (see icons/brands/README.md).

// TM type per extension: the disc's colour.
const TM_TYPES = Object.freeze({
  js: "electric", mjs: "electric", cjs: "electric", ts: "electric", tsx: "electric", jsx: "electric", mts: "electric", cts: "electric",
  py: "water", ipynb: "water", rs: "steel", go: "ice", rb: "rock", java: "dragon", kt: "dragon", kts: "dragon", swift: "fire",
  c: "fighting", h: "fighting", cpp: "fighting", cc: "fighting", cxx: "fighting", hpp: "fighting", hh: "fighting", cs: "fighting",
  css: "fire", scss: "fire", sass: "fire", html: "fire", htm: "fire", svelte: "fire", vue: "grass",
  json: "psychic", jsonc: "psychic", yaml: "psychic", yml: "psychic", toml: "psychic", lock: "dark",
  md: "normal", mdx: "normal", txt: "normal", sh: "ground", bash: "ground", zsh: "ground", sql: "poison",
  png: "grass", jpg: "grass", jpeg: "grass", gif: "grass", svg: "grass", webp: "grass", wav: "flying", mp3: "flying", mp4: "ghost",
});

// Brand colour per logo (Simple Icons' own hex).
export const BRANDS = Object.freeze({
  typescript: "3178C6", javascript: "F7DF1E", react: "61DAFB", json: "000000", markdown: "000000", python: "3776AB",
  jupyter: "F37626", rust: "000000", go: "00ADD8", ruby: "CC342D", openjdk: "000000", kotlin: "7F52FF", swift: "F05138",
  c: "A8B9CC", cplusplus: "00599C", dotnet: "512BD4", css: "663399", sass: "CC6699", html5: "E34F26", vuedotjs: "4FC08D",
  svelte: "FF3E00", yaml: "CB171E", toml: "9C4121", gnubash: "4EAA25", svg: "FFB13B", php: "777BB4", lua: "000080",
  dart: "0175C2", elixir: "8847B9", haskell: "5D4F85", zig: "F7A41D", terraform: "844FBA", graphql: "E10098", scala: "DC322F",
  perl: "0073A1", r: "276DC3", julia: "9558B2", clojure: "5881D8", erlang: "A90533", ocaml: "EC6813", latex: "008080",
  godotengine: "478CBF", docker: "2496ED", git: "F03C2E", npm: "CB3837", yarn: "2C8EBB", prettier: "F7B93E", eslint: "4B32C3",
  vite: "9135FF", deno: "000000", bun: "000000", gradle: "02303A", editorconfig: "FEFEFE", nodedotjs: "5FA04E",
});

const BY_EXT = Object.freeze({
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "react",
  json: "json", jsonc: "json", md: "markdown", mdx: "markdown", py: "python", ipynb: "jupyter",
  rs: "rust", go: "go", rb: "ruby", java: "openjdk", kt: "kotlin", kts: "kotlin", swift: "swift",
  c: "c", h: "c", cpp: "cplusplus", cc: "cplusplus", cxx: "cplusplus", hpp: "cplusplus", hh: "cplusplus", cs: "dotnet",
  css: "css", scss: "sass", sass: "sass", html: "html5", htm: "html5", vue: "vuedotjs", svelte: "svelte",
  yaml: "yaml", yml: "yaml", toml: "toml", sh: "gnubash", bash: "gnubash", zsh: "gnubash", svg: "svg",
  php: "php", lua: "lua", dart: "dart", ex: "elixir", exs: "elixir", hs: "haskell", zig: "zig", tf: "terraform",
  graphql: "graphql", gql: "graphql", scala: "scala", pl: "perl", r: "r", jl: "julia", clj: "clojure", erl: "erlang",
  ml: "ocaml", tex: "latex", gd: "godotengine", gradle: "gradle",
});

// Whole names first: a tool's own files wear its logo, not their extension's.
const BY_NAME = Object.freeze({
  dockerfile: "docker", "docker-compose.yml": "docker", "docker-compose.yaml": "docker", "compose.yml": "docker", "compose.yaml": "docker",
  ".gitignore": "git", ".gitattributes": "git", ".gitmodules": "git",
  "package.json": "npm", "package-lock.json": "npm", ".npmrc": "npm", "yarn.lock": "yarn", ".yarnrc.yml": "yarn",
  "cargo.toml": "rust", "cargo.lock": "rust", "go.mod": "go", "go.sum": "go", gemfile: "ruby", "gemfile.lock": "ruby",
  "deno.json": "deno", "deno.jsonc": "deno", "bun.lockb": "bun", "bun.lock": "bun", ".editorconfig": "editorconfig",
  ".nvmrc": "nodedotjs", ".node-version": "nodedotjs", "build.gradle": "gradle", "settings.gradle": "gradle",
});
const BY_PREFIX = Object.freeze([[".prettierrc", "prettier"], ["prettier.config.", "prettier"], [".eslintrc", "eslint"],
  ["eslint.config.", "eslint"], ["vite.config.", "vite"], ["dockerfile.", "docker"]]);

const extOf = (name) => {
  const base = String(name ?? "").toLowerCase();
  return base.includes(".") ? base.split(".").pop() : "";
};

export function fileItem(name, dir) {
  return dir ? "tm_case" : `tm_${TM_TYPES[extOf(name)] ?? "normal"}`;
}

/** The corner mark: { glyph: "folder" | "file" } or { brand, hex, ink } with a readable glyph colour. */
export function fileBadge(name, dir) {
  if (dir) return { glyph: "folder" };
  const lower = String(name ?? "").toLowerCase();
  const brand = BY_NAME[lower] ?? BY_PREFIX.find(([prefix]) => lower.startsWith(prefix))?.[1] ?? BY_EXT[extOf(lower)];
  if (!brand || !BRANDS[brand]) return { glyph: "file" };
  const hex = BRANDS[brand], [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  // Relative luminance: dark glyphs on light brands (JavaScript, C, EditorConfig), light on the rest.
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
  return { brand, hex: `#${hex}`, ink: light ? "#202020" : "#ffffff" };
}
