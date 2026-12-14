import type { Cue, RuntimeFilm } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { AssetPending } from '../runtime/asset-pending.js';
import type { AssetStream } from '../runtime/asset-stream.js';
import { ModelManager, type ModelOptions, type ModelParser } from './model-manager.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { ResourceStore, type ResourceStoreOptions } from '../runtime/resources.js';
import { ResourcePool } from '../runtime/resource-pool.js';
import type { VideoFrameProvider } from '../runtime/video-frames.js';
import {
  createThreeLayer,
  type ThreeLayer,
  type ThreeLayerOptions,
  type ThreeModule,
  type ThreeRenderer,
} from './three-layer.js';

/**
 * Where a film writes its sound effects.
 *
 * The engine owns the block boundary — one block per frame — and calls
 * `beginBlock` before the frame's code runs. The host owns synthesis: it reads
 * its music and narration tracks for `[frame × blockSize, (frame+1) × blockSize)`
 * and synthesizes whatever `sfx()` recorded. A dry run passes a sink that only
 * counts events, which is how asset prefetch learns what a frame needs.
 */
export interface FilmAudioSink {
  /**
   * Called before each frame attempt. Starting a block discards SFX recorded
   * by an earlier failed attempt of the same frame, so a load-and-retry does
   * not duplicate sound effects.
   */
  beginBlock(frame: number): void;
  /** Records a sound effect at the current frame. No cross-block state may be implied. */
  sfx(type: string, params?: Readonly<Record<string, unknown>>): void;
}

export interface FilmApi {
  /** Absolute frame number, the same value tick(frame) received. */
  readonly frame: number;
  /** Seconds: `frame / fps`. */
  readonly t: number;
  readonly fps: number;
  /** Film duration in seconds. */
  readonly d: number;
  /** Film width and height in logical pixels; the context is pre-transformed to these. */
  readonly W: number;
  readonly H: number;
  readonly cues: readonly Cue[];
  readonly seed: number;
  /**
   * A deterministic Math.random: no arguments, returns [0, 1) each call.
   *
   * Every call advances a per-frame cursor, so successive calls give different
   * values, just like Math.random. The cursor is reset at the start of each
   * frame and the values come from hash(seed, cursor), never from the wall clock
   * or a global sequence. So the nth call in a frame always returns the same
   * number — stars stay put across frames, and a frame replays identically
   * during seek, retry and export.
   *
   * The nth call is the identity: call order is the only thing that decides a
   * value. For motion over time use api.t with sin/cos; `random` is for fixed
   * traits (positions, hues, offsets, phases).
   */
  random(): number;
  /** Ready image. A cache miss starts a load and interrupts the frame; authors do not handle readiness. */
  image(name: string): CanvasImageSource;
  /** Raw bytes of a data resource; the engine never parses them. Cache misses behave like image(). */
  data(name: string): Uint8Array;
  /** Decoded frame at an explicit source time in seconds. Misses load and retry like image/data. */
  video(name: string, sourceTime: number): CanvasImageSource;
  /** Offscreen 2D surface in film coordinates. Cached by size and reused across frames. */
  canvas(width: number, height: number): FilmCanvas;
  /** One-line managed model component. The source is loaded as raw data and parsed by the host adapter. */
  model(src: string, options?: ModelOptions): void;
  /** Host-injected Three module, undefined when the host did not provide one. */
  readonly THREE: ThreeModule | undefined;
  /** Lazily created shared WebGL renderer; accessing it initializes Three. */
  readonly renderer: ThreeRenderer | undefined;
  /**
   * A 3D layer composited at its own rect and camera, created once and reused.
   *
   * `key` is the layer's identity across frames: the first call with a key builds
   * it, later calls return the same object. Keys are required because a layer
   * outlives a frame, and call order is not a safe identity once frame code branches.
   */
  three(key: string, options?: ThreeLayerOptions): ThreeLayer;
}

/** An offscreen drawing surface expressed in film coordinates, reused across frames. */
export interface FilmCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  /** Composites this surface into `target` at the logical size, keeping pixels 1:1. */
  blit(target: CanvasRenderingContext2D, x: number, y: number): void;
}

/** The compiled film factory: evaluated once, then returns the single frame function. */
type FilmFactory = (
  ctx: CanvasRenderingContext2D,
  api: FilmApi,
  audio: FilmAudioSink,
) => FilmTick;

/** The film's entry function. Its only explicit input is the absolute frame number. */
type FilmTick = (frame: number) => unknown;

export interface CodeFilmOptions extends ResourceStoreOptions {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  /** Player-owned lazy WebGLRenderer factory. */
  ensureRenderer?: () => ThreeRenderer;
  /** Host decoder and frame cache for on-demand video reads. */
  videoProvider?: VideoFrameProvider;
  /** Sharing a pool lets two players reuse decoded assets; a film that omits it gets its own. */
  resourcePool?: ResourcePool;
  /** Where sound effects go. Absent means the film writes none. */
  audio?: FilmAudioSink;
  /** Internal coarse group residency policy owned by Player. */
  assetStream?: AssetStream;
  /** Custom GLB/model parser; defaults to an injected THREE.GLTFLoader. */
  modelParser?: ModelParser;
}

/** A sink that swallows effects, for dry runs and hosts that render no sound. */
export const silentAudioSink: FilmAudioSink = {
  beginBlock() {},
  sfx() {},
};

/**
 * A Canvas-only deterministic film. Construction compiles the film factory;
 * prepare() loads resident fonts and evaluates that factory once to obtain
 * tick(frame). Images and data load on demand. Later ticks are synchronous and
 * paint into this film's own surface.
 *
 * There is no per-scene setup or frame-owned closure. Top-level declarations
 * are film-wide constants and device handles; all motion comes from the global
 * frame number and the stable context's frame getters.
 */
export class CodeFilm {
  readonly film: RuntimeFilm;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;

  private readonly factory: FilmFactory;
  private readonly api: FilmApi;
  private readonly canvasFactory: CanvasFactory;
  private readonly resources: ResourceStore;
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private readonly cues: readonly Cue[];
  private readonly threeModule: ThreeModule | undefined;
  private readonly ensureRenderer: (() => ThreeRenderer) | undefined;
  private renderer: ThreeRenderer | undefined;
  private readonly videoProvider: VideoFrameProvider | undefined;
  private readonly assetStream: AssetStream | undefined;
  private readonly models: ModelManager | undefined;
  private readonly audio: FilmAudioSink;
  private readonly filmAudio: FilmAudioSink;
  private readonly pendingSfx: Array<{ type: string; params?: Readonly<Record<string, unknown>> }> = [];
  private readonly canvases = new Map<string, FilmCanvas>();
  private readonly layers = new Map<string, ThreeLayer>();
  private run: FilmTick | null = null;
  private currentFrame: number | null = null;
  /** Per-frame random cursor: reset on each tick, advanced by every random() call. */
  private randomCursor = 0;
  private preparing: Promise<void> | null = null;
  private prepared = false;
  private disposed = false;

  constructor(film: RuntimeFilm, options: CodeFilmOptions = {}) {
    this.film = film;
    this.threeModule = options.three;
    this.ensureRenderer = options.ensureRenderer;
    this.videoProvider = options.videoProvider;
    this.assetStream = options.assetStream;
    this.models = this.assetStream ? new ModelManager({
      three: options.three,
      loadData: (src) => this.resources.loadDataSource(src),
      createLayer: (key, layerOptions) => this.layer(key, layerOptions),
      releaseLayer: (key) => this.releaseLayer(key),
    }, this.assetStream, options.modelParser) : undefined;
    this.audio = options.audio ?? silentAudioSink;
    this.filmAudio = {
      beginBlock() {},
      sfx: (type, params) => {
        if (this.currentFrame === null) {
          throw new TicktoonError('audio.sfx is only available inside tick(frame)');
        }
        this.pendingSfx.push(params === undefined ? { type } : { type, params });
      },
    };

    this.canvasFactory = options.canvasFactory ?? defaultCanvasFactory;
    const width = Math.max(1, Math.round(film.width));
    const height = Math.max(1, Math.round(film.height));
    this.canvas = this.canvasFactory(width, height);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create a 2D canvas context');
    this.ctx = ctx;

    try {
      // Film code is trusted authoring input. Restrictive CSP must allow this explicit host capability.
      // The body is a factory: top-level declarations evaluate once in instantiate(), and `tick` is returned.
      this.factory = new Function('ctx', 'api', 'audio', `${film.code}\nreturn tick;`) as FilmFactory;
    } catch (error) {
      throw asTicktoonError(error, 'Film code compilation failed');
    }

    this.ownsPool = options.resourcePool === undefined;
    this.pool = options.resourcePool ?? new ResourcePool(options);
    this.resources = new ResourceStore(this.pool);
    try {
      this.resources.declare(film.resources);
    } catch (error) {
      throw asTicktoonError(error, 'Resource declaration failed');
    }
    this.cues = Object.freeze(film.cues.map((cue) => Object.freeze({
      ...cue,
      chars: Object.freeze(cue.chars.map((char) => Object.freeze({ ...char }))),
    })));
    this.api = this.createApi();
  }

  /** True once resident fonts and the frame factory are ready. */
  get isPrepared(): boolean {
    return this.prepared;
  }

  /** Loads resident fonts and evaluates the factory once. Idempotent. */
  prepare(): Promise<void> {
    if (this.prepared) return Promise.resolve();
    if (this.preparing) return this.preparing;
    if (this.disposed) return Promise.reject(new TicktoonError('Cannot prepare a disposed film'));
    this.preparing = this.resources.prepare().then(() => {
      if (this.disposed) throw new TicktoonError('Film was disposed during preparation');
      this.instantiate();
      this.prepared = true;
      this.preparing = null;
    }).catch((error) => {
      this.preparing = null;
      throw error;
    });
    return this.preparing;
  }

  /**
   * Paints frame `frame` into this film's surface. Synchronous and stateless:
   * everything it reads is either an argument, a resource, or the sink.
   */
  tick(frame: number): void {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed film', { frame });
    const run = this.run;
    if (!this.prepared || !run) {
      throw new TicktoonError('Await film.prepare() before requesting frames', { frame });
    }
    const last = this.film.totalFrames - 1;
    if (!Number.isFinite(frame) || !Number.isInteger(frame)) {
      throw new TicktoonError(`Frame must be an integer, received ${String(frame)}`);
    }
    if (frame < 0 || frame > last) {
      throw new TicktoonError(`Frame ${frame} is outside [0, ${last}]`);
    }
    const { ctx, film } = this;
    const t = frame / film.fps;

    this.currentFrame = frame;
    // Reset on every attempt, including AssetPending retries, so the nth
    // random() call in a frame is always the same value.
    this.randomCursor = 0;
    try {
      resetCanvas(ctx);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (film.background !== 'transparent') {
        ctx.fillStyle = film.background;
        ctx.fillRect(0, 0, film.width, film.height);
      }

      this.pendingSfx.length = 0;
      this.audio.beginBlock(frame);
      ctx.save();
      try {
        const result = run(frame);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          throw new Error('tick(frame) returned a Promise; it must remain synchronous');
        }
        this.resources.endFrame();
        this.videoProvider?.endFrame?.();
        this.assetStream?.endFrame();
        this.flushSfx();
      } catch (error) {
        throw asTicktoonError(error, 'Frame evaluation failed', { frame, time: t });
      } finally {
        ctx.restore();
      }
    } finally {
      this.currentFrame = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.prepared = false;
    for (const layer of this.layers.values()) layer.dispose();
    this.layers.clear();
    for (const surface of this.canvases.values()) {
      surface.canvas.width = 1;
      surface.canvas.height = 1;
    }
    this.canvases.clear();
    this.pendingSfx.length = 0;
    this.run = null;
    this.currentFrame = null;
    this.resources.dispose();
    if (this.ownsPool) this.pool.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  /** Commits only the successful attempt's sound effects to the host sink. */
  private flushSfx(): void {
    const events = this.pendingSfx.splice(0);
    for (const event of events) this.audio.sfx(event.type, event.params);
  }

  /** Evaluates the factory once, after resident fonts are ready. */
  private instantiate(): void {
    try {
      const run = this.factory(this.ctx, this.api, this.filmAudio);
      if (typeof run !== 'function') {
        throw new Error('Film code must declare a function tick(frame)');
      }
      this.run = run;
      // Compile materials while the host is still in its explicit ready/loading
      // phase. Layers created lazily inside tick are compiled on first draw.
      if (this.renderer) {
        for (const layer of this.layers.values()) this.renderer.compile(layer.scene, layer.camera);
      }
    } catch (error) {
      throw asTicktoonError(error, 'Film initialization failed');
    }
  }

  /**
   * The stable context handed to film code at initialization. Frame-dependent
   * getters are only valid while tick(frame) is running, so a top-level `t`
   * capture fails loudly instead of freezing an arbitrary frame's value.
   */
  private createApi(): FilmApi {
    const requireFrame = (): number => {
      if (this.currentFrame === null) {
        throw new TicktoonError('api.frame and api.t are only available inside tick(frame)');
      }
      return this.currentFrame;
    };
    const film = this.film;
    const threeModule = this.threeModule;
    const ensureRenderer = this.ensureRenderer;
    const api: FilmApi = {
      get frame() { return requireFrame(); },
      get t() { return requireFrame() / film.fps; },
      fps: film.fps,
      d: film.duration,
      W: film.width,
      H: film.height,
      cues: this.cues,
      seed: film.seed,
      random: () => randomValue(film.seed, this.randomCursor++),
      image: (name: string) => { requireFrame(); return this.resources.image(name); },
      data: (name: string) => { requireFrame(); return this.resources.data(name); },
      video: (name: string, sourceTime: number) => {
        requireFrame();
        return this.videoFrame(name, sourceTime);
      },
      canvas: (width: number, height: number) => this.surface(width, height),
      model: (src: string, options?: ModelOptions) => {
        const frame = requireFrame();
        if (!this.models) throw new TicktoonError('Model streaming is not configured');
        this.models.draw(this.ctx, src, options, frame / this.film.fps);
      },
      THREE: this.threeModule,
      get renderer() {
        if (!threeModule) return undefined;
        if (!ensureRenderer) throw new TicktoonError('Three renderer creation is not configured');
        return ensureRenderer();
      },
      three: (key: string, options?: ThreeLayerOptions) => this.layer(key, options),
    };
    return Object.freeze(api);
  }

  /** One offscreen surface per logical size, kept for the film's lifetime. */
  private surface(width: number, height: number): FilmCanvas {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const key = `${w}x${h}`;
    const cached = this.canvases.get(key);
    if (cached) {
      resetCanvas(cached.ctx);
      return cached;
    }
    const canvas = this.canvasFactory(w, h);
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create an offscreen 2D context');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const surface = Object.freeze({
      canvas,
      ctx,
      width: w,
      height: h,
      blit(target: CanvasRenderingContext2D, x: number, y: number): void {
        target.drawImage(canvas, x, y, w, h);
      },
    });
    this.canvases.set(key, surface);
    return surface;
  }

  private videoFrame(name: string, sourceTime: number): CanvasImageSource {
    if (!Number.isFinite(sourceTime) || sourceTime < 0) {
      throw new TicktoonError(`Video sourceTime must be a non-negative finite number, received ${String(sourceTime)}`, {
        resourceId: name,
      });
    }
    const ref = this.resources.video(name);
    if (!this.videoProvider) {
      throw new TicktoonError('Film reads video but the host did not provide a video decoder', { resourceId: name });
    }
    const sourceTimeUs = Math.round(sourceTime * 1e6);
    let frame: CanvasImageSource | null;
    try {
      frame = this.videoProvider.frame(ref.src, sourceTimeUs);
    } catch (error) {
      throw asTicktoonError(error, 'Video resource frame read failed', { resourceId: name });
    }
    if (frame) return frame;

    const ready = this.videoProvider.load(ref.src, sourceTimeUs);
    ready.catch(() => {});
    throw new AssetPending(`${name}@${(sourceTimeUs / 1e6).toFixed(3)}s`, ready);
  }

  private releaseLayer(key: string): void {
    const layer = this.layers.get(key);
    if (!layer) return;
    layer.dispose();
    this.layers.delete(key);
  }

  private layer(key: string, options: ThreeLayerOptions = {}): ThreeLayer {
    const existing = this.layers.get(key);
    if (existing) return existing;
    if (!this.threeModule) {
      throw new TicktoonError('Film calls three() but no Three module was injected');
    }
    if (!this.renderer) {
      if (!this.ensureRenderer) throw new TicktoonError('Three renderer creation is not configured');
      this.renderer = this.ensureRenderer();
    }
    const renderer = this.renderer;
    const layer = createThreeLayer({
      three: this.threeModule,
      renderer,
      width: this.film.width,
      height: this.film.height,
      filmId: key,
    }, options);
    this.layers.set(key, layer);
    return layer;
  }
}

/**
 * `hash(seed, cursor)` → one value in [0, 1).
 *
 * Only the film seed and the call cursor feed the hash — no frame, no clock, no
 * global sequence. The caller resets the cursor at the start of every frame, so
 * the nth call in a frame is the same number in every frame and on every retry.
 * Multiply-xor mixing spreads nearby cursors into independent values.
 */
function randomValue(seed: number, cursor: number): number {
  let state = (Math.imul(cursor | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x85ebca6b)) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  state = Math.imul(state, 0x7feb352d) >>> 0;
  state = (state ^ (state >>> 15)) >>> 0;
  state = Math.imul(state, 0x846ca68b) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  let z = state;
  z = Math.imul(z ^ (z >>> 15), z | 1) >>> 0;
  z = (z ^ (z + Math.imul(z ^ (z >>> 7), z | 61))) >>> 0;
  return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
}
