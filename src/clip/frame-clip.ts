/** Minimal synchronous frame lifecycle; media decoding and editor operations stay outside this contract. */
export interface IFrameClip {
  readonly ready: Promise<void>;
  tick(time: number): HTMLCanvasElement;
  dispose(): void;
}
