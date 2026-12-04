// Frame indices for baked overworld sheets, independent of the renderer.
const TRAINER = { down: [0, 3, 4], up: [1, 5, 6], left: [2, 7, 8], right: [9, 10, 11] };

export const walkerCols = (w) => w.cols ?? (w.frames >= 9 ? w.frames + 3 : w.frames);

// [standing, first animation frame, optional second animation frame]
export function walkerFrames(w, face = "down") {
  const frames = w.faces?.[face] ?? w.faces?.down;
  if (frames?.length) return frames.length >= 3 ? frames : [frames[0], frames[0], frames[1]];
  if (w.frames >= 9) return TRAINER[face] ?? TRAINER.down;
  return [0, 0, w.frames > 1 ? 1 : undefined];
}
