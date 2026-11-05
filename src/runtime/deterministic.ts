/** Linear congruential generator kept identical to the legacy deterministic sequence. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time)) throw new TypeError(`Frame time must be finite, received ${time}`);
  return Math.min(duration, Math.max(0, time));
}
