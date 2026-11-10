import { CanvasCompositor, type VideoFrameSources } from '../compositor/canvas-compositor.js';
import type { ThreeModule } from '../clip/three-layer.js';
import type { RuntimeAudioEvent, RuntimeComposition } from '../protocol.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { validateComposition } from '../runtime/validate.js';
import { AUDIO_CHANNEL_COUNT, AUDIO_SAMPLE_RATE, AudioEventSource, AudioFile } from './media/audio-source.js';
import { createAudioMixer } from './media/audio-mixer.js';
import { resolveAacEncoder, type AacEncoderBackend } from './aac-encoder.js';
import { createMp4Encoder, type Mp4Encoder } from './media/mp4-encoder.js';
import type { TempFileBackend, TempFileFallbackReason } from './media/temp-file.js';
import { Mp4VideoSource } from './media/mp4-video-source.js';
import { videoResourceBindings, type VideoResourceBinding } from './media/video-resources.js';

export type ExportAudioCodec = 'aac';
export type ExportAudioEncoder = AacEncoderBackend;
export type ExportStorageBackend = TempFileBackend;
export type ExportStorageFallbackReason = TempFileFallbackReason;

export interface ExportVideoEncoderInfo {
  codec: string;
  rateControl: 'quantizer' | 'bitrate';
  quantizer?: number;
  bitrate?: number;
}

export interface ExportOptions {
  /** Explicit bitrate alone selects size-oriented encoding; with quantizer it is only the fallback. */
  bitrate?: number;
  /** Defaults to 20 when bitrate is omitted. Set null to force bitrate-oriented encoding. */
  quantizer?: number | null;
  /** Explicit full codec string; omitted uses Mediabunny's profile/level negotiation. */
  videoCodec?: string;
  onVideoEncoder?: (info: ExportVideoEncoderInfo) => void;
  onAudioCodec?: (codec: ExportAudioCodec) => void;
  onAudioEncoder?: (encoder: ExportAudioEncoder) => void;
  onStorageBackend?: (backend: ExportStorageBackend) => void;
  onStorageFallback?: (reason: ExportStorageFallbackReason) => void;
  onProgress?: (progress: number) => void;
  /** Synchronous scene composition timing; excludes media decode and encoding. */
  onFrame?: (info: { time: number; drawMs: number }) => void;
  three?: ThreeModule;
  /**
   * Supersampling factor for the scene scratch canvas. Defaults to the largest
   * factor that keeps that surface at or below 4K (2× for 1080p, 1× for 4K).
   * Pass 1 for fast drafts.
   */
  renderScale?: number;
}

interface VideoEntry {
  binding: VideoResourceBinding;
  source: Mp4VideoSource;
}

interface AudioEntry {
  data: RuntimeAudioEvent;
  source: AudioEventSource;
}

/**
 * Supersampling budget: the scratch surface may not exceed 4K pixel area, so an
 * export never allocates a canvas an order of magnitude larger than its output.
 * 1080p → 2×, 1440p → 1.5×, 4K → 1×.
 */
const MAX_SCRATCH_PIXELS = 3840 * 2160;
const MAX_EXPORT_RENDER_SCALE = 2;

function exportRenderScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const cap = Math.sqrt(MAX_SCRATCH_PIXELS / (width * height));
  return Math.max(1, Math.min(MAX_EXPORT_RENDER_SCALE, cap));
}

/** Create one deterministic export session; no secondary timeline or sprite layer is involved. */
export async function exportComposition(
  input: unknown,
  options: ExportOptions = {},
): Promise<ReadableStream<Uint8Array>> {
  const composition = validateComposition(input);
  const bitrate = options.bitrate ?? defaultVideoBitrate(composition.width, composition.height, composition.fps);
  if (!Number.isInteger(bitrate) || bitrate <= 0) throw new TicktoonError('Export bitrate must be a positive integer');
  const quantizer = options.quantizer === undefined
    ? (options.bitrate === undefined ? 20 : undefined)
    : options.quantizer ?? undefined;
  if (quantizer !== undefined && (!Number.isInteger(quantizer) || quantizer < 0)) {
    throw new TicktoonError('Export quantizer must be a non-negative integer');
  }
  const hasAudio = composition.audio.length > 0;
  const audioEncoder = hasAudio ? await resolveAacEncoder({
    sampleRate: AUDIO_SAMPLE_RATE,
    channels: AUDIO_CHANNEL_COUNT,
    bitrate: 128_000,
  }) : null;
  if (audioEncoder) {
    options.onAudioCodec?.('aac');
    options.onAudioEncoder?.(audioEncoder);
  }

  const currentVideoFrames = new Map<string, CanvasImageSource>();
  const videoSources: VideoFrameSources = {};
  const compositor = new CanvasCompositor(composition, {
    renderScale: options.renderScale ?? exportRenderScale(composition.width, composition.height),
    ...(options.three ? { three: options.three } : {}),
    videoSources,
  });
  const videos: VideoEntry[] = [];
  const audios: AudioEntry[] = [];
  const audioFiles: AudioFile[] = [];
  const canvas = new OffscreenCanvas(composition.width, composition.height);
  const context = canvas.getContext('2d', { alpha: false });
  if (context == null) {
    compositor.dispose();
    throw new TicktoonError('Unable to create the export canvas');
  }
  let encoder: Mp4Encoder | null = null;
  try {
    await compositor.ready;
    // One decoder per source file; scenes that reuse the same video share it.
    const videoSourcesBySrc = new Map<string, Mp4VideoSource>();
    for (const binding of videoResourceBindings(composition)) {
      let source = videoSourcesBySrc.get(binding.src);
      if (!source) {
        source = await loadVideo(binding.src, binding.sceneId);
        videoSourcesBySrc.set(binding.src, source);
      }
      videos.push({ binding, source });
      videoSources[binding.sourceKey] = () => currentVideoFrames.get(binding.sourceKey) ?? null;
    }
    // One decode per audio file, one reader per event.
    const audioFilesBySrc = new Map<string, AudioFile>();
    for (const data of composition.audio) {
      let file = audioFilesBySrc.get(data.src);
      if (!file) {
        file = new AudioFile(data.src);
        audioFilesBySrc.set(data.src, file);
        audioFiles.push(file);
      }
      const source = new AudioEventSource(data, file);
      audios.push({ data, source });
      try {
        await source.ready;
      } catch (error) {
        throw asTicktoonError(error, 'Audio initialization failed', {
          audioEventId: data.id,
          resourceId: data.src,
        });
      }
    }
    encoder = await createMp4Encoder(canvas, {
      video: {
        width: composition.width,
        height: composition.height,
        fps: composition.fps,
        codec: options.videoCodec ?? 'avc',
        ...(options.videoCodec ? { fullCodecString: options.videoCodec } : {}),
        bitrate,
        ...(quantizer !== undefined ? { quantizer } : {}),
        onEncoderConfig(config) {
          options.onVideoEncoder?.({
            codec: config.codec,
            rateControl: config.bitrateMode === 'quantizer' ? 'quantizer' : 'bitrate',
            ...(config.bitrateMode === 'quantizer' && quantizer !== undefined ? { quantizer } : {}),
            ...(config.bitrate !== undefined ? { bitrate: config.bitrate } : {}),
          });
        },
      },
      audio: hasAudio ? {
        sampleRate: AUDIO_SAMPLE_RATE,
        channelCount: AUDIO_CHANNEL_COUNT,
      } : null,
      duration: composition.duration * 1e6,
    });
    options.onStorageBackend?.(encoder.storageBackend);
    if (encoder.storageFallbackReason != null) {
      options.onStorageFallback?.(encoder.storageFallbackReason);
    }
  } catch (error) {
    await cleanup(compositor, videos, audioFiles, encoder);
    throw error;
  }

  const outputEncoder = encoder;
  let running: Promise<void> | null = null;
  let outputReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let cancelled = false;
  let cleaned = false;
  const dispose = async () => {
    if (cleaned) return;
    cleaned = true;
    canvas.width = 1;
    canvas.height = 1;
    await cleanup(compositor, videos, audioFiles, outputEncoder);
  };
  const run = () => renderFrames({
    composition,
    compositor,
    context,
    videos,
    audios,
    currentVideoFrames,
    encoder: outputEncoder,
    options,
    isCancelled: () => cancelled,
  });

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        running ??= run();
        await running;
        if (cancelled) return;
        outputReader ??= (await outputEncoder.getOutputStream()).getReader();
        const { done, value } = await outputReader.read();
        if (cancelled) return;
        if (done) {
          controller.close();
          await dispose();
        } else if (value != null) {
          controller.enqueue(value);
        }
      } catch (error) {
        await dispose();
        if (!cancelled) controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      await outputReader?.cancel();
      await dispose();
    },
  });
}

async function renderFrames(args: {
  composition: RuntimeComposition;
  compositor: CanvasCompositor;
  context: OffscreenCanvasRenderingContext2D;
  videos: VideoEntry[];
  audios: AudioEntry[];
  currentVideoFrames: Map<string, CanvasImageSource>;
  encoder: Mp4Encoder;
  options: ExportOptions;
  isCancelled: () => boolean;
}): Promise<void> {
  const {
    composition, compositor, context, videos, audios, currentVideoFrames, encoder, options, isCancelled,
  } = args;
  const frameDuration = Math.round(1e6 / composition.fps);
  const durationUs = composition.duration * 1e6;
  const mixAudio = createAudioMixer();
  let previousTimeUs = 0;
  let lastProgressAt = 0;
  options.onProgress?.(0);

  for (let timeUs = 0; timeUs < durationUs; timeUs += frameDuration) {
    if (isCancelled()) throw new TicktoonError('Export was cancelled');
    const time = timeUs / 1e6;

    context.fillStyle = '#000';
    context.fillRect(0, 0, composition.width, composition.height);
    currentVideoFrames.clear();
    for (const entry of videos) {
      if (!isActive(entry.binding, timeUs)) continue;
      const sourceTime = entry.binding.sourceStart * 1e6 + timeUs - entry.binding.start * 1e6;
      const frame = await entry.source.getFrame(sourceTime);
      if (frame) currentVideoFrames.set(entry.binding.sourceKey, frame);
      if (isCancelled()) throw new TicktoonError('Export was cancelled');
    }

    // Each scene loads on first use; the pool makes repeat visits free.
    await compositor.prepare(time);

    const drawStarted = performance.now();
    const frame = compositor.tick(time);
    options.onFrame?.({ time, drawMs: performance.now() - drawStarted });
    context.drawImage(frame, 0, 0, composition.width, composition.height);

    const pcm = readAudioInterval(audios, previousTimeUs, timeUs);
    for (const audioData of mixAudio(timeUs, pcm)) await encoder.encodeAudio(audioData);
    await encoder.encodeVideo(timeUs, frameDuration);

    previousTimeUs = timeUs;
    const now = performance.now();
    if (now - lastProgressAt >= 500) {
      options.onProgress?.(Math.min(1, timeUs / durationUs));
      lastProgressAt = now;
    }
  }

  await encoder.flush();
  options.onProgress?.(1);
}

function readAudioInterval(
  entries: AudioEntry[],
  previousTimeUs: number,
  timeUs: number,
): Float32Array[][] {
  const output: Float32Array[][] = [];
  for (const entry of entries) {
    const startUs = entry.data.at * 1e6;
    const endUs = startUs + entry.data.duration * 1e6;
    if (timeUs < startUs || timeUs >= endUs) continue;
    const fromUs = Math.max(0, previousTimeUs - startUs);
    const toUs = Math.min(entry.data.duration * 1e6, timeUs - startUs);
    const samples = entry.source.read(fromUs, toUs);
    if (samples.length > 0) output.push(samples);
  }
  return output;
}

function defaultVideoBitrate(width: number, height: number, fps: number): number {
  return Math.max(1_000_000, Math.round(width * height * fps * 0.1));
}

function isActive(binding: VideoResourceBinding, timeUs: number): boolean {
  const startUs = binding.start * 1e6;
  return timeUs >= startUs && timeUs < startUs + binding.duration * 1e6;
}

async function loadVideo(src: string, sceneId: string): Promise<Mp4VideoSource> {
  let source: Mp4VideoSource | null = null;
  try {
    const response = await fetch(src);
    if (!response.ok || !response.body) {
      throw new TicktoonError(`Video fetch failed: HTTP ${response.status}`, {
        sceneId,
        resourceId: src,
      });
    }
    source = new Mp4VideoSource(response.body);
    await source.ready;
    return source;
  } catch (error) {
    source?.destroy();
    throw asTicktoonError(error, 'Video initialization failed', {
      sceneId,
      resourceId: src,
    });
  }
}

async function cleanup(
  compositor: CanvasCompositor,
  videos: VideoEntry[],
  audioFiles: AudioFile[],
  encoder: Mp4Encoder | null,
): Promise<void> {
  // Several bindings may share one decoder, so destroy each source once.
  for (const source of new Set(videos.map((entry) => entry.source))) source.destroy();
  for (const file of audioFiles) file.destroy();
  compositor.dispose();
  await encoder?.close();
}
