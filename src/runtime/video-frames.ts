/**
 * Synchronous decoded-frame lookup. Hosts decode asynchronously and publish the
 * frame for the current instant before calling tick, so scene code can read it.
 */
export type VideoFrameSource = (sourceTime: number) => CanvasImageSource | null;
export type VideoFrameSources = Record<string, VideoFrameSource>;

/** Frame-source key for a video declared in a scene's resources. */
export function videoResourceFrameKey(sceneId: string, name: string): string {
  return JSON.stringify(['resource', sceneId, name]);
}
