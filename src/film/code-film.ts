import type { Cue, RuntimeFilm } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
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
  /** Called once before each frame's code. `frame` is the block number. */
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
   * A deterministic generator for one element in this frame.
   *
   * `id` names the element; the sequence is derived from `hash(seed, frame, id)`,
   * so the same frame always yields the same numbers and two elements never share
   * a sequence. Calling it twice with the same id restarts the sequence.
   */
  rng(id: string): () => number;
  img(name: string): CanvasImageSource | null;
  /** Raw bytes of a data resource, fetched once at prepare time; the engine never parses them. */
  data(name: string): Uint8Array | null;
  /** Decoded frame of a video resource at the current time, or null while the host has not published it. */
  video(name: string): CanvasImageSource | null;
  /** Offscreen 2D surface in film coordinates. Cached by size and reused across frames. */
  canvas(width: number, height: number): FilmCanvas;
  /**
   * A value built once and reused for every later frame.
   *
   * This is the only place a film may build something expensive — a parsed
   * table, a prepared path, a closure over a draw function. It is not state:
   * the value depends on `key` alone, never on what frame ran before, so a
   * cold frame 900 builds exactly what a warm one would.
   */
  cache<T>(key: string, create: () => T): T;
  /** Host-injected Three module, undefined unless the film declares needs: ['three']. */
  readonly THREE: ThreeModule | undefined;
  /** The film's WebGL renderer, undefined unless needs: ['three']. Shared by every 3D layer. */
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

/** The compiled body of tick(frame). Fourth argument is the sound-effect sink. */
type FilmRun = (
  ctx: CanvasRenderingContext2D,
  api: FilmApi,
  audio: FilmAudioSink,
) => unknown;

export interface CodeFilmOptions extends ResourceStoreOptions {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
  renderer?: ThreeRenderer;
  /** Host-owned decoded frames, keyed by videoResourceFrameKey(). */
  videoFrames?: VideoFrameSources;
  /** Sharing a pool lets two players reuse decoded assets; a film that omits it gets its own. */
  resourcePool?: ResourcePool;
  /** Where sound effects go. Absent means the film writes none. */
  audio?: FilmAudioSink;
}

/** A sink that swallows effects, for dry runs and hosts that render no sound. */
export const silentAudioSink: FilmAudioSink = {
  beginBlock() {},
  sfx() {},
};

/**
 * A Canvas-only deterministic film. Construction compiles tick(frame); call
 * prepare() to load assets, then tick(frame) is synchronous and paints the
 * frame straight into this film's own surface.
 *
 * There is no setup phase. Anything that must outlive a frame is either a
 * resource (loaded once by prepare) or a sink (a canvas, a 3D layer) held by
 * this object, so `tick` stays a plain function of the frame number.
 */
export class CodeFilm {
  readonly film: RuntimeFilm;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;

  private readonly run: FilmRun;
  private readonly canvasFactory: CanvasFactory;
  private readonly resources: ResourceStore;
  private readonly pool: ResourcePool;
  private readonly ownsPool: boolean;
  private readonly cues: readonly Cue[];
  private readonly threeModule: ThreeModule | undefined;
  private readonly renderer: ThreeRenderer | undefined;
  private readonly videoFrames: VideoFrameSources;
  private readonly audio: FilmAudioSink;
  private readonly canvases = new Map<string, FilmCanvas>();
  private readonly values = new Map<string, unknown>();
  private readonly layers = new Map<string, ThreeLayer>();
  private preparing: Promise<void> | null = null;
  private prepared = false;
  private disposed = false;

  constructor(film: RuntimeFilm, options: CodeFilmOptions = {}) {
    this.film = film;
    this.threeModule = options.three;
    this.renderer = options.renderer;
    this.videoFrames = options.videoFrames ?? {};
    this.audio = options.audio ?? silentAudioSink;

    this.canvasFactory = options.canvasFactory ?? defaultCanvasFactory;
    const width = Math.max(1, Math.round(film.width));
    const height = Math.max(1, Math.round(film.height));
    this.canvas = this.canvasFactory(width, height);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create a 2D canvas context');
    this.ctx = ctx;

    try {
      // Film code is trusted authoring input. Restrictive CSP must allow this explicit host capability.
      this.run = new Function('ctx', 'api', 'audio', film.code) as FilmRun;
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
  }

  /** True once assets are loaded; tick() is valid after this. */
  get isPrepared(): boolean {
    return this.prepared;
  }

  /** Loads every declared asset once. Idempotent; safe to call again after it resolved. */
  prepare(): Promise<void> {
    if (this.prepared) return Promise.resolve();
    if (this.preparing) return this.preparing;
    if (this.disposed) return Promise.reject(new TicktoonError('Cannot prepare a disposed film'));
    this.preparing = this.resources.acquire().then(() => {
      if (this.disposed) throw new TicktoonError('Film was disposed during preparation');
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
    if (!this.prepared) {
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

    resetCanvas(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (film.background !== 'transparent') {
      ctx.fillStyle = film.background;
      ctx.fillRect(0, 0, film.width, film.height);
    }

    const api = this.api(frame, t);
    this.audio.beginBlock(frame);
    ctx.save();
    try {
      const result = this.run(ctx, api, this.audio);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        throw new Error('tick(frame) returned a Promise; it must remain synchronous');
      }
    } catch (error) {
      throw asTicktoonError(error, 'Frame evaluation failed', { frame, time: t });
    } finally {
      ctx.restore();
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
    this.values.clear();
    this.resources.dispose();
    if (this.ownsPool) this.pool.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private api(frame: number, t: number): FilmApi {
    const api: FilmApi = {
      frame,
      t,
      fps: this.film.fps,
      d: this.film.duration,
      W: this.film.width,
      H: this.film.height,
      cues: this.cues,
      seed: this.film.seed,
      rng: (id: string) => createFrameRng(this.film.seed, frame, id),
      img: (name: string) => this.resources.image(name),
      data: (name: string) => this.resources.data(name),
      video: (name: string) => this.videoFrame(name, t),
      canvas: (width: number, height: number) => this.surface(width, height),
      cache: <T,>(key: string, create: () => T): T => this.cached(key, create),
      THREE: this.threeModule,
      renderer: this.renderer,
      three: (key: string, options?: ThreeLayerOptions) => this.layer(key, options),
    };
    return Object.freeze(api);
  }

  /** Builds a value on first use and keeps it; the key alone decides identity. */
  private cached<T>(key: string, create: () => T): T {
    if (this.values.has(key)) return this.values.get(key) as T;
    const value = create();
    this.values.set(key, value);
    return value;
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

  /** Returns null instead of throwing so a late-published frame never breaks a tick. */
  private videoFrame(name: string, t: number): CanvasImageSource | null {
    const ref = this.resources.video(name);
    if (!ref) return null;
    const source = this.videoFrames[videoResourceFrameKey(name)];
    if (!source) return null;
    try {
      return source(ref.start + t);
    } catch (error) {
      throw asTicktoonError(error, 'Video resource frame read failed', { resourceId: name });
    }
  }

  private layer(key: string, options: ThreeLayerOptions = {}): ThreeLayer {
    const existing = this.layers.get(key);
    if (existing) return existing;
    if (!this.threeModule || !this.renderer) {
      throw new TicktoonError("Film calls three() but does not declare needs: ['three']");
    }
    const layer = createThreeLayer({
      three: this.threeModule,
      renderer: this.renderer,
      width: this.film.width,
      height: this.film.height,
      filmId: key,
    }, options);
    this.layers.set(key, layer);
    return layer;
  }
}

/**
 * `hash(seed, frame, id)` → a fresh sequence.
 *
 * Both coordinates matter: without `frame` the value is frozen across the film,
 * and without `id` every element in a frame shares one sequence and twitches in
 * lockstep. FNV-1a over the id, then three rounds of multiply-xor mixing.
 */
function createFrameRng(seed: number, frame: number, id: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let state = (h ^ Math.imul(frame | 0, 0x9e3779b1) ^ Math.imul(seed | 0, 0x85ebca6b)) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  state = Math.imul(state, 0x7feb352d) >>> 0;
  state = (state ^ (state >>> 15)) >>> 0;
  state = Math.imul(state, 0x846ca68b) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1) >>> 0;
    z = (z ^ (z + Math.imul(z ^ (z >>> 7), z | 61))) >>> 0;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}
