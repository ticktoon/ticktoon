import type { CanvasCompositor } from '../src/compositor/canvas-compositor.js';

export interface FrameBenchmarkResult {
  samples: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
  userAgent: string;
  hardwareConcurrency: number;
  heapUsedBytes?: number;
}

/** Opt-in benchmark helper. The caller owns compositor lifecycle and chooses representative times. */
export async function benchmarkFrames(
  compositor: CanvasCompositor,
  times: readonly number[],
  warmupFrames = 2,
): Promise<FrameBenchmarkResult> {
  if (!times.length) throw new Error('Frame benchmark requires at least one timestamp');
  await compositor.ready;
  for (let index = 0; index < warmupFrames; index += 1) compositor.tick(times[index % times.length]!);
  const durations: number[] = [];
  for (const time of times) {
    const started = performance.now();
    compositor.tick(time);
    durations.push(performance.now() - started);
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return {
    samples: times.length,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted.at(-1)!,
    meanMs: durations.reduce((sum, value) => sum + value, 0) / durations.length,
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    ...(heap ? { heapUsedBytes: heap.usedJSHeapSize } : {}),
  };
}

function percentile(sorted: readonly number[], quantile: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * quantile))]!;
}
