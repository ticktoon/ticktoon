import { CanvasCompositor } from '../compositor/canvas-compositor.js';
import type { AudioClipData, RuntimeComposition } from '../protocol.js';
import { validateComposition } from '../runtime/validate.js';
import { TicktoonError } from '../runtime/errors.js';
import type { ThreeModule } from '../clip/three-clip.js';

/** Structural host contract: the core package does not install or import WebAV. */
export interface WebAVModule {
  AudioClip: new (source: ReadableStream<Uint8Array>, options?: { loop?: boolean }) => WebAVAudioClip;
  MP4Clip: new (source: ReadableStream<Uint8Array>, options?: { audio?: boolean }) => WebAVVideoClip;
  OffscreenSprite: new (clip: WebAVClip) => WebAVSprite;
  Combinator: new (options: Record<string, unknown>) => WebAVCombinator;
}

interface WebAVClipMeta { width: number; height: number; duration: number }
interface WebAVTickResult { video?: VideoFrame | ImageBitmap | null; audio?: Float32Array[]; state: 'done' | 'success' }

export interface WebAVClip {
  readonly ready: Promise<WebAVClipMeta>;
  readonly meta: WebAVClipMeta;
  tick(timeUs: number): Promise<WebAVTickResult>;
  clone(): Promise<this>;
  destroy(): void;
}

interface WebAVAudioClip extends WebAVClip {
  split(timeUs: number): Promise<[this, this]>;
}
interface WebAVVideoClip extends WebAVClip {
  split(timeUs: number): Promise<[this, this]>;
}

interface WebAVSprite {
  ready: Promise<void>;
  rect: { x: number; y: number; w: number; h: number };
  time: { offset: number; duration: number; playbackRate: number };
  zIndex: number;
  destroy(): void;
}

interface WebAVCombinator {
  addSprite(sprite: WebAVSprite, options?: { main?: boolean }): Promise<void>;
  output(options?: { maxTime?: number }): ReadableStream<Uint8Array>;
  on(event: 'OutputProgress', callback: (progress: number) => void): unknown;
  destroy(): void;
}

/** One full-composition visual clip guarantees preview/export use the same code and subtitle tick path. */
export class CanvasCompositionClip implements WebAVClip {
  readonly ready: Promise<WebAVClipMeta>;
  private readonly source: RuntimeComposition;
  private readonly compositor: CanvasCompositor;
  private readonly three: ThreeModule | undefined;
  private readonly onFrame: WebAVExportOptions['onFrame'];

  constructor(input: unknown, three?: ThreeModule, onFrame?: WebAVExportOptions['onFrame']) {
    this.source = validateComposition(input);
    this.three = three;
    this.onFrame = onFrame;
    this.compositor = new CanvasCompositor(this.source, { ...(three ? { three } : {}) });
    this.ready = this.compositor.ready.then(() => ({
      width: this.source.width,
      height: this.source.height,
      duration: this.source.duration * 1e6,
    }));
  }

  get meta(): WebAVClipMeta {
    return {
      width: this.source.width,
      height: this.source.height,
      duration: this.source.duration * 1e6,
    };
  }

  async tick(timeUs: number): Promise<WebAVTickResult> {
    await this.ready;
    if (timeUs >= this.source.duration * 1e6) return { state: 'done' };
    const started = performance.now();
    const frame = this.compositor.tick(timeUs / 1e6);
    this.onFrame?.({ time: timeUs / 1e6, drawMs: performance.now() - started });
    const video = new VideoFrame(frame, {
      timestamp: Math.round(timeUs),
      duration: Math.round(1e6 / this.source.fps),
    });
    return { video, state: 'success' };
  }

  async clone(): Promise<this> {
    await this.ready;
    const clone = new CanvasCompositionClip(structuredClone(this.source), this.three, this.onFrame);
    await clone.ready;
    return clone as this;
  }

  destroy(): void {
    this.compositor.dispose();
  }
}

/** Clone-safe volume wrapper; WebAV's own AudioClip.clone does not retain tickInterceptor. */
class AudioExportClip implements WebAVClip {
  readonly ready: Promise<WebAVClipMeta>;

  private constructor(private readonly inner: WebAVAudioClip, private readonly volume: number) {
    this.ready = inner.ready;
  }

  static async create(data: AudioClipData, AudioClipConstructor: WebAVModule['AudioClip']): Promise<AudioExportClip> {
    const response = await fetch(data.src);
    if (!response.ok || !response.body) throw new TicktoonError(`Audio fetch failed: HTTP ${response.status}`, { clipId: data.id });
    let inner = new AudioClipConstructor(response.body, { loop: data.role === 'bgm' });
    await inner.ready;
    if ((data.sourceStart ?? 0) > 0) {
      const [discarded, trimmed] = await inner.split(data.sourceStart! * 1e6);
      inner.destroy();
      discarded.destroy();
      inner = trimmed;
      await inner.ready;
    }
    return new AudioExportClip(inner, data.volume);
  }

  get meta(): WebAVClipMeta { return this.inner.meta; }

  async tick(timeUs: number): Promise<WebAVTickResult> {
    const result = await this.inner.tick(timeUs);
    if (this.volume === 1 || !result.audio) return result;
    return {
      ...result,
      audio: result.audio.map((channel) => {
        const scaled = new Float32Array(channel.length);
        for (let index = 0; index < channel.length; index += 1) scaled[index] = channel[index]! * this.volume;
        return scaled;
      }),
    };
  }

  async clone(): Promise<this> {
    await this.ready;
    return new AudioExportClip(await this.inner.clone(), this.volume) as this;
  }

  destroy(): void { this.inner.destroy(); }
}

export type WebAVAudioCodec = 'aac' | 'opus';

export interface WebAVExportOptions {
  bitrate?: number;
  videoCodec?: string;
  /** Defaults to AAC with an explicit Opus fallback when native AAC is unavailable. */
  audioCodec?: WebAVAudioCodec;
  onAudioCodec?: (codec: WebAVAudioCodec) => void;
  onProgress?: (progress: number) => void;
  /** Synchronous scene-draw timing; excludes WebCodecs encoding and muxing. */
  onFrame?: (info: { time: number; drawMs: number }) => void;
  three?: ThreeModule;
}

async function supportsAudioCodec(codec: WebAVAudioCodec): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false;
  try {
    return Boolean((await AudioEncoder.isConfigSupported({
      codec: codec === 'aac' ? 'mp4a.40.2' : 'opus',
      sampleRate: 48_000,
      numberOfChannels: 2,
      bitrate: 128_000,
    })).supported);
  } catch {
    return false;
  }
}

async function resolveAudioCodec(requested: WebAVAudioCodec): Promise<WebAVAudioCodec> {
  if (await supportsAudioCodec(requested)) return requested;
  if (requested === 'aac' && await supportsAudioCodec('opus')) return 'opus';
  throw new TicktoonError(`Neither ${requested} audio encoding nor its supported fallback is available`);
}

/**
 * Host-injected WebAV adapter. The browser export page supplies the module from its I/O bundle;
 * no preview/core module has a WebAV dependency.
 */
export async function createWebAVExport(
  input: unknown,
  webav: WebAVModule,
  options: WebAVExportOptions = {},
): Promise<ReadableStream<Uint8Array>> {
  const composition = validateComposition(input);
  const audioCodec = await resolveAudioCodec(options.audioCodec ?? 'aac');
  options.onAudioCodec?.(audioCodec);
  const combinator = new webav.Combinator({
    width: composition.width,
    height: composition.height,
    fps: composition.fps,
    bitrate: options.bitrate ?? 2_000_000,
    videoCodec: options.videoCodec ?? 'avc1.42E032',
    audioCodec,
    bgColor: '#000',
  });
  const originals: WebAVSprite[] = [];
  try {
    for (const track of composition.tracks) {
      if (track.kind !== 'video') continue;
      for (const data of track.clips) {
        const response = await fetch(data.src);
        if (!response.ok || !response.body) throw new TicktoonError(`Video fetch failed: HTTP ${response.status}`, { clipId: data.id });
        let clip = new webav.MP4Clip(response.body, { audio: false });
        await clip.ready;
        if ((data.sourceStart ?? 0) > 0) {
          const [discarded, trimmed] = await clip.split(data.sourceStart! * 1e6);
          clip.destroy();
          discarded.destroy();
          clip = trimmed;
          await clip.ready;
        }
        const sprite = new webav.OffscreenSprite(clip);
        originals.push(sprite);
        await sprite.ready;
        const rect = data.rect ?? { x: 0, y: 0, width: composition.width, height: composition.height };
        Object.assign(sprite.rect, { x: rect.x, y: rect.y, w: rect.width, h: rect.height });
        sprite.time = { offset: data.start * 1e6, duration: data.duration * 1e6, playbackRate: 1 };
        sprite.zIndex = 0;
        await combinator.addSprite(sprite);
        sprite.destroy();
      }
    }
    const visualClip = new CanvasCompositionClip(composition, options.three, options.onFrame);
    const visualSprite = new webav.OffscreenSprite(visualClip);
    originals.push(visualSprite);
    await visualSprite.ready;
    Object.assign(visualSprite.rect, { x: 0, y: 0, w: composition.width, h: composition.height });
    visualSprite.time = { offset: 0, duration: composition.duration * 1e6, playbackRate: 1 };
    visualSprite.zIndex = 10;
    await combinator.addSprite(visualSprite, { main: true });
    visualSprite.destroy();

    for (const track of composition.tracks) {
      if (track.kind !== 'audio') continue;
      for (const data of track.clips) {
        const audioClip = await AudioExportClip.create(data, webav.AudioClip);
        const sprite = new webav.OffscreenSprite(audioClip);
        originals.push(sprite);
        await sprite.ready;
        sprite.time = { offset: data.start * 1e6, duration: data.duration * 1e6, playbackRate: 1 };
        await combinator.addSprite(sprite);
        sprite.destroy();
      }
    }
    if (options.onProgress) combinator.on('OutputProgress', options.onProgress);
    const output = combinator.output({ maxTime: composition.duration * 1e6 });
    const reader = output.getReader();
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      combinator.destroy();
    };
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            cleanup();
            controller.close();
          } else if (value) {
            controller.enqueue(value);
          }
        } catch (error) {
          cleanup();
          controller.error(error);
        }
      },
      async cancel(reason) {
        await reader.cancel(reason);
        cleanup();
      },
    });
  } catch (error) {
    for (const sprite of originals) sprite.destroy();
    combinator.destroy();
    throw error;
  }
}
