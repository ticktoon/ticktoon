import { CodeFilm, type CodeFilmOptions, type FilmAudioSink } from './film/code-film.js';
import type { ThreeModule, ThreeRenderer } from './film/three-layer.js';
import type { RuntimeFilm } from './protocol.js';
import { defaultCanvasFactory, type CanvasFactory } from './runtime/canvas.js';
import { TicktoonError } from './runtime/errors.js';
import { ResourcePool, type ResourcePoolOptions, type ResourcePoolStats } from './runtime/resource-pool.js';
import { validateFilm } from './runtime/validate.js';
import type { VideoFrameSources } from './runtime/video-frames.js';

export interface PlayerOptions extends ResourcePoolOptions {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  videoSources?: VideoFrameSources;
  resourcePool?: ResourcePool;
  audio?: FilmAudioSink;
}

/**
 * One film, one surface, one function.
 *
 * `tick(frame)` paints frame `frame` into `player.canvas` and returns nothing:
 * the surface is this object's, not the frame's, so there is no result to copy
 * out and no second canvas between drawing and encoding.
 */
export class Player {
  readonly film: RuntimeFilm;
  readonly canvas: HTMLCanvasElement;
  /** Resolves when assets are loaded and the first frame is drawable. */
  readonly ready: Promise<void>;

  private readonly inner: CodeFilm;
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private threeRenderer: ThreeRenderer | null = null;
  private disposed = false;

  constructor(input: unknown, options: PlayerOptions = {}) {
    this.film = validateFilm(input);
    this.pool = options.resourcePool ?? new ResourcePool(options);
    this.ownsPool = options.resourcePool === undefined;
    const factory = options.canvasFactory ?? defaultCanvasFactory;

    try {
      if (this.film.needs.includes('three')) {
        if (!options.three) {
          throw new TicktoonError("The film declares needs: ['three'] but the host did not inject the THREE module");
        }
        const renderer = new options.three.WebGLRenderer({
          canvas: factory(this.film.width, this.film.height),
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

      const filmOptions: CodeFilmOptions = {
        canvasFactory: factory,
        videoFrames: options.videoSources ?? {},
        resourcePool: this.pool,
        ...(options.audio ? { audio: options.audio } : {}),
        ...(options.three ? { three: options.three } : {}),
        ...(this.threeRenderer ? { renderer: this.threeRenderer } : {}),
      };
      this.inner = new CodeFilm(this.film, filmOptions);
      this.canvas = this.inner.canvas;
    } catch (error) {
      // Construction failed before a film existed, so clean up only what this
      // constructor created: the pool (when owned) and the WebGL context.
      if (this.ownsPool) this.pool.dispose();
      if (this.threeRenderer) {
        this.threeRenderer.dispose();
        this.threeRenderer.forceContextLoss();
        this.threeRenderer = null;
      }
      throw error;
    }

    this.ready = this.inner.prepare().then(() => {
      if (this.disposed) throw new TicktoonError('Player was disposed during preparation');
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  get fps(): number {
    return this.film.fps;
  }

  get totalFrames(): number {
    return this.film.totalFrames;
  }

  get duration(): number {
    return this.film.duration;
  }

  /** Seconds → frame index. Clamped to the last frame, so a duration endpoint stays valid. */
  frameAt(seconds: number): number {
    if (!Number.isFinite(seconds)) throw new TypeError(`Seconds must be finite, received ${seconds}`);
    const frame = Math.floor(seconds * this.film.fps);
    return Math.min(this.film.totalFrames - 1, Math.max(0, frame));
  }

  /** Frame index → seconds. */
  secondsAt(frame: number): number {
    return frame / this.film.fps;
  }

  /** Loads assets. Idempotent; `ready` already calls it once. */
  prepare(): Promise<void> {
    return this.inner.prepare();
  }

  /** Paints frame `frame` into `canvas`. Synchronous and independent of history. */
  tick(frame: number): void {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed player', { frame });
    this.inner.tick(frame);
  }

  /** Paints the frame covering `seconds`. A thin convenience for scrub paths. */
  tickAt(seconds: number): void {
    this.tick(this.frameAt(seconds));
  }

  get isPrepared(): boolean {
    return this.inner.isPrepared;
  }

  /** Read-only resource accounting for diagnostics. */
  resourceStats(): ResourcePoolStats {
    return this.pool.stats();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.inner.dispose();
    if (this.ownsPool) this.pool.dispose();
    if (this.threeRenderer) {
      this.threeRenderer.dispose();
      this.threeRenderer.forceContextLoss();
      this.threeRenderer.domElement.width = 1;
      this.threeRenderer.domElement.height = 1;
      this.threeRenderer = null;
    }
  }
}
