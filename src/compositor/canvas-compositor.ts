import { CodeClip, FALLBACK_RENDER_SCALE, type CodeClipOptions, type SceneSurface } from '../clip/code-clip.js';
import type { IFrameClip } from '../clip/frame-clip.js';
import type { ThreeModule, ThreeRenderer } from '../clip/three-layer.js';
import type { RuntimeComposition, RuntimeScene } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime } from '../runtime/deterministic.js';
import { TicktoonError } from '../runtime/errors.js';
import { ResourcePool, type ResourcePoolStats } from '../runtime/resource-pool.js';
import { validateComposition } from '../runtime/validate.js';
import type { VideoFrameSources } from '../runtime/video-frames.js';

export { videoResourceFrameKey } from '../runtime/video-frames.js';
export type { VideoFrameSource, VideoFrameSources } from '../runtime/video-frames.js';

export interface CanvasCompositorOptions extends Omit<CodeClipOptions, 'canvasFactory' | 'videoFrames'> {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  videoSources?: VideoFrameSources;
  resourcePool?: ResourcePool;
}

export interface PrepareOptions {
  /**
   * Also start loading the next scene in the background. Only playback should
   * ask for it: scrubbing across twenty scenes must not arm twenty loads.
   */
  prefetch?: boolean;
}

interface SceneEntry {
  clip: IFrameClip;
  data: RuntimeScene;
  index: number;
}

/**
 * Deterministic scene-sequence compositor. Picture is one ordered list of
 * scenes; sound is a separate event list handled by the mixer. Media adapters
 * provide synchronous decoded frames.
 */
export class CanvasCompositor {
  readonly composition: RuntimeComposition;
  readonly canvas: HTMLCanvasElement;
  /** First frame is drawable: construction finished and the opening scene is prepared. */
  readonly ready: Promise<void>;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly scenes: SceneEntry[] = [];
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private readonly sceneSurface: SceneSurface;
  private threeRenderer: ThreeRenderer | null = null;
  private isReady = false;
  private disposed = false;

  constructor(input: unknown, options: CanvasCompositorOptions = {}) {
    this.composition = validateComposition(input);
    this.pool = options.resourcePool ?? new ResourcePool(options);
    this.ownsPool = options.resourcePool === undefined;
    const factory = options.canvasFactory ?? defaultCanvasFactory;
    this.canvas = factory(this.composition.width, this.composition.height);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create the composition 2D context');
    this.ctx = ctx;
    this.sceneSurface = createSceneSurface(
      factory,
      this.composition.width,
      this.composition.height,
      options.renderScale ?? FALLBACK_RENDER_SCALE,
    );

    try {
      const needsThree = this.composition.scenes.some((scene) => scene.needs.includes('three'));
      if (needsThree) {
        if (!options.three) {
          throw new TicktoonError("A scene declares needs: ['three'] but the host did not inject the THREE module");
        }
        const renderer = new options.three.WebGLRenderer({
          canvas: factory(this.composition.width, this.composition.height),
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        });
        this.threeRenderer = renderer;
        renderer.setPixelRatio(1);
        if (options.three.SRGBColorSpace !== undefined) renderer.outputColorSpace = options.three.SRGBColorSpace;
        renderer.setClearColor(0, 0);
      }

      this.composition.scenes.forEach((data, index) => {
        const clip = new CodeClip(data, {
          ...options,
          canvasFactory: factory,
          videoFrames: options.videoSources ?? {},
          resourcePool: this.pool,
          surface: this.sceneSurface,
          renderScale: options.renderScale ?? FALLBACK_RENDER_SCALE,
          ...(this.threeRenderer ? { renderer: this.threeRenderer } : {}),
        });
        this.scenes.push({ clip, data, index });
      });
    } catch (error) {
      this.dispose();
      throw error;
    }

    // Only the opening scene is prepared up front; later scenes load when reached.
    this.ready = this.prepare(0).then(() => {
      if (this.disposed) throw new TicktoonError('Compositor was disposed during preload');
      this.isReady = true;
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  /**
   * Loads the resources of whichever scene covers `time`. Idempotent per scene
   * and shared across scenes that name the same source, so callers may invoke
   * it on every frame. With `prefetch`, the following scene starts loading too.
   */
  prepare(time: number, options: PrepareOptions = {}): Promise<void> {
    if (this.disposed) return Promise.reject(new TicktoonError('Cannot prepare a disposed compositor'));
    const t = clampTime(time, this.composition.duration);
    const active = this.activeScene(t);
    if (options.prefetch) {
      const next = this.scenes[active.index + 1];
      // A failed prefetch must not surface here; the real scene load reports it.
      if (next && !next.clip.isPrepared) void next.clip.prepare().catch(() => {});
    }
    return active.clip.prepare();
  }

  /** Synchronous readiness check for scrub paths that must not start async work. */
  isPrepared(time: number): boolean {
    if (this.disposed || !this.isReady) return false;
    return this.activeScene(clampTime(time, this.composition.duration)).clip.isPrepared;
  }

  /** Preview and export call this path after their adapters prepare the current video frames. */
  tick(time: number): HTMLCanvasElement {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed compositor');
    if (!this.isReady) throw new TicktoonError('Await compositor.ready before requesting frames');
    const t = clampTime(time, this.composition.duration);
    const active = this.activeScene(t);
    const frame = active.clip.tick(t - active.data.start);

    resetCanvas(this.ctx);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.ctx.drawImage(frame, 0, 0, this.composition.width, this.composition.height);
    return this.canvas;
  }

  inspect(time: number): {
    compositionTime: number;
    sceneId: string;
    sceneIndex: number;
    sceneTime: number;
    sceneDuration: number;
  } {
    if (this.disposed) throw new TicktoonError('Cannot inspect a disposed compositor');
    const t = clampTime(time, this.composition.duration);
    const active = this.activeScene(t);
    return {
      compositionTime: t,
      sceneId: active.data.id,
      sceneIndex: active.index,
      sceneTime: t - active.data.start,
      sceneDuration: active.data.duration,
    };
  }

  /** Read-only resource accounting for diagnostics. */
  resourceStats(): ResourcePoolStats {
    return this.pool.stats();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isReady = false;
    for (const entry of this.scenes) entry.clip.dispose();
    if (this.ownsPool) this.pool.dispose();
    if (this.threeRenderer) {
      this.threeRenderer.dispose();
      this.threeRenderer.forceContextLoss();
      this.threeRenderer.domElement.width = 1;
      this.threeRenderer.domElement.height = 1;
      this.threeRenderer = null;
    }
    this.canvas.width = 1;
    this.canvas.height = 1;
    this.sceneSurface.canvas.width = 1;
    this.sceneSurface.canvas.height = 1;
  }

  private activeScene(time: number): SceneEntry {
    for (let index = 0; index < this.scenes.length; index += 1) {
      const entry = this.scenes[index]!;
      const isFinalFrame = index === this.scenes.length - 1 && time === this.composition.duration;
      if ((time >= entry.data.start && time < entry.data.start + entry.data.duration) || isFinalFrame) return entry;
    }
    throw new TicktoonError(`No active scene at t=${time}`);
  }
}

/**
 * One scratch surface for the whole sequence. A scene repaints every tick and the
 * compositor copies the result out before the next tick, so scenes never need a
 * canvas of their own; `scenes × 18 MB` collapses into a single allocation.
 */
function createSceneSurface(
  factory: CanvasFactory,
  width: number,
  height: number,
  scale: number,
): SceneSurface {
  const canvas = factory(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new TicktoonError('Unable to create the shared scene 2D context');
  return { canvas, ctx };
}
