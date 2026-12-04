// A tiny PNG codec, enough for the decomp's art: decodes indexed (1/2/4/8-bit), grey, RGB and
// RGBA images without interlacing, and encodes 8-bit RGBA. No dependencies: node's zlib only.
import { inflateSync, deflateSync } from "node:zlib";

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// An image is { w, h, data: Uint8Array(w * h * 4) } in RGBA order.
export function decode(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error("not a PNG");
  let off = 8, ihdr, plte, trns;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString("latin1", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") ihdr = { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "PLTE") plte = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const { w, h, depth, color, interlace } = ihdr;
  if (interlace) throw new Error("interlaced PNGs are not supported");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  const bpp = Math.max(1, (channels * depth) >> 3), stride = (w * channels * depth + 7) >> 3;
  const raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride), up = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = up ? up[i] : 0, c = up && i >= bpp ? up[i - bpp] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = v & 255;
    }
  }
  const data = new Uint8Array(w * h * 4);
  const sample = (row, x, k) => {
    if (depth === 8) return px[row * stride + x * channels + k];
    if (depth === 16) return px[row * stride + (x * channels + k) * 2];
    const per = 8 / depth, byte = px[row * stride + Math.floor(x / per)];
    return (byte >> (8 - depth * (1 + (x % per)))) & ((1 << depth) - 1);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (color === 3) {
      const i = sample(y, x, 0);
      data[o] = plte[i * 3]; data[o + 1] = plte[i * 3 + 1]; data[o + 2] = plte[i * 3 + 2];
      data[o + 3] = trns && i < trns.length ? trns[i] : 255;
      data.index ??= new Uint8Array(w * h);
      data.index[y * w + x] = i;
    } else if (color === 0 || color === 4) {
      const g = depth < 8 ? Math.round((sample(y, x, 0) * 255) / ((1 << depth) - 1)) : sample(y, x, 0);
      data[o] = data[o + 1] = data[o + 2] = g; data[o + 3] = color === 4 ? sample(y, x, 1) : 255;
    } else {
      data[o] = sample(y, x, 0); data[o + 1] = sample(y, x, 1); data[o + 2] = sample(y, x, 2);
      data[o + 3] = color === 6 ? sample(y, x, 3) : 255;
    }
  }
  // Indexed images keep their palette indices: the decomp marks transparency as index 0.
  return { w, h, data, index: data.index ?? null };
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, body) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
};

export function encode({ w, h, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- small image helpers ----------------------------------------------------------------------

export const blank = (w, h) => ({ w, h, data: new Uint8Array(w * h * 4) });

export function crop(img, x, y, w, h) {
  const out = blank(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const sx = x + i, sy = y + j;
    if (sx < 0 || sy < 0 || sx >= img.w || sy >= img.h) continue;
    out.data.set(img.data.subarray((sy * img.w + sx) * 4, (sy * img.w + sx) * 4 + 4), (j * w + i) * 4);
  }
  if (img.index) {
    out.index = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const sx = x + i, sy = y + j;
      if (sx >= 0 && sy >= 0 && sx < img.w && sy < img.h) out.index[j * w + i] = img.index[sy * img.w + sx];
    }
  }
  return out;
}

// Nearest-neighbour upscale: Herdr draws images smoothly, so sprites are baked at their screen size.
export function scale(img, k) {
  const out = blank(img.w * k, img.h * k);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const s = (Math.floor(y / k) * img.w + Math.floor(x / k)) * 4;
    out.data.set(img.data.subarray(s, s + 4), (y * out.w + x) * 4);
  }
  return out;
}

export function flipX(img) {
  const out = blank(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const s = (y * img.w + (img.w - 1 - x)) * 4;
    out.data.set(img.data.subarray(s, s + 4), (y * img.w + x) * 4);
  }
  return out;
}

// Palette index 0 is the decomp's transparent colour; RGB keys work for non-indexed art.
export function keyOut(img, rgb) {
  for (let i = 0; i < img.w * img.h; i++) {
    const o = i * 4, d = img.data;
    if (img.index ? img.index[i] === 0 : rgb && d[o] === rgb[0] && d[o + 1] === rgb[1] && d[o + 2] === rgb[2]) d[o + 3] = 0;
  }
  return img;
}

export function whiten(img) {
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3]) img.data.fill(0xf8, i, i + 3);
  }
  return img;
}

export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
    const tx = dx + x, ty = dy + y;
    if (tx < 0 || ty < 0 || tx >= dst.w || ty >= dst.h) continue;
    const s = (y * src.w + x) * 4;
    if (src.data[s + 3] === 0) continue;
    dst.data.set(src.data.subarray(s, s + 4), (ty * dst.w + tx) * 4);
  }
  return dst;
}

// Standard walking sheets mirror left into right. Short sheets may declare their own poses.
export function walkerSheet(img, frameW, frameH, faces, key) {
  const frames = Math.floor(img.w / frameW), mirrors = new Map(), faceCols = {};
  const mirror = (index) => {
    if (!mirrors.has(index)) mirrors.set(index, frames + mirrors.size);
    return mirrors.get(index);
  };
  if (faces) {
    for (const [face, spec] of Object.entries(faces)) {
      const flip = spec?.[0] === "flip", indices = flip ? spec.slice(1) : spec;
      if (!Array.isArray(indices) || !indices.length || indices.length > 3
        || indices.some((i) => !Number.isInteger(i) || i < 0 || i >= frames)) {
        throw new Error(`invalid walker frames for ${key}.${face}`);
      }
      faceCols[face] = flip ? indices.map(mirror) : [...indices];
    }
  } else if (frames >= 9) [2, 7, 8].forEach(mirror);
  const cols = frames + mirrors.size, sheet = blank(frameW * cols, frameH);
  blit(sheet, img, 0, 0);
  for (const [src, dest] of mirrors) blit(sheet, flipX(crop(img, src * frameW, 0, frameW, frameH)), dest * frameW, 0);
  return { sheet, frames, ...(faces ? { cols, faces: faceCols } : {}) };
}

// JASC-PAL text palettes (the decomp's .pal files) → [[r, g, b], ...]
export const readPal = (text) => text.trim().split(/\r?\n/).slice(3).map((l) => l.trim().split(/\s+/).map(Number));

export function recolor(img, pal) {
  for (let i = 0; i < img.w * img.h; i++) {
    const c = pal[img.index[i]] ?? [0, 0, 0], o = i * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2];
  }
  return img;
}
