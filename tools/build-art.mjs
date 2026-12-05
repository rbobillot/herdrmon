#!/usr/bin/env node
// Bakes an edition's art from the game's decompilation into mods/herdrmon/art/<edition>/.
//
//   node tools/build-art.mjs [--edition emerald] [--decomp <path>]
//
// No reusable runtime game art is stored in this repo: art is read from the pret decompilation
// (github.com/pret/pokeemerald), fetched once into .cache/ with a sparse, blob-less clone, then
// cut, recoloured with the game's own palettes and scaled ×4 (nearest neighbour) so Herdr can draw
// it at ×2 and stay sharp on Retina screens. It writes a manifest.json the mod reads.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decode, encode, blank, crop, scale, flipX, keyOut, whiten, blit, readPal, recolor, walkerSheet } from "./lib/png.mjs";
import { compileSceneGeometry } from "../mods/herdrmon/scene-choreography.js";
import { createProgress, shouldReport } from "./lib/progress.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2), opt = (name) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const EDITION = opt("edition") ?? "emerald";
const editionModule = await import(`./editions/${EDITION}.mjs`);
const ed = editionModule.default;
const DECOMP = opt("decomp");
const SRC = DECOMP ?? join(REPO, ".cache", ed.decomp.name);
const MANAGED = !DECOMP;
const OUT = join(REPO, "mods", "herdrmon", "art", EDITION);
const progress = createProgress();
const K = 4; // bake scale: one art pixel = 4 image pixels = 2 logical px on screen

// ---- the decompilation ------------------------------------------------------------------------

function fetchDecomp() {
  const git = (...a) => execFileSync("git", a, { cwd: SRC, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  if (!existsSync(join(SRC, ".git"))) {
    if (!MANAGED) throw new Error(`--decomp is not a git checkout: ${SRC}`);
    rmSync(SRC, { recursive: true, force: true });
    mkdirSync(SRC, { recursive: true });
    progress.step(`fetching ${ed.decomp.url} (sparse, art and map data only)`);
    git("init", "--quiet");
    git("remote", "add", "origin", ed.decomp.url);
  }
  if (MANAGED) {
    const normalize = (url) => String(url).replace(/\.git$/, "").replace(/\/$/, "");
    const remote = git("remote", "get-url", "origin");
    if (normalize(remote) !== normalize(ed.decomp.url)) {
      throw new Error(`managed ${ed.decomp.name} remote mismatch: expected ${ed.decomp.url}, got ${remote}`);
    }
    git(
      "-c", "credential.interactive=never",
      "-c", "core.askPass=herdrmon-no-interactive-askpass",
      "-c", "core.sshCommand=ssh -o BatchMode=yes",
      "fetch", "--depth", "1", "--filter=blob:none", "--no-tags", "origin", ed.decomp.revision,
    );
    const fetched = git("rev-parse", "FETCH_HEAD");
    if (fetched !== ed.decomp.revision) {
      throw new Error(`managed ${ed.decomp.name} fetched revision mismatch: expected ${ed.decomp.revision}, got ${fetched}`);
    }
    const sparseFile = join(SRC, ".git", "info", "sparse-checkout");
    mkdirSync(dirname(sparseFile), { recursive: true });
    writeFileSync(sparseFile, `${ed.decomp.paths.join("\n")}\n`);
    git("config", "core.sparseCheckout", "true");
    git("config", "core.sparseCheckoutCone", "false");
    git("checkout", "--detach", "--force", "FETCH_HEAD");
    const layouts = JSON.parse(readFileSync(join(SRC, "data/layouts/layouts.json"), "utf8")).layouts;
    const mapPaths = ed.sparseMapPaths?.(layouts) ?? [];
    const finalPaths = [...new Set([...ed.decomp.paths, ...mapPaths])];
    writeFileSync(sparseFile, `${finalPaths.join("\n")}\n`);
    git("read-tree", "-mu", "HEAD");
  }
  const revision = git("rev-parse", "HEAD");
  if (MANAGED && revision !== ed.decomp.revision) {
    throw new Error(`managed ${ed.decomp.name} revision mismatch: expected ${ed.decomp.revision}, got ${revision}`);
  }
  const remote = (() => {
    try { return git("remote", "get-url", "origin"); } catch { return null; }
  })();
  progress.info(`art source: ${remote ?? SRC} @ ${revision}${MANAGED ? " (pinned)" : " (trusted --decomp override)"}`);
  return { url: remote ?? SRC, revision, managed: MANAGED };
}

const read = (p) => readFileSync(join(SRC, p));
const text = (p) => readFileSync(join(SRC, p), "utf8");
const png = (p) => decode(read(p));
const pal = (p) => readPal(text(p));
let bakeDir;
const save = (name, img) => { const f = join(bakeDir, name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, encode(img)); return name; };

// ---- towns: real maps, rendered from tilesets, metatiles and block data ----------------------

const WALK_BEHAVIORS = new Set([0, 2, 7, 10, 33, 116, 117, 118, 119, 120]);
// Water remains non-walkable for ordinary placement. Exported ground/water terrain lets scripted
// scenes use deliberate landmarks (including blocked rock) without weakening ordinary placement.
const WATER_BEHAVIORS = new Set([16, 17, 18, 19, 20, 21, 23, 24, 25, 26]);
const SURF_BEHAVIORS = new Set([16, 17, 18, 20, 21]);
const SURF_MIN = 6;
const CARDINALS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NUM_PRIMARY_TILES = 512, NUM_PRIMARY_METATILES = 512, NUM_PRIMARY_PALS = 6;

function* components(tiles) {
  const seen = new Set();
  for (const key of tiles.keys()) {
    if (seen.has(key)) continue;
    const component = [key];
    seen.add(key);
    for (let i = 0; i < component.length; i++) {
      const [x, y] = tiles.get(component[i]);
      for (const [dx, dy] of CARDINALS) {
        const next = `${x + dx},${y + dy}`;
        if (tiles.has(next) && !seen.has(next)) { seen.add(next); component.push(next); }
      }
    }
    yield component;
  }
}

function tilesetDir(symbol) {
  // gTileset_EverGrande → data/tilesets/{primary,secondary}/ever_grande
  const snake = symbol.replace(/^gTileset_/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  for (const kind of ["primary", "secondary"]) if (existsSync(join(SRC, "data/tilesets", kind, snake, "metatiles.bin"))) return `data/tilesets/${kind}/${snake}`;
  throw new Error(`tileset not found: ${symbol} (${snake})`);
}

const tilesets = {};
function tileset(symbol) {
  if (tilesets[symbol]) return tilesets[symbol];
  const dir = tilesetDir(symbol), mt = read(`${dir}/metatiles.bin`), at = read(`${dir}/metatile_attributes.bin`);
  return (tilesets[symbol] = {
    tiles: png(`${dir}/tiles.png`),
    pals: Array.from({ length: 16 }, (_, i) => { const p = `${dir}/palettes/${String(i).padStart(2, "0")}.pal`; return existsSync(join(SRC, p)) ? pal(p) : null; }),
    metatiles: Array.from({ length: mt.length / 16 }, (_, i) => Array.from({ length: 8 }, (_, k) => mt.readUInt16LE(i * 16 + k * 2))),
    behaviors: Array.from({ length: at.length / 2 }, (_, i) => at.readUInt16LE(i * 2) & 0xff),
    layerTypes: Array.from({ length: at.length / 2 }, (_, i) => (at.readUInt16LE(i * 2) >> 12) & 0xf),
  });
}

function drawTile(dst, ts, entry, pals, dx, dy, opaque) {
  const t = entry & 0x3ff, hf = (entry >> 10) & 1, vf = (entry >> 11) & 1, p = pals[(entry >> 12) & 15];
  const sheet = t < NUM_PRIMARY_TILES ? ts.primary.tiles : ts.secondary.tiles, ti = t < NUM_PRIMARY_TILES ? t : t - NUM_PRIMARY_TILES;
  const cols = sheet.w / 8, sx = (ti % cols) * 8, sy = Math.floor(ti / cols) * 8;
  if (!p || sy >= sheet.h) return;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const ci = sheet.index[(sy + (vf ? 7 - y : y)) * sheet.w + sx + (hf ? 7 - x : x)];
    if (ci === 0 && !opaque) continue;
    const c = p[ci], o = ((dy + y) * dst.w + dx + x) * 4;
    dst.data[o] = c[0]; dst.data[o + 1] = c[1]; dst.data[o + 2] = c[2]; dst.data[o + 3] = 255;
  }
}

function bakeMap(entry, layouts, bucket) {
  const l = layouts.find((x) => x.id === entry.layout);
  if (!l) throw new Error(`layout metadata not found: ${entry.layout}`);
  const ts = { primary: tileset(l.primary_tileset), secondary: tileset(l.secondary_tileset) };
  const pals = Array.from({ length: 16 }, (_, i) => (i < NUM_PRIMARY_PALS ? ts.primary.pals[i] : ts.secondary.pals[i]));
  // `crop` keeps one room of a layout built from several (Petalburg Gym stacks seven).
  const [cx, cy, cw, ch] = entry.crop ?? [0, 0, l.width, l.height];
  const blocks = read(l.blockdata_filepath), border = read(l.border_filepath), W = cw, H = ch;
  // Towns sit in a field of border blocks so they fill a wide window. Small activity interiors
  // stay compact: large transparent padding can make their useful pixels disappear in GPUI.
  const padX = entry.padX ?? 12, padY = entry.padY ?? 6, compact = entry.compact === true;
  const TW = compact ? W : Math.max(W + padX * 2, 64);
  const TH = compact ? H : Math.max(H + padY * 2, 28);
  const ox = compact ? 0 : (TW - W) >> 1, oy = compact ? 0 : (TH - H) >> 1;
  const img = blank(TW * 16, TH * 16), rawWalk = new Map(), rawSurf = new Map(), ground = [], water = [];
  for (let ty = 0; ty < TH; ty++) for (let tx = 0; tx < TW; tx++) {
    const mx = tx - ox, my = ty - oy, inside = mx >= 0 && my >= 0 && mx < W && my < H;
    const v = inside ? blocks.readUInt16LE(((my + cy) * l.width + mx + cx) * 2) : border.readUInt16LE((((my & 1) * 2) + (mx & 1)) * 2);
    const id = v & 0x3ff, collision = inside ? (v >> 10) & 3 : 1;
    const set = id < NUM_PRIMARY_METATILES ? ts.primary : ts.secondary, mid = id < NUM_PRIMARY_METATILES ? id : id - NUM_PRIMARY_METATILES;
    const m = set.metatiles[mid];
    if (!m) continue;
    for (let layer = 0; layer < 2; layer++) for (let k = 0; k < 4; k++)
      drawTile(img, ts, m[layer * 4 + k], pals, tx * 16 + (k & 1) * 8, ty * 16 + (k >> 1) * 8, layer === 0);
    // Walkable ground: exclude normal-layer foreground overhangs (roofs, tree tops, signs) unless bridge (120).
    const b = set.behaviors[mid], ltype = set.layerTypes[mid];
    const hasL1 = ((m[4] | m[5] | m[6] | m[7]) & 0x3ff) !== 0;
    if (inside && WATER_BEHAVIORS.has(b)) water.push([tx, ty]);
    else if (inside && (collision !== 0 || !(ltype === 0 && hasL1))) ground.push([tx, ty]);
    if (ed.surfVariants && inside && collision === 0 && SURF_BEHAVIORS.has(b)) rawSurf.set(`${tx},${ty}`, [tx, ty]);
    if (collision === 0 && WALK_BEHAVIORS.has(b) && !(ltype === 0 && hasL1 && b !== 120)) {
      rawWalk.set(`${tx},${ty}`, [tx, ty, b === 2 ? 1 : 0]);
    }
  }
  // Keep only the largest 4-connected walkable component so isolated water/cliff pockets are unreachable.
  // Interiors split by warps (a Gym's rooms) keep the component holding `walkFrom` instead.
  const from = entry.walkFrom && `${ox + entry.walkFrom[0]},${oy + entry.walkFrom[1]}`;
  let best = [];
  for (const comp of components(rawWalk)) {
    if (from ? comp.includes(from) : comp.length > best.length) best = comp;
  }
  if (from && !best.length) throw new Error(`${entry.layout} walkFrom is not walkable: ${entry.walkFrom}`);
  const walk = best.map((k) => rawWalk.get(k));
  if (!walk.length) throw new Error(`${entry.layout} produced an empty walk component`);
  const map = { file: save(`${bucket}/${entry.key}.png`, scale(img, K)), w: TW, h: TH, town: [ox, oy, W, H], walk };
  if (ground.length) map.ground = ground;
  if (water.length) map.water = water;
  if (ed.surfVariants) {
    const walkKeys = new Set(best), surf = [];
    for (const key of walkKeys) rawSurf.delete(key);
    for (const component of components(rawSurf)) {
      if (component.length < SURF_MIN) continue;
      const tiles = component.map((key) => {
        const [x, y] = rawSurf.get(key);
        return [x, y, Number(CARDINALS.some(([dx, dy]) => walkKeys.has(`${x + dx},${y + dy}`)))];
      });
      if (tiles.some(([, , shore]) => shore)) surf.push(...tiles);
    }
    map.surf = surf;
  }
  if (entry.scene) map.scene = compileSceneGeometry(map, entry.scene);
  return map;
}

// ---- object events: overworld trainers and the legendaries --------------------------------------

function objectEventPalettes() {
  // gObjectEventPal_May = INCGFX_U16("…/palettes/may.pal", ".gbapal"); {gObjectEventPal_May, OBJ_EVENT_PAL_TAG_MAY};
  // gObjectEventGraphicsInfo_X = { .paletteTag = OBJ_EVENT_PAL_TAG_MAY, … .images = sPicTable_X };
  // sPicTable_X[] = { overworld_frame(gObjectEventPic_X, …) }; gObjectEventPic_X = INCGFX("…/x.png")
  const gfx = text("src/data/object_events/object_event_graphics.h"), mov = text("src/event_object_movement.c");
  const infos = text("src/data/object_events/object_event_graphics_info.h"), tables = text("src/data/object_events/object_event_pic_tables.h");
  const palFile = {}, tagPal = {}, picFile = {}, tablePic = {}, byPic = {};
  for (const [, sym, f] of gfx.matchAll(/(gObjectEventPal_\w+)\[\]\s*=\s*INC\w+\("([^"]+)\.(?:gbapal|pal)"/g)) palFile[sym] = `${f}.pal`;
  for (const [, sym, tag] of mov.matchAll(/\{\s*(gObjectEventPal_\w+),\s*(OBJ_EVENT_PAL_TAG_\w+)\s*\}/g)) tagPal[tag] ??= palFile[sym];
  for (const [, sym, f] of gfx.matchAll(/(gObjectEventPic_\w+)\[\]\s*=\s*INC\w+\("([^"]+\.png)"/g)) picFile[sym] = f;
  for (const [, table, body] of tables.matchAll(/(sPicTable_\w+)\[\]\s*=\s*\{([^}]*)\}/g)) tablePic[table] = body.match(/gObjectEventPic_\w+/)?.[0];
  for (const [, body] of infos.matchAll(/gObjectEventGraphicsInfo_\w+\s*=\s*\{([^}]*)\}/g)) {
    const tag = body.match(/\.paletteTag\s*=\s*(\w+)/)?.[1], table = body.match(/\.images\s*=\s*(\w+)/)?.[1];
    const file = picFile[tablePic[table]];
    if (file && tagPal[tag]) byPic[file] ??= tagPal[tag];
  }
  return byPic;
}

// A walking sheet is 9 frames: down, up, left standing, then two steps each for down, up, left.
// The mod mirrors the left frames for right, so the baked sheet adds those three frames: 12 in all.
function bakeWalkerImg(key, img, p, frameW = 16, frameH = 32, { faces } = {}) {
  if (p) recolor(img, p), keyOut(img);
  const { sheet, ...geometry } = walkerSheet(img, frameW, frameH, faces, key);
  return { file: save(`walkers/${key}.png`, scale(sheet, K)), fw: frameW, fh: frameH, ...geometry };
}

function bakeWalker(key, file, palOf, frameW = 16, frameH = 32, opts) {
  const img = keyOut(png(file)), p = palOf[file];
  return bakeWalkerImg(key, img, p ? pal(p) : null, frameW, frameH, opts);
}

function playerPalette(cfg, color) {
  if (color === "red") return pal(cfg.palRed);
  const p = pal(cfg.palBase).map((c) => [...c]);
  if (color === "green") {
    p[10] = [106, 213, 88]; p[11] = [65, 164, 52];
    p[12] = [82, 192, 98]; p[13] = [49, 136, 65];
  } else if (color === "blue") {
    p[10] = [123, 205, 255]; p[11] = [65, 148, 205];
    p[12] = [65, 131, 248]; p[13] = [41, 82, 189];
  }
  return p;
}

function bakeShoeOverlay(key, file, [light, dark], frameW = 16, frameH = 32) {
  const src = png(file), overlay = blank(src.w, src.h);
  if (src.index) {
    for (let y = 28; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const idx = src.index[y * src.w + x];
      if (idx === 12 || idx === 13 || (y >= 29 && idx === 10)) {
        const c = idx === 13 ? dark : light, o = (y * src.w + x) * 4;
        overlay.data[o] = c[0]; overlay.data[o + 1] = c[1]; overlay.data[o + 2] = c[2]; overlay.data[o + 3] = 255;
      }
    }
  }
  const n = Math.floor(overlay.w / frameW), sheet = blank(frameW * (n >= 9 ? n + 3 : n), frameH);
  blit(sheet, overlay, 0, 0);
  if (n >= 9) [2, 7, 8].forEach((f, i) => blit(sheet, flipX(crop(overlay, f * frameW, 0, frameW, frameH)), (n + i) * frameW, 0));
  return { file: save(`walkers/${key}.png`, scale(sheet, K)), fw: frameW, fh: frameH, frames: n };
}

// ---- Pokémon: party icons (2 frames) and battle sprites ----------------------------------------

function iconPalettes() {
  const src = text("src/pokemon_icon.c"), start = src.indexOf("gMonIconPaletteIndices"), out = {};
  for (const [, sp, i] of src.slice(start).matchAll(/\[SPECIES_(\w+)\]\s*=\s*(\d+)/g)) out[sp.toLowerCase()] ??= Number(i);
  return out;
}

function shinyIconPal(iconPal, normalPal, shinyPal, front) {
  const freq = new Float64Array(normalPal.length);
  let opaque = 0;
  if (front.index) {
    for (let i = 0; i < front.index.length; i++) {
      const idx = front.index[i];
      if (idx > 0) { freq[idx]++; opaque++; }
    }
  }
  const total = Math.max(1, opaque);
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return iconPal.map((c, i) => {
    if (i === 0) return c;
    let best = -1, bestScore = Infinity, rawD = Infinity;
    for (let k = 1; k < normalPal.length; k++) {
      const d = dist2(c, normalPal[k]);
      const f = freq[k] / total;
      // Prefer body colors that actually appear often on the sprite when breaking close ties.
      const score = d - Math.min(4500, f * 25000);
      if (score < bestScore) { bestScore = score; best = k; rawD = d; }
    }
    if (best > 0 && rawD <= 14000 && shinyPal[best] && dist2(normalPal[best], shinyPal[best]) > 0) {
      return shinyPal[best];
    }
    return c;
  });
}

function bakeIconSheet(img) {
  const fw = img.w, fh = Math.floor(img.h / 2);
  const sheet = blank(fw * 2, fh * 2);
  blit(sheet, img, 0, 0);
  blit(sheet, flipX(crop(img, 0, 0, fw, fh)), fw, 0);
  blit(sheet, flipX(crop(img, 0, fh, fw, fh)), fw, fh);
  return scale(sheet, K);
}

function bakeMon(name, iconPal) {
  const dir = `graphics/pokemon/${name}`, out = {};
  const iconFile = existsSync(join(SRC, `${dir}/icon.png`)) ? `${dir}/icon.png` : `${dir}/a/icon.png`;
  const iconP = pal(`graphics/pokemon/icon_palettes/icon_palette_${iconPal[name] ?? 0}.pal`);
  const icon = png(iconFile);
  recolor(icon, iconP);
  out.icon = save(`mons/${name}-icon.png`, bakeIconSheet(keyOut(icon)));
  out.iconCols = 2;
  const first = whiten(crop(icon, 0, 0, 32, 32));
  const white = blank(64, 32);
  blit(white, first, 0, 0);
  blit(white, flipX(first), 32, 0);
  out.iconWhite = save(`mons/${name}-icon-white.png`, scale(white, K));
  const frontDir = existsSync(join(SRC, `${dir}/normal/normal.pal`)) ? `${dir}/normal` : existsSync(join(SRC, `${dir}/a/front.png`)) ? `${dir}/a` : dir;
  const palFile = existsSync(join(SRC, `${frontDir}/normal.pal`)) ? `${frontDir}/normal.pal` : `${dir}/normal.pal`;
  const shinyPalFile = existsSync(join(SRC, `${frontDir}/shiny.pal`)) ? `${frontDir}/shiny.pal` : `${dir}/shiny.pal`;
  const normalP = pal(palFile);
  const frontSrc = existsSync(join(SRC, `${frontDir}/anim_front.png`)) ? `${frontDir}/anim_front.png` : `${frontDir}/front.png`;
  const front = png(frontSrc);
  recolor(front, normalP);
  out.front = save(`mons/${name}-front.png`, scale(keyOut(crop(front, 0, 0, 64, 64)), K));
  if (existsSync(join(SRC, shinyPalFile))) {
    const shinyP = pal(shinyPalFile);
    const shinyIcon = png(iconFile);
    recolor(shinyIcon, shinyIconPal(iconP, normalP, shinyP, front));
    out.iconShiny = save(`mons/${name}-icon-shiny.png`, bakeIconSheet(keyOut(shinyIcon)));
    const shinyFront = png(frontSrc);
    recolor(shinyFront, shinyP);
    out.frontShiny = save(`mons/${name}-front-shiny.png`, scale(keyOut(crop(shinyFront, 0, 0, 64, 64)), K));
  }
  return out;
}

// ---- interface: text window frames, emotes, field effects -------------------------------------

// A frame tile sheet is 3×3 tiles of 8 px: corners, edges and the fill. The mod has no 9-slice, so
// corners are cut out and the edges are repeated into long strips it crops to length.
function bakeFrame(n) {
  const img = keyOut(png(`graphics/text_window/${n}.png`)), t = (i, j) => crop(img, i * 8, j * 8, 8, 8), LEN = 256;
  const strip = (tile, horizontal) => {
    const s = blank(horizontal ? LEN * 8 : 8, horizontal ? 8 : LEN * 8);
    for (let i = 0; i < LEN; i++) blit(s, tile, horizontal ? i * 8 : 0, horizontal ? 0 : i * 8);
    return scale(s, K);
  };
  const part = (name, im) => save(`frames/${n}/${name}.png`, im);
  return {
    tl: part("tl", scale(t(0, 0), K)), tr: part("tr", scale(t(2, 0), K)), bl: part("bl", scale(t(0, 2), K)), br: part("br", scale(t(2, 2), K)),
    top: part("top", strip(t(1, 0), true)), bottom: part("bottom", strip(t(1, 2), true)),
    left: part("left", strip(t(0, 1), false)), right: part("right", strip(t(2, 1), false)),
    fill: (() => { const c = t(1, 1).data; return `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`; })(),
  };
}

function bakeEffect(key, file, frameW) {
  const img = keyOut(png(file));
  if (["water_surfacing", "ripple"].includes(key) && (img.w !== 80 || img.h !== 16)) {
    throw new Error(`expected a five-frame water effect: ${file}`);
  }
  return { file: save(`effects/${key}.png`, scale(img, K)), fw: frameW ?? img.h, fh: img.h, frames: Math.floor(img.w / (frameW ?? img.h)) };
}

function bakeSurfBlob({ file, faces }) {
  const img = keyOut(png(file));
  if (img.w !== 96 || img.h !== 32) throw new Error(`expected a three-frame Surf blob: ${file}`);
  const { sheet, ...geometry } = walkerSheet(img, 32, 32, faces, "surf_blob");
  return { file: save("effects/surf_blob.png", scale(sheet, K)), fw: 32, fh: 32, ...geometry };
}

function bakeBall(key, file, { w, h }) {
  const img = keyOut(png(file));
  if (img.w !== w || img.h !== 3 * h) throw new Error(`expected a vertical three-frame ball strip: ${file}`);
  const sheet = blank(3 * w, h);
  for (let i = 0; i < 3; i++) blit(sheet, crop(img, 0, i * h, w, h), i * w, 0);
  return save(`balls/${key}.png`, scale(sheet, K));
}

function bakeBallOpen(file, { w, h }) {
  const img = keyOut(png(file));
  if (img.w !== w || img.h !== h
    || !img.data.some((value, i) => i % 4 === 3 && value === 0)
    || !img.data.some((value, i) => i % 4 === 3 && value > 0)) {
    throw new Error(`expected a single transparent ball flash frame: ${file}`);
  }
  return { file: save("effects/ball_open.png", scale(img, K)), fw: w, fh: h, frames: 1 };
}

// Bag screen art: item icons are 24×24 4bpp sheets recoloured with their own palettes; the Bag
// is a vertical strip of 64×64 frames (closed, then one per pocket).
function bakeItem(key, [icon, palette]) {
  const img = png(icon);
  if (img.w !== 24 || img.h !== 24) throw new Error(`expected a 24×24 item icon: ${icon}`);
  recolor(img, pal(palette));
  keyOut(img);
  return save(`items/${key}.png`, scale(img, K));
}

function bakeBag({ sheet, pal: palette, frame }) {
  const img = png(sheet);
  if (img.w !== frame || img.h % frame !== 0 || img.h / frame < 6) throw new Error(`expected a vertical strip of ${frame}px Bag frames: ${sheet}`);
  recolor(img, pal(palette));
  keyOut(img);
  return { file: save("bag/bag.png", scale(img, K)), fw: frame, fh: frame, frames: img.h / frame };
}

// A PC Box wallpaper is a 20×18 tilemap over `frame.png`'s first tiles followed by `bg.png`'s (the
// pattern inside the box), coloured by palette 1 (`frame.png`) and 2 (`bg.png`); 0 is blank.
function plte(file) {
  const buf = read(file);
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off);
    if (buf.toString("latin1", off + 4, off + 8) === "PLTE") {
      const body = buf.subarray(off + 8, off + 8 + len);
      return Array.from({ length: len / 3 }, (_, i) => [body[i * 3], body[i * 3 + 1], body[i * 3 + 2]]);
    }
    off += 12 + len;
  }
  throw new Error(`no palette: ${file}`);
}

function bakeWallpaper(dir, name, [frameTiles, bgTiles]) {
  const frame = png(`${dir}/${name}/frame.png`), bg = png(`${dir}/${name}/bg.png`), map = read(`${dir}/${name}/tilemap.bin`);
  const W = 20, H = 18;
  if (map.length !== W * H * 2 || !frame.index || !bg.index) throw new Error(`unexpected wallpaper data: ${name}`);
  const tiles = (img) => Array.from({ length: (img.w / 8) * (img.h / 8) }, (_, t) => {
    const tx = (t % (img.w / 8)) * 8, ty = Math.floor(t / (img.w / 8)) * 8;
    return (x, y) => img.index[(ty + y) * img.w + tx + x];
  });
  const entries = Array.from({ length: W * H }, (_, i) => map.readUInt16LE(i * 2));
  const set = [...tiles(frame).slice(0, frameTiles ?? undefined), ...tiles(bg).slice(0, bgTiles ?? undefined)];
  if (entries.some((e) => (e & 0x3ff) >= set.length)) throw new Error(`wallpaper tilemap exceeds its tiles: ${name}`);
  const pals = [null, plte(`${dir}/${name}/frame.png`), plte(`${dir}/${name}/bg.png`)];
  const img = blank(W * 8, H * 8);
  entries.forEach((e, i) => {
    const tile = set[e & 0x3ff], p = pals[e >> 12], hf = (e >> 10) & 1, vf = (e >> 11) & 1;
    if (!tile || !p) return;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const c = p[tile(hf ? 7 - x : x, vf ? 7 - y : y)], o = ((Math.floor(i / W) * 8 + y) * img.w + (i % W) * 8 + x) * 4;
      if (!c) throw new Error(`wallpaper colour out of range: ${name}`);
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
  });
  return { file: save(`pc/${name}.png`, scale(img, K)), w: img.w, h: img.h };
}

function bakePc({ dir, wallpapers, hand }) {
  const cursor = png(hand.sheet);
  if (cursor.w !== hand.frame || cursor.h % hand.frame !== 0) throw new Error(`expected a vertical strip of ${hand.frame}px hands: ${hand.sheet}`);
  keyOut(cursor);
  return {
    wallpapers: Object.fromEntries(Object.entries(wallpapers).map(([name, counts]) => [name, bakeWallpaper(dir, name, counts)])),
    hand: { file: save("pc/hand.png", scale(cursor, K)), fw: hand.frame, fh: hand.frame, frames: cursor.h / hand.frame },
  };
}

// ---- main --------------------------------------------------------------------------------------

function bake(source) {
  const layouts = JSON.parse(text("data/layouts/layouts.json")).layouts.filter((l) => l.id);
  const waterWild = ed.surfVariants
    ? editionModule.readWaterWild(JSON.parse(text(ed.surfVariants.encounters))) : null;
  const manifest = { edition: EDITION, source, scale: K, walkVer: 3, sceneVer: 5, towns: {}, locations: {}, walkers: {}, mons: {}, frames: {}, effects: {} };
  if (ed.surfVariants) manifest.surfVer = 1;
  if (ed.items) {
    manifest.itemVer = 1;
    manifest.items = Object.fromEntries(Object.entries(ed.items).map(([key, source]) => [key, bakeItem(key, source)]));
    manifest.bag = bakeBag(ed.bag);
  }
  if (ed.pc) {
    manifest.pcVer = 1;
    manifest.pc = bakePc(ed.pc);
  }
  if (ed.balls) {
    manifest.ballVer = 1;
    manifest.ballFrame = ed.ballFrame;
    manifest.balls = Object.fromEntries(Object.entries(ed.balls).map(([key, file]) => [key, bakeBall(key, file, ed.ballFrame)]));
    manifest.effects.ball_open = bakeBallOpen(ed.ballOpen, ed.ballFrame);
  }

  for (const [bucket, entries] of [["towns", ed.towns], ["locations", ed.locations ?? []]]) {
    for (const [i, entry] of entries.entries()) {
      const pool = waterWild?.get(editionModule.encounterMapOf(entry));
      if (!pool && ed.surfVariants?.pools?.[bucket]?.includes(entry.key)) {
        throw new Error(`missing water encounters for ${bucket}.${entry.key}`);
      }
      const map = { name: entry.name, ...bakeMap(entry, layouts, bucket) };
      if (pool) map.waterWild = pool;
      manifest[bucket][entry.key] = map;
      progress.step(bucket, i + 1, entries.length);
    }
  }
  editionModule.assertRequiredMapWalks?.(manifest, ed);

  const palOf = objectEventPalettes();
  for (const [key, file] of Object.entries(ed.walkers)) {
    if (ed.surfVariants && /^swimmer_[mf]$/.test(key)) {
      const img = keyOut(png(file));
      if (img.w !== 144 || img.h !== 32 || !palOf[file]) throw new Error(`invalid swimmer art or palette: ${file}`);
      manifest.walkers[key] = bakeWalkerImg(key, img, pal(palOf[file]));
    } else manifest.walkers[key] = bakeWalker(key, file, palOf);
  }
  for (const [key, [file, fw, fh, opts]] of Object.entries(ed.bigWalkers)) manifest.walkers[key] = bakeWalker(key, file, palOf, fw, fh, opts);
  for (const [who, cfg] of Object.entries(ed.playerVariants ?? {})) {
    for (const color of ["red", "green", "blue"]) {
      const p = playerPalette(cfg, color);
      manifest.walkers[`${who}_${color}`] = bakeWalkerImg(`${who}_${color}`, keyOut(png(cfg.walk)), p);
      manifest.walkers[`${who}_run_${color}`] = bakeWalkerImg(`${who}_run_${color}`, keyOut(png(cfg.run)), p);
      if (ed.surfVariants) {
        const key = `${who}_surf_${color}`, img = keyOut(png(cfg.surf));
        if (img.w !== 192 || img.h !== 32) throw new Error(`expected a six-frame Surf rider: ${cfg.surf}`);
        manifest.walkers[key] = bakeWalkerImg(key, img, p, 32, 32, { faces: ed.surfVariants.faces });
      }
    }
    for (const [type, pair] of Object.entries(ed.shoePalettes ?? {})) {
      manifest.walkers[`${who}_shoes_${type}`] = bakeShoeOverlay(`${who}_shoes_${type}`, cfg.walk, pair);
      manifest.walkers[`${who}_run_shoes_${type}`] = bakeShoeOverlay(`${who}_run_shoes_${type}`, cfg.run, pair);
    }
  }
  progress.step("overworld sprites", Object.keys(manifest.walkers).length);

  const iconPal = iconPalettes();
  const species = ed.species();
  for (const [i, name] of species.entries()) {
    manifest.mons[name] = bakeMon(name, iconPal);
    if (shouldReport(i + 1, species.length, 50)) progress.step("Pokémon", i + 1, species.length);
  }
  for (const [map, pool] of waterWild ?? []) {
    for (const { species } of pool.slots) {
      if (!Object.hasOwn(manifest.mons, species)) throw new Error(`missing water encounter sprite for ${map}: ${species}`);
    }
  }

  for (let n = 1; n <= 20; n++) manifest.frames[n] = bakeFrame(n);
  for (const [key, [file, fw]] of Object.entries(ed.effects)) manifest.effects[key] = bakeEffect(key, file, fw);
  if (ed.surfVariants) manifest.effects.surf_blob = bakeSurfBlob(ed.surfVariants.blob);
  progress.step(`20 window frames, ${Object.keys(manifest.effects).length} effects`);

  writeFileSync(join(bakeDir, "manifest.json"), JSON.stringify(manifest));
  // The mod imports the manifest as a module (mods can't import JSON).
  writeFileSync(join(bakeDir, "manifest.js"), `export default ${JSON.stringify(manifest)};\n`);
}

const source = fetchDecomp();
mkdirSync(dirname(OUT), { recursive: true });
const stage = mkdtempSync(`${OUT}.build-`), previous = join(stage, "previous");
bakeDir = join(stage, "art");
let keepPrevious = false;
try {
  // Read and validate all inputs before replacing a usable bake, including trusted sparse overrides.
  bake(source);
  if (existsSync(OUT)) renameSync(OUT, previous);
  try {
    renameSync(bakeDir, OUT);
  } catch (error) {
    if (existsSync(previous)) {
      keepPrevious = true;
      renameSync(previous, OUT);
      keepPrevious = false;
    }
    throw error;
  }
} finally {
  if (!keepPrevious) rmSync(stage, { recursive: true, force: true });
}
progress.info(`→ ${OUT}`);
