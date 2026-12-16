/**
 * Host-owned asynchronous video decoding behind a synchronous tick.
 *
 * `frame()` must return a ready decoded frame for the exact source time or
 * null. On a miss, `load()` starts fetch/seek/decode outside tick and resolves
 * only after `frame()` can return the requested image. Source times are integer
 * microseconds derived from the explicit `api.video(name, sourceTime)` argument.
 */
export interface VideoFrameProvider {
  frame(src: string, sourceTimeUs: number): CanvasImageSource | null;
  load(src: string, sourceTimeUs: number): Promise<void>;
  /** Optional: evict after a complete frame, never between attempts of that frame. */
  endFrame?(): void;
}
