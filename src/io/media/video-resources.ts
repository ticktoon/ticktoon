import type { RuntimeFilm } from '../../protocol.js';
import { videoResourceFrameKey } from '../../runtime/video-frames.js';

/**
 * A video resource is a playback window over the whole film, so hosts can reuse
 * one prefetch and seek schedule regardless of when film code draws the frame.
 */
export interface VideoResourceBinding {
  /** Resource name, as film code reads it through api.video(name). */
  name: string;
  src: string;
  sourceKey: string;
  /** Start in seconds from the first frame. Always 0: a film has no sub-parts. */
  start: number;
  duration: number;
  sourceStart: number;
}

/** Reads the film rather than live state, so hosts can build a schedule up front. */
export function videoResourceBindings(film: RuntimeFilm): VideoResourceBinding[] {
  const bindings: VideoResourceBinding[] = [];
  for (const resource of film.resources ?? []) {
    if (resource.type !== 'video') continue;
    bindings.push({
      name: resource.name,
      src: resource.src,
      sourceKey: videoResourceFrameKey(resource.name),
      start: 0,
      duration: film.duration,
      sourceStart: resource.start ?? 0,
    });
  }
  return bindings;
}
