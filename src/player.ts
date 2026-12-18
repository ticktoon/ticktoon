import { CodeFilm, type CodeFilmOptions, type FilmAudioSink } from './film/code-film.js';
import { AssetPending } from './runtime/asset-pending.js';
import { AssetStream, type AssetStreamOptions, type AssetStreamStats } from './runtime/asset-stream.js';
import type { ThreeModule, ThreeRenderer } from './film/three-layer.js';
import type { ModelParser } from './film/model-manager.js';
import type { RuntimeFilm } from './protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from './runtime/canvas.js';
import { TicktoonError } from './runtime/errors.js';
import { ResourcePool, type ResourcePoolOptions, type ResourcePoolStats } from './runtime/resource-pool.js';
import { validateFilm } from './runtime/validate.js';
import type { VideoFrameProvider } from './runtime/video-frames.js';

export interface PlayerOptions extends ResourcePoolOptions, AssetStreamOptions {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  videoProvider?: VideoFrameProvider;
  modelParser?: ModelParser;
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
  /** Resolves when the film factory and resident fonts are ready; images/data load on demand. */
  readonly ready: Promise<void>;

  private readonly inner: CodeFilm;
  private readonly assets: AssetStream;
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private readonly threeModule: ThreeModule | undefined;
  private readonly factory: CanvasFactory;
  private threeRenderer: ThreeRenderer | null = null;
  private renderQueue: Promise<unknown> = Promise.resolve();
  /** Last fully painted frame, used to keep the surface non-black while a later frame waits on async assets. */
  private lastGoodFrame: HTMLCanvasElement | null = null;
  private disposed = false;

  constructor(input: unknown, options: PlayerOptions = {}) {
    this.film = validateFilm(input);
    this.assets = new AssetStream(options);
    this.pool = options.resourcePool ?? new ResourcePool(options);
    this.ownsPool = options.resourcePool === undefined;
    this.threeModule = options.three;
    this.factory = options.canvasFactory ?? defaultCanvasFactory;
    const factory = this.factory;

    try {
      const filmOptions: CodeFilmOptions = {
        canvasFactory: factory,
        ...(options.videoProvider ? { videoProvider: options.videoProvider } : {}),
        resourcePool: this.pool,
        assetStream: this.assets,
        ...(options.audio ? { audio: options.audio } : {}),
        ...(options.three ? { three: options.three } : {}),
        ensureRenderer: () => this.ensureThreeRenderer(),
        ...(options.modelParser ? { modelParser: options.modelParser } : {}),
      };
      this.inner = new CodeFilm(this.film, filmOptions);
      this.canvas = this.inner.canvas;
    } catch (error) {
      // Construction failed before a film existed, so clean up only what this
      // constructor created: the pool (when owned) and the WebGL context.
      this.assets.dispose();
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

  /**
   * Renders a frame through the asset scheduler. Cache misses load outside the
   * synchronous tick and the same frame is retried. Calls are serialized in
   * invocation order. Resolves to the successful synchronous draw time,
   * excluding resource waits.
   */
  render(frame: number): Promise<number> {
    const result = this.renderQueue.then(() => this.renderWithRetry(frame));
    this.renderQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Seconds-based convenience for scrub and capture paths. */
  renderAt(seconds: number): Promise<number> {
    return this.render(this.frameAt(seconds));
  }

  get isPrepared(): boolean {
    return this.inner.isPrepared;
  }

  /** Read-only resource accounting for diagnostics. */
  resourceStats(): ResourcePoolStats {
    return this.pool.stats();
  }

  /** Coarse GPU/asset-group residency accounting. */
  assetStats(): AssetStreamStats {
    return this.assets.stats();
  }

  private ensureThreeRenderer(): ThreeRenderer {
    if (this.disposed) throw new TicktoonError('Cannot create a Three renderer after Player disposal');
    if (this.threeRenderer) return this.threeRenderer;
    const three = this.threeModule;
    if (!three) throw new TicktoonError('The film uses Three but the host did not inject the THREE module');
    const renderer = new three.WebGLRenderer({
      canvas: this.factory(this.film.width, this.film.height),
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.threeRenderer = renderer;
    renderer.setPixelRatio(1);
    if (three.SRGBColorSpace !== undefined) renderer.outputColorSpace = three.SRGBColorSpace;
    renderer.setClearColor(0, 0);
    return renderer;
  }

  /** Copy the current surface into the retained snapshot canvas. */
  private captureGoodFrame(): void {
    if (this.disposed) return;
    if (!this.lastGoodFrame) {
      this.lastGoodFrame = this.factory(this.film.width, this.film.height);
    }
    const snapshot = this.lastGoodFrame;
    const snapshotCtx = snapshot.getContext('2d');
    const surfaceCtx = this.canvas.getContext('2d');
    if (!snapshotCtx || !surfaceCtx) return;
    resetCanvas(snapshotCtx);
    snapshotCtx.drawImage(this.canvas, 0, 0);
  }

  /** Re-paint the last complete frame so async asset waits never expose a cleared, black surface. */
  private restoreGoodFrame(): void {
    if (this.disposed || !this.lastGoodFrame) return;
    const surfaceCtx = this.canvas.getContext('2d');
    if (!surfaceCtx) return;
    resetCanvas(surfaceCtx);
    surfaceCtx.drawImage(this.lastGoodFrame, 0, 0);
  }

  private async renderWithRetry(frame: number): Promise<number> {
    await this.ready;
    for (;;) {
      const started = performance.now();
      try {
        this.tick(frame);
        this.captureGoodFrame();
        return performance.now() - started;
      } catch (error) {
        if (!(error instanceof AssetPending)) throw error;
        // tick() cleared the surface before the pending asset threw. Show the
        // previous complete frame while decoding, instead of the black canvas.
        this.restoreGoodFrame();
        await error.ready;
        if (this.disposed) throw new TicktoonError('Player was disposed while loading a resource', { frame });
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.lastGoodFrame) {
      this.lastGoodFrame.width = 1;
      this.lastGoodFrame.height = 1;
      this.lastGoodFrame = null;
    }
    this.inner.dispose();
    this.assets.dispose();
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
