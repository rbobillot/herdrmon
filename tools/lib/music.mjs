// Pure helpers for parsing YouTube-chapter timestamp files, matching per-track audio files
// against a tracklist, and reading afinfo durations.

export const AUDIO_EXTS = new Set([".mp3", ".m4a", ".wav", ".aiff", ".aif", ".flac", ".aac", ".caf"]);

export function parseTimestamp(s) {
  const m = String(s ?? "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2]), c = m[3] != null ? Number(m[3]) : null;
  const frac = m[4] ? Number(`0.${m[4]}`) : 0;
  if (c != null) {
    if (b >= 60 || c >= 60) return null;
    return a * 3600 + b * 60 + c + frac;
  }
  if (b >= 60) return null;
  return a * 60 + b + frac;
}

/**
 * Parse a YouTube-chapter timestamps file into `[[seconds, name], ...]`.
 * Accepts `0:00 Title`, `1:23:45 - Title`, `1. 0:00 Title`, `[0:00] Title`, or `Title 0:00`.
 */
export function parseTracksFile(text) {
  const out = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    let m = line.match(/^(?:\d+[.)]\s*)?[\[(]?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)[\])]?\s*[-–—:|]*\s*(.+)$/);
    let sec = m ? parseTimestamp(m[1]) : null;
    let name = m ? m[2].trim() : "";
    if (sec == null) {
      m = line.match(/^(.+?)\s*[-–—:|]*\s*[\[(]?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)[\])]?$/);
      if (m) {
        sec = parseTimestamp(m[2]);
        name = m[1].trim();
      }
    }
    if (sec == null || !name) continue;
    out.push([sec, name]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

export function normalizeTrackName(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function leadingNumber(stem) {
  const m = String(stem ?? "").trim().match(/^(?:track[\s._-]*)?[\[(]?0*(\d{1,3})[\])]?(?=$|[\s._):\-–—])/i);
  return m ? Number(m[1]) : null;
}

function stripLeadingNumber(stem) {
  return String(stem ?? "").trim().replace(/^(?:track[\s._-]*)?[\[(]?0*\d{1,3}[\])]?[\s._):\-–—]*/i, "");
}

function tokensOf(s) {
  return new Set(normalizeTrackName(s).split(/\s+/).filter(Boolean));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Match audio filenames in a folder against `trackEntries` (`[[n, name], ...]` or `[[sec, name], ...]`).
 * Strict leading track numbers first, then exact normalized names, then unambiguous fuzzy token matches.
 * Never guesses on ambiguous fuzzy ties: leaves them in `unmatchedTracks` / `unmatchedFiles`.
 */
export function matchTrackFiles(files, trackEntries) {
  const tracks = trackEntries.map((entry, i) => ({
    n: i + 1,
    name: String(entry[1] ?? entry),
  }));
  const byNum = new Map(tracks.map((t) => [t.n, t]));
  const items = files.map((file) => {
    const base = file.split(/[\\/]/).pop();
    const stem = base.replace(/\.[^.]+$/, "");
    return {
      file,
      base,
      stem,
      num: leadingNumber(stem),
      norm: normalizeTrackName(stripLeadingNumber(stem) || stem),
      rawNorm: normalizeTrackName(stem),
    };
  });

  const matched = new Map(); // track.n -> { n, name, file, base, how }
  const usedFiles = new Set();

  // Pass 1: strict leading numbers (1..tracks.length)
  for (const it of items) {
    if (it.num == null) continue;
    const t = byNum.get(it.num);
    if (!t || matched.has(t.n)) continue;
    matched.set(t.n, { n: t.n, name: t.name, file: it.file, base: it.base, how: "number" });
    usedFiles.add(it.file);
  }

  // Pass 2: exact normalized name match
  const remTracks = () => tracks.filter((t) => !matched.has(t.n));
  const remItems = () => items.filter((it) => !usedFiles.has(it.file));
  for (const t of remTracks()) {
    const tn = normalizeTrackName(t.name);
    if (!tn) continue;
    const hits = remItems().filter((it) => it.norm === tn || it.rawNorm === tn);
    if (hits.length === 1) {
      matched.set(t.n, { n: t.n, name: t.name, file: hits[0].file, base: hits[0].base, how: "exact" });
      usedFiles.add(hits[0].file);
    }
  }

  // Pass 3: unambiguous fuzzy token overlap
  const openTracks = remTracks();
  const openItems = remItems();
  const candidates = [];
  for (const t of openTracks) {
    const tt = tokensOf(t.name);
    if (!tt.size) continue;
    const scored = [];
    for (const it of openItems) {
      const ft = tokensOf(stripLeadingNumber(it.stem) || it.stem);
      const score = jaccard(tt, ft);
      if (score >= 0.6) scored.push({ it, score });
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length === 1 || (scored.length > 1 && scored[0].score - scored[1].score >= 0.15)) {
      candidates.push({ t, it: scored[0].it, score: scored[0].score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const claimedFiles = new Set();
  for (const c of candidates) {
    if (matched.has(c.t.n) || usedFiles.has(c.it.file) || claimedFiles.has(c.it.file)) continue;
    // Only commit if no other candidate had the same score for that file
    const fileTies = candidates.filter((o) => o.it.file === c.it.file && o.score === c.score);
    if (fileTies.length > 1) continue;
    matched.set(c.t.n, { n: c.t.n, name: c.t.name, file: c.it.file, base: c.it.base, how: "fuzzy" });
    usedFiles.add(c.it.file);
    claimedFiles.add(c.it.file);
  }

  return {
    matched: tracks.filter((t) => matched.has(t.n)).map((t) => matched.get(t.n)),
    unmatchedTracks: tracks.filter((t) => !matched.has(t.n)),
    unmatchedFiles: items.filter((it) => !usedFiles.has(it.file)).map((it) => it.base),
  };
}

export function parseAfinfoDuration(text) {
  const m = String(text ?? "").match(/estimated duration:\s*([0-9]+(?:\.[0-9]+)?)\s*sec/i);
  return m ? Number(m[1]) : null;
}

function readFloat80BE(buf, off) {
  const exp = ((buf[off] & 0x7f) << 8) | buf[off + 1];
  const hi = buf.readUInt32BE(off + 2);
  const lo = buf.readUInt32BE(off + 6);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  const sign = buf[off] & 0x80 ? -1 : 1;
  const mant = hi * 2 ** 32 + lo;
  return sign * mant * 2 ** (exp - 16383 - 63);
}

/** Pure-JS fallback duration reader for WAV, AIFF, and FLAC headers (no external binaries). */
export function probeHeaderDuration(buf, ext) {
  const e = String(ext ?? "").toLowerCase();
  if (!buf || buf.length < 16) return null;
  if (e === ".wav" && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    let off = 12, byteRate = 0, dataSize = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString("ascii", off, off + 4);
      const sz = buf.readUInt32LE(off + 4);
      if (id === "fmt " && off + 20 <= buf.length) byteRate = buf.readUInt32LE(off + 16);
      else if (id === "data") dataSize = sz;
      off += 8 + sz + (sz & 1);
    }
    return byteRate > 0 && dataSize > 0 ? dataSize / byteRate : null;
  }
  if ((e === ".aiff" || e === ".aif") && buf.toString("ascii", 0, 4) === "FORM") {
    let off = 12;
    while (off + 8 <= buf.length) {
      const id = buf.toString("ascii", off, off + 4);
      const sz = buf.readUInt32BE(off + 4);
      if (id === "COMM" && off + 26 <= buf.length) {
        const frames = buf.readUInt32BE(off + 10);
        const rate = readFloat80BE(buf, off + 16);
        return rate > 0 && frames > 0 ? frames / rate : null;
      }
      off += 8 + sz + (sz & 1);
    }
  }
  if (e === ".flac" && buf.toString("ascii", 0, 4) === "fLaC") {
    let off = 4;
    while (off + 4 <= buf.length) {
      const hdr = buf[off];
      const last = (hdr & 0x80) !== 0;
      const type = hdr & 0x7f;
      const sz = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
      if (type === 0 && off + 4 + 18 <= buf.length) {
        const b = off + 4;
        const sr = (buf[b + 10] << 12) | (buf[b + 11] << 4) | (buf[b + 12] >> 4);
        const totalSamples = (buf[b + 12] & 0x0f) * 2 ** 32 + buf.readUInt32BE(b + 13);
        return sr > 0 && totalSamples > 0 ? totalSamples / sr : null;
      }
      off += 4 + sz;
      if (last) break;
    }
  }
  return null;
}
