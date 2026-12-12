import type { Cue, RuntimeScene } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime, createSeededRng } from '../runtime/deterministic.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { ResourceStore, type ResourceStoreOptions } from '../runtime/resources.js';
import { ResourcePool } from '../runtime/resource-pool.js';
import { videoResourceFrameKey, type VideoFrameSources } from '../runtime/video-frames.js';
import {
  createThreeLayer,
  type ThreeLayer,
  type ThreeLayerOptions,
  type ThreeModule,
  type ThreeRenderer,
} from './three-layer.js';
import type { IFrameClip } from './frame-clip.js';

/**
 * Scratch-canvas supersampling factor used when the host specifies none.
 *
 * Deliberately 1: a host that does not think about scale gets exactly the
 * logical coordinates it drew, with no hidden magnification and no surprise
 * memory bill. Quality is an explicit host decision — the preview host passes 1,
 * the export host passes the largest factor its pixel budget allows (see
 * `exportRenderScale`). This constant is a fallback, not a tuning knob.
 */
export const FALLBACK_RENDER_SCALE = 1;

export interface CodeSceneApi {
  readonly t: number;
  readonly d: number;
  readonly W: number;
  readonly H: number;
  readonly cues: readonly Cue[];
  readonly seed: number;
  rng(): () => number;
  img(name: string): CanvasImageSource | null;
  /** Raw bytes of a data resource, fetched once at prepare time; the engine never parses them. */
  data(name: string): Uint8Array | null;
  /**
   * Decoded frame of a video resource at the current scene time, or null while
   * the host has not published it yet. The scene decides placement, crop, and masking.
   */
  video(name: string): CanvasImageSource | null;
  /** Offscreen 2D surface in scene coordinates. Build once in setup, reuse every frame. */
  canvas(width: number, height: number): SceneCanvas;
  /** Host-injected Three module, undefined unless the scene declares needs: ['three']. */
  readonly THREE: ThreeModule | undefined;
  /**
   * The composition's WebGL renderer, undefined unless the scene declares
   * needs: ['three']. One renderer serves every 3D layer and every scene of the
   * composition, so a property assigned here stays assigned afterwards: tone
   * mapping, shadows and pixel ratio are shared, not per-scene.
   */
  readonly renderer: ThreeRenderer | undefined;
  /** Creates a 3D layer composited at its own rect and camera. Setup only. */
  three(options?: ThreeLayerOptions): ThreeLayer;
}

/**
 * An offscreen drawing surface expressed in the scene's own coordinates.
 *
 * The backing canvas is allocated at the scene pixel scale so text and vector
 * art stay as sharp as the main surface, but that scale never reaches scene
 * code: `ctx` is pre-transformed, `width`/`height` are the logical numbers the
 * caller asked for, and `blit()` is the only supported way back.
 */
export interface SceneCanvas {
  /** Native canvas for texture upload; its pixel size is the logical size times the scene scale. */
  readonly canvas: HTMLCanvasElement;
  /** Scene-space context; already transformed, draw with logical coordinates. */
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  /** Composites this surface into `target` at the logical size, keeping pixels 1:1. */
  blit(target: CanvasRenderingContext2D, x: number, y: number): void;
}

/** Setup returns a draw function to become two-phase; returning nothing keeps per-frame mode. */
type SceneRun = (ctx: CanvasRenderingContext2D, api: CodeSceneApi) => unknown;

/**
 * The 2D surface a scene paints its frame into.
 *
 * Every tick repaints from scratch (determinism forbids cross-frame history), and
 * the compositor copies the result out immediately, so a single surface can serve
 * the whole sequence. Sharing it turns per-scene memory from `scenes × pixelSize`
 * into one allocation, which is what a twenty-scene composition needs.
 */
export interface SceneSurface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
}

export interface CodeClipOptions extends ResourceStoreOptions {
  renderScale?: number;
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  renderer?: ThreeRenderer;
  /** Host-owned decoded frames, keyed by videoResourceFrameKey(). */
  videoFrames?: VideoFrameSources;
  /** Composition-wide cache; a clip that omits it gets a private pool. */
  resourcePool?: ResourcePool;
  /** Compositor-owned scratch surface; a clip that omits it allocates a canvas of its own. */
  surface?: SceneSurface;
}

/**
 * A Canvas-only deterministic scene clip. Construction compiles the scene code;
 * call prepare() to load resources and run setup, then tick() is synchronous.
 */
export class CodeClip implements IFrameClip {
  readonly id: string;
  readonly meta: { width: number; height: number; duration: number };
  /** Compilation is synchronous, so this only marks the clip as constructible. */
  readonly ready: Promise<void> = Promise.resolve();
  readonly canvas: HTMLCanvasElement;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly data: RuntimeScene;
  private readonly renderScale: number;
  private readonly canvasFactory: CanvasFactory;
  private readonly ownsCanvas: boolean;
  private readonly run: SceneRun;
  private draw: SceneRun;
  private readonly resources: ResourceStore;
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private readonly cues: readonly Cue[];
  private readonly three: ThreeModule | undefined;
  private readonly renderer: ThreeRenderer | undefined;
  private readonly videoFrames: VideoFrameSources;
  private readonly layers: ThreeLayer[] = [];
  private preparing: Promise<void> | null = null;
  private inSetup = true;
  private prepared = false;
  private disposed = false;

  constructor(data: RuntimeScene, options: CodeClipOptions = {}) {
    this.data = data;
    this.id = data.id;
    this.renderScale = options.renderScale ?? FALLBACK_RENDER_SCALE;
    if (!Number.isFinite(this.renderScale) || this.renderScale <= 0) {
      throw new TicktoonError(`Invalid renderScale: ${this.renderScale}`, this.context());
    }
    this.meta = { width: data.width, height: data.height, duration: data.duration };
    this.three = options.three;
    this.renderer = options.renderer;
    this.videoFrames = options.videoFrames ?? {};

    this.canvasFactory = options.canvasFactory ?? defaultCanvasFactory;
    const width = Math.max(1, Math.round(data.width * this.renderScale));
    const height = Math.max(1, Math.round(data.height * this.renderScale));
    if (options.surface) {
      // Shared surfaces are created once at the composition size. A mismatch means
      // the host paired the surface with a different renderScale or canvas size.
      if (options.surface.canvas.width !== width || options.surface.canvas.height !== height) {
        throw new TicktoonError(
          `Shared surface is ${options.surface.canvas.width}×${options.surface.canvas.height}, scene ${data.id} needs ${width}×${height}`,
          this.context(),
        );
      }
      this.canvas = options.surface.canvas;
      this.ctx = options.surface.ctx;
      this.ownsCanvas = false;
    } else {
      this.canvas = this.canvasFactory(width, height);
      const ownContext = this.canvas.getContext('2d', { alpha: true });
      if (!ownContext) throw new TicktoonError('Unable to create a 2D canvas context', this.context());
      this.ctx = ownContext;
      this.ownsCanvas = true;
    }

    try {
      // Scene code is trusted authoring input. Restrictive CSP must allow this explicit host capability.
      this.run = new Function('ctx', 'api', data.code) as SceneRun;
    } catch (error) {
      throw asTicktoonError(error, 'Scene code compilation failed', this.context());
    }
    this.draw = this.run;

    this.ownsPool = options.resourcePool === undefined;
    this.pool = options.resourcePool ?? new ResourcePool(options);
    this.resources = new ResourceStore(this.pool, data.id);
    try {
      this.resources.declare(data.resources);
    } catch (error) {
      throw asTicktoonError(error, 'Resource declaration failed', this.context());
    }
    this.cues = Object.freeze(data.cues.map((cue) => Object.freeze({
      ...cue,
      chars: Object.freeze(cue.chars.map((char) => Object.freeze({ ...char }))),
    })));
  }

  /** True once resources are loaded and setup has run; tick() is valid after this. */
  get isPrepared(): boolean {
    return this.prepared;
  }

  /**
   * Loads this scene's resources (shared with any scene naming the same source)
   * and runs setup once. Idempotent; safe to call again after it resolved.
   */
  prepare(): Promise<void> {
    if (this.prepared) return Promise.resolve();
    if (this.preparing) return this.preparing;
    if (this.disposed) return Promise.reject(new TicktoonError('Cannot prepare a disposed clip', this.context()));
    this.preparing = this.resources.acquire().then(() => {
      if (this.disposed) throw new TicktoonError('Clip was disposed during preparation', this.context());
      this.enter();
      this.prepared = true;
      this.preparing = null;
    }).catch((error) => {
      this.preparing = null;
      throw error;
    });
    return this.preparing;
  }

  /** Synchronously draws any scene-local time without depending on prior frames. */
  tick(time: number): HTMLCanvasElement {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed clip', this.context(time));
    if (!this.prepared) {
      throw new TicktoonError('Await clip.prepare() before requesting frames', this.context(time));
    }
    const t = clampTime(time, this.data.duration);
    // A fresh frozen API and random generator make scene-local mutation frame-independent.
    const api = this.api(t);

    resetCanvas(this.ctx);
    const scaleX = this.canvas.width / this.data.width;
    const scaleY = this.canvas.height / this.data.height;
    this.ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    if (this.data.background !== 'transparent') {
      this.ctx.fillStyle = this.data.background;
      this.ctx.fillRect(0, 0, this.data.width, this.data.height);
    }

    this.ctx.save();
    try {
      const result = this.draw(this.ctx, api);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        throw new Error('Scene frame returned a Promise; tick(t) must remain synchronous');
      }
    } catch (error) {
      throw asTicktoonError(error, 'Scene frame evaluation failed', this.context(t));
    } finally {
      this.ctx.restore();
    }
    return this.canvas;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.prepared = false;
    for (const layer of this.layers) layer.dispose();
    this.layers.length = 0;
    this.resources.dispose();
    if (this.ownsPool) this.pool.dispose();
    if (this.ownsCanvas) {
      this.canvas.width = 1;
      this.canvas.height = 1;
    }
  }

  /** Runs the scene body once so it can build persistent state, including 3D layers. */
  private enter(): void {
    let result: unknown;
    try {
      result = this.run(this.ctx, this.api(0));
    } catch (error) {
      throw asTicktoonError(error, 'Scene setup failed', this.context(0));
    }
    if (typeof result === 'function') this.draw = result as SceneRun;
    this.inSetup = false;
    resetCanvas(this.ctx);
  }

  private api(t: number): CodeSceneApi {
    const api: CodeSceneApi = {
      t,
      d: this.data.duration,
      W: this.data.width,
      H: this.data.height,
      cues: this.cues,
      seed: this.data.seed,
      rng: () => createSeededRng(this.data.seed),
      img: (name: string) => this.resources.image(name),
      data: (name: string) => this.resources.data(name),
      video: (name: string) => this.videoFrame(name, t),
      canvas: (width: number, height: number) => this.createCanvas(width, height),
      THREE: this.three,
      renderer: this.renderer,
      three: (options?: ThreeLayerOptions) => this.createLayer(options),
    };
    return Object.freeze(api);
  }

  /**
   * Allocates at the scene pixel scale and hands back a scene-space view of it.
   *
   * Callers pass the numbers they would use on the main canvas, so the render
   * scale stays entirely inside the engine. Compositing through `blit()` keeps
   * the extra pixels instead of resampling them away.
   */
  private createCanvas(width: number, height: number): SceneCanvas {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const pixelWidth = Math.max(1, Math.round(w * this.renderScale));
    const pixelHeight = Math.max(1, Math.round(h * this.renderScale));
    const canvas = this.canvasFactory(pixelWidth, pixelHeight);
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create an offscreen 2D context', this.context());
    ctx.setTransform(pixelWidth / w, 0, 0, pixelHeight / h, 0, 0);
    return Object.freeze({
      canvas,
      ctx,
      width: w,
      height: h,
      blit(target: CanvasRenderingContext2D, x: number, y: number): void {
        target.drawImage(canvas, x, y, w, h);
      },
    });
  }

  /** Returns null instead of throwing so a late-published frame never breaks a tick. */
  private videoFrame(name: string, t: number): CanvasImageSource | null {
    const ref = this.resources.video(name);
    if (!ref) return null;
    const source = this.videoFrames[videoResourceFrameKey(this.id, name)];
    if (!source) return null;
    try {
      return source(ref.start + t);
    } catch (error) {
      throw asTicktoonError(error, 'Video resource frame read failed', {
        ...this.context(t),
        resourceId: name,
      });
    }
  }

  private createLayer(options: ThreeLayerOptions = {}): ThreeLayer {
    if (!this.inSetup) {
      throw new TicktoonError(
        'three() builds a persistent layer, so it may only run in setup; return (ctx, api) => {} from the scene body',
        this.context(),
      );
    }
    if (!this.three || !this.renderer) {
      throw new TicktoonError("Scene calls three() but the scene does not declare needs: ['three']", this.context());
    }
    const layer = createThreeLayer({
      three: this.three,
      renderer: this.renderer,
      width: this.data.width,
      height: this.data.height,
      sceneId: this.id,
    }, options);
    this.layers.push(layer);
    return layer;
  }

  private context(time?: number) {
    return {
      sceneId: this.id,
      ...(time !== undefined ? { time } : {}),
    };
  }
}
