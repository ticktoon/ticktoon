import type { CodeClipData, Cue } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime, createSeededRng } from '../runtime/deterministic.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { ResourceStore, type ResourceStoreOptions } from '../runtime/resources.js';
import type { IFrameClip } from './frame-clip.js';

export const DEFAULT_RENDER_SCALE = 1.5;

export interface CodeSceneApi {
  readonly t: number;
  readonly d: number;
  readonly W: number;
  readonly H: number;
  readonly cues: readonly Cue[];
  readonly seed: number;
  rng(): () => number;
  img(name: string): CanvasImageSource | null;
}

type SceneDraw = (ctx: CanvasRenderingContext2D, api: CodeSceneApi) => void;

export interface CodeClipOptions extends ResourceStoreOptions {
  trackId?: string;
  renderScale?: number;
  canvasFactory?: CanvasFactory;
}

/**
 * A Canvas-only deterministic code clip. Construction compiles code and starts
 * resource loading; callers must await ready before requesting synchronous frames.
 */
export class CodeClip implements IFrameClip {
  readonly id: string;
  readonly meta: { width: number; height: number; duration: number };
  readonly ready: Promise<void>;
  readonly canvas: HTMLCanvasElement;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly data: CodeClipData;
  private readonly trackId: string | undefined;
  private readonly renderScale: number;
  private readonly draw: SceneDraw;
  private readonly resources: ResourceStore;
  private readonly cues: readonly Cue[];
  private isReady = false;
  private disposed = false;

  constructor(data: CodeClipData, options: CodeClipOptions = {}) {
    if (data.renderer !== 'canvas') {
      throw new TicktoonError(`Unsupported code renderer: ${data.renderer}`, {
        ...(options.trackId !== undefined ? { trackId: options.trackId } : {}),
        clipId: data.id,
      });
    }
    this.data = data;
    this.id = data.id;
    this.trackId = options.trackId;
    this.renderScale = options.renderScale ?? DEFAULT_RENDER_SCALE;
    if (!Number.isFinite(this.renderScale) || this.renderScale <= 0) {
      throw new TicktoonError(`Invalid renderScale: ${this.renderScale}`, this.context());
    }
    this.meta = { width: data.width, height: data.height, duration: data.duration };

    const width = Math.max(1, Math.round(data.width * this.renderScale));
    const height = Math.max(1, Math.round(data.height * this.renderScale));
    this.canvas = (options.canvasFactory ?? defaultCanvasFactory)(width, height);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create a 2D canvas context', this.context());
    this.ctx = ctx;

    try {
      // Scene code is trusted authoring input. Restrictive CSP must allow this explicit host capability.
      this.draw = new Function('ctx', 'api', data.code) as SceneDraw;
    } catch (error) {
      throw asTicktoonError(error, 'Scene code compilation failed', this.context());
    }

    this.resources = new ResourceStore(options);
    this.cues = Object.freeze(data.cues.map((cue) => Object.freeze({ ...cue })));
    this.ready = this.resources.preload(data.resources, data.id).then(() => {
      if (this.disposed) throw new TicktoonError('Clip was disposed during preload', this.context());
      this.isReady = true;
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  /** Synchronously draws any clip-local time without depending on prior frames. */
  tick(time: number): HTMLCanvasElement {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed clip', this.context(time));
    if (!this.isReady) {
      throw new TicktoonError('Await clip.ready before requesting frames', this.context(time));
    }
    const t = clampTime(time, this.data.duration);
    // A fresh frozen API and random generator make scene-local mutation frame-independent.
    const api: CodeSceneApi = Object.freeze({
      t,
      d: this.data.duration,
      W: this.data.width,
      H: this.data.height,
      cues: this.cues,
      seed: this.data.seed,
      rng: () => createSeededRng(this.data.seed),
      img: (name: string) => this.resources.image(name),
    });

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
      const result = this.draw(this.ctx, api) as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        throw new Error('Scene draw returned a Promise; tick(t) must remain synchronous');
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
    this.isReady = false;
    this.resources.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private context(time?: number) {
    return {
      ...(this.trackId !== undefined ? { trackId: this.trackId } : {}),
      clipId: this.id,
      ...(time !== undefined ? { time } : {}),
    };
  }
}
