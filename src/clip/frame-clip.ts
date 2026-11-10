/** Minimal synchronous frame lifecycle; media decoding and editor operations stay outside this contract. */
export interface IFrameClip {
  /** Resolves when the clip is constructible, not when its resources are loaded. */
  readonly ready: Promise<void>;
  /** True once prepare() resolved; tick() is only valid after that. */
  readonly isPrepared: boolean;
  /** Loads resources and runs one-time setup. Must settle before tick(). */
  prepare(): Promise<void>;
  tick(time: number): HTMLCanvasElement;
  dispose(): void;
}
