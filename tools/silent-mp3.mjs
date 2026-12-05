#!/usr/bin/env node
// Writes N seconds of silent MPEG-1 Layer III audio (128 kbps, 44.1 kHz, mono): a soundtrack
// fixture for installer/player checks, with no copyrighted audio.
//
//   node tools/silent-mp3.mjs <out.mp3> [seconds]
import { writeFileSync } from "node:fs";

export function silentMp3(seconds) {
  const frameLen = Math.floor((144 * 128000) / 44100); // 417 bytes, no padding
  const frames = Math.max(1, Math.ceil((seconds * 44100) / 1152));
  const out = Buffer.alloc(frames * frameLen);
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, 0x90, 0xc0], i * frameLen);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("silent-mp3.mjs")) {
  const [out, seconds = "6"] = process.argv.slice(2);
  if (!out) { console.error("usage: node tools/silent-mp3.mjs <out.mp3> [seconds]"); process.exit(2); }
  writeFileSync(out, silentMp3(Number(seconds)));
}
