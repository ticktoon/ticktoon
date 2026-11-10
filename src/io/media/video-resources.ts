import type { RuntimeComposition } from '../../protocol.js';
import { videoResourceFrameKey } from '../../runtime/video-frames.js';

/**
 * A video resource behaves like a playback window owned by its scene, so hosts
 * can reuse one prefetch and seek schedule regardless of whether the frame is
 * drawn by scene code or composited by the engine.
 */
export interface VideoResourceBinding {
  sceneId: string;
  src: string;
  sourceKey: string;
  /** Composition-absolute window and source offset for this resource. */
  start: number;
  duration: number;
  sourceStart: number;
}

/** Reads the composition rather than live clips, so hosts can build a schedule up front. */
export function videoResourceBindings(composition: RuntimeComposition): VideoResourceBinding[] {
  const bindings: VideoResourceBinding[] = [];
  for (const scene of composition.scenes) {
    for (const resource of scene.resources ?? []) {
      if (resource.type !== 'video') continue;
      bindings.push({
        sceneId: scene.id,
        src: resource.src,
        sourceKey: videoResourceFrameKey(scene.id, resource.name),
        start: scene.start,
        duration: scene.duration,
        sourceStart: resource.start ?? 0,
      });
    }
  }
  return bindings;
}
