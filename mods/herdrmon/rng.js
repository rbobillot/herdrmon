// Emerald's 32-bit LCG. Time contributes frames; event draws advance the same stream.
const MULT = 0x41C64E6D, ADD = 0x6073;

export const step = (seed) => (Math.imul(seed, MULT) + ADD) >>> 0;

/** Jump n steps by exponentiating the affine transform modulo 2^32. */
export function advance(seed, n) {
  let mult = MULT, add = ADD;
  for (; n > 0; n = Math.floor(n / 2)) {
    if (n % 2 === 1) seed = (Math.imul(seed, mult) + add) >>> 0;
    add = (Math.imul(mult, add) + add) >>> 0;
    mult = Math.imul(mult, mult) >>> 0;
  }
  return seed >>> 0;
}

export function createRng({ now = Date.now, bootAt = now(), seed = 0, fps = 60 } = {}) {
  let highWaterFrame = 0, pos = 0;
  seed >>>= 0;

  function sync(at) {
    const elapsed = Math.floor((at - bootAt) * fps / 1000);
    if (Number.isFinite(elapsed) && elapsed > highWaterFrame) {
      const delta = elapsed - highWaterFrame;
      seed = advance(seed, delta);
      pos += delta;
      highWaterFrame = elapsed;
    }
  }

  function next16() {
    pos++;
    seed = step(seed);
    return seed >>> 16;
  }
  function method1() {
    const frame = pos;
    const lo = next16(), hi = next16();
    return { pid: ((hi << 16) | lo) >>> 0, frame };
  }
  function randInt(n) {
    if (!Number.isInteger(n) || n < 1 || n > 65536) throw new RangeError("randInt expects 1..65536");
    return next16() % n;
  }

  const draws = { next16, method1, randInt };
  function advanceBatch(at = now()) {
    sync(at);
    return draws;
  }
  function snapshot(at = now()) {
    sync(at);
    return { frame: pos, seed };
  }

  return {
    advanceBatch, snapshot,
    frame: (at) => snapshot(at).frame,
    next16: (at) => advanceBatch(at).next16(),
    method1: (at) => advanceBatch(at).method1(),
    randInt: (n, at) => advanceBatch(at).randInt(n),
  };
}
