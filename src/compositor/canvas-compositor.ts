import { CodeClip, type CodeClipOptions } from '../clip/code-clip.js';
import type { IFrameClip } from '../clip/frame-clip.js';
import { ThreeCodeClip, type ThreeModule } from '../clip/three-clip.js';
import { SubtitleClip } from '../clip/subtitle-clip.js';
import type { CodeClipData, RuntimeComposition, SubtitleClipData } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime } from '../runtime/deterministic.js';
import { TicktoonError } from '../runtime/errors.js';
import { validateComposition } from '../runtime/validate.js';

export interface CanvasCompositorOptions extends Omit<CodeClipOptions, 'trackId' | 'canvasFactory'> {
  canvasFactory?: CanvasFactory;
  three?: ThreeModule;
}

/** The v0.1 visual core: one gapless track of Canvas code clips, no editor or WebAV dependency. */
export class CanvasCompositor {
  readonly composition: RuntimeComposition;
  readonly canvas: HTMLCanvasElement;
  readonly ready: Promise<void>;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly clips: Array<IFrameClip> = [];
  private readonly subtitles: Array<{ clip: SubtitleClip; data: SubtitleClipData }> = [];
  private isReady = false;
  private disposed = false;

  constructor(input: unknown, options: CanvasCompositorOptions = {}) {
    this.composition = validateComposition(input);
    const factory = options.canvasFactory ?? defaultCanvasFactory;
    this.canvas = factory(this.composition.width, this.composition.height);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create the composition 2D context');
    this.ctx = ctx;

    const visual = this.composition.tracks.find((track) => track.kind === 'visual');
    if (!visual) throw new TicktoonError('Missing visual track');
    try {
      for (const data of visual.clips) {
        this.clips.push(data.renderer === 'three'
          ? new ThreeCodeClip(data, { ...options, trackId: visual.id, canvasFactory: factory })
          : new CodeClip(data, { ...options, trackId: visual.id, canvasFactory: factory }));
      }
      for (const track of this.composition.tracks) {
        if (track.kind !== 'subtitle') continue;
        for (const data of track.clips) {
          const clip = new SubtitleClip(data, { ...options, trackId: track.id, canvasFactory: factory });
          this.subtitles.push({ clip, data });
        }
      }
    } catch (error) {
      for (const clip of this.clips) clip.dispose();
      for (const entry of this.subtitles) entry.clip.dispose();
      throw error;
    }
    this.ready = Promise.all([
      ...this.clips.map((clip) => clip.ready),
      ...this.subtitles.map((entry) => entry.clip.ready),
    ]).then(() => {
      if (this.disposed) throw new TicktoonError('Compositor was disposed during preload');
      this.isReady = true;
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  /** Preview and future export adapters both call this exact frame path. */
  tick(time: number): HTMLCanvasElement {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed compositor');
    if (!this.isReady) throw new TicktoonError('Await compositor.ready before requesting frames');
    const t = clampTime(time, this.composition.duration);
    const active = this.activeClip(t);
    const frame = active.clip.tick(t - active.data.start);

    resetCanvas(this.ctx);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.ctx.drawImage(frame, 0, 0, this.composition.width, this.composition.height);
    for (const entry of this.subtitles) {
      if (t < entry.data.start || t >= entry.data.start + entry.data.duration) continue;
      const subtitle = entry.clip.tick(t - entry.data.start);
      this.ctx.drawImage(subtitle, 0, 0, this.composition.width, this.composition.height);
    }
    return this.canvas;
  }

  inspect(time: number): {
    compositionTime: number;
    clipId: string;
    clipIndex: number;
    clipTime: number;
    clipDuration: number;
    renderer: 'canvas' | 'three';
  } {
    if (this.disposed) throw new TicktoonError('Cannot inspect a disposed compositor');
    const t = clampTime(time, this.composition.duration);
    const active = this.activeClip(t);
    return {
      compositionTime: t,
      clipId: active.data.id,
      clipIndex: this.clips.indexOf(active.clip),
      clipTime: t - active.data.start,
      clipDuration: active.data.duration,
      renderer: active.data.renderer,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isReady = false;
    for (const clip of this.clips) clip.dispose();
    for (const entry of this.subtitles) entry.clip.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private activeClip(time: number): { clip: IFrameClip; data: CodeClipData } {
    for (let index = 0; index < this.clips.length; index += 1) {
      const clip = this.clips[index]!;
      const data = clipData(this.composition, index);
      const isFinalFrame = index === this.clips.length - 1 && time === this.composition.duration;
      if ((time >= data.start && time < data.start + data.duration) || isFinalFrame) return { clip, data };
    }
    throw new TicktoonError(`No active visual clip at t=${time}`);
  }
}

function clipData(composition: RuntimeComposition, index: number): CodeClipData {
  const visual = composition.tracks.find((track) => track.kind === 'visual');
  const data = visual?.clips[index];
  if (!data) throw new TicktoonError(`Missing visual clip at index ${index}`);
  return data;
}
