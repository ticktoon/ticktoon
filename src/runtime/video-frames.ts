/**
 * Synchronous decoded-frame lookup. Hosts decode asynchronously and publish the
 * frame for the current instant before calling tick, so film code can read it.
 */
export type VideoFrameSource = (sourceTime: number) => CanvasImageSource | null;
export type VideoFrameSources = Record<string, VideoFrameSource>;

/**
 * Frame-source key for a video declared in the film's resources.
 *
 * A film is the only scope there is, so the name alone identifies the source;
 * two declarations of one name are rejected when resources are validated.
 */
export function videoResourceFrameKey(name: string): string {
  return JSON.stringify(['resource', name]);
}
