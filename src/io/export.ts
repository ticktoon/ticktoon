import { Player } from '../player.js';
import type { ThreeModule } from '../film/three-layer.js';
import type { RuntimeAudioEvent, RuntimeFilm } from '../protocol.js';
import { asTicktoonError, TicktoonError } from '../runtime/errors.js';
import { validateFilm } from '../runtime/validate.js';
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
  /** Frame evaluation timing; excludes media decode and encoding. */
  onFrame?: (info: { frame: number; time: number; drawMs: number }) => void;
  three?: ThreeModule;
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
 * Renders one film to an MP4 stream.
 *
 * Frame `n` is drawn straight into the player's own surface and encoded from
 * it: one canvas, no copy between drawing and encoding. Audio block `n` covers
 * samples `[n × blockSize, (n+1) × blockSize)`, where `blockSize = sampleRate / fps`,
 * so a frame boundary is always a sample boundary and the total sample count is
 * exactly `frames × blockSize`.
 */
export async function exportFilm(
  input: unknown,
  options: ExportOptions = {},
): Promise<ReadableStream<Uint8Array>> {
  const film = validateFilm(input);
  if (film.background === 'transparent') {
    throw new TicktoonError('An exported film must paint an opaque background');
  }
  const blockSize = AUDIO_SAMPLE_RATE / film.fps;
  if (!Number.isInteger(blockSize)) {
    throw new TicktoonError(`fps ${film.fps} does not divide ${AUDIO_SAMPLE_RATE} Hz into whole blocks`);
  }
  const bitrate = options.bitrate ?? defaultVideoBitrate(film.width, film.height, film.fps);
  if (!Number.isInteger(bitrate) || bitrate <= 0) throw new TicktoonError('Export bitrate must be a positive integer');
  const quantizer = options.quantizer === undefined
    ? (options.bitrate === undefined ? 20 : undefined)
    : options.quantizer ?? undefined;
  if (quantizer !== undefined && (!Number.isInteger(quantizer) || quantizer < 0)) {
    throw new TicktoonError('Export quantizer must be a non-negative integer');
  }
  const hasAudio = film.audio.length > 0;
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
  const videoSources: Record<string, () => CanvasImageSource | null> = {};
  const player = new Player(film, {
    videoSources,
    ...(options.three ? { three: options.three } : {}),
  });
  const videos: VideoEntry[] = [];
  const audios: AudioEntry[] = [];
  const audioFiles: AudioFile[] = [];
  let encoder: Mp4Encoder | null = null;

  try {
    await player.ready;
    // One decoder per source file; every binding naming it shares the decoder.
    const videoSourcesBySrc = new Map<string, Mp4VideoSource>();
    for (const binding of videoResourceBindings(film)) {
      let source = videoSourcesBySrc.get(binding.src);
      if (!source) {
        source = await loadVideo(binding.src, binding.name);
        videoSourcesBySrc.set(binding.src, source);
      }
      videos.push({ binding, source });
      videoSources[binding.sourceKey] = () => currentVideoFrames.get(binding.sourceKey) ?? null;
    }
    // One decode per audio file, one reader per event.
    const audioFilesBySrc = new Map<string, AudioFile>();
    for (const data of film.audio) {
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
    encoder = await createMp4Encoder(player.canvas, {
      video: {
        width: film.width,
        height: film.height,
        fps: film.fps,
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
      duration: film.duration * 1e6,
    });
    options.onStorageBackend?.(encoder.storageBackend);
    if (encoder.storageFallbackReason != null) {
      options.onStorageFallback?.(encoder.storageFallbackReason);
    }
  } catch (error) {
    await cleanup(player, videos, audioFiles, encoder);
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
    await cleanup(player, videos, audioFiles, outputEncoder);
  };
  const run = () => renderFrames({
    film,
    player,
    videos,
    audios,
    currentVideoFrames,
    encoder: outputEncoder,
    blockSize,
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
  film: RuntimeFilm;
  player: Player;
  videos: VideoEntry[];
  audios: AudioEntry[];
  currentVideoFrames: Map<string, CanvasImageSource>;
  encoder: Mp4Encoder;
  blockSize: number;
  options: ExportOptions;
  isCancelled: () => boolean;
}): Promise<void> {
  const {
    film, player, videos, audios, currentVideoFrames, encoder, blockSize, options, isCancelled,
  } = args;
  const frameDuration = Math.round(1e6 / film.fps);
  const mixAudio = createAudioMixer();
  let lastProgressAt = 0;
  options.onProgress?.(0);

  for (let frame = 0; frame < film.totalFrames; frame += 1) {
    if (isCancelled()) throw new TicktoonError('Export was cancelled');
    const timeUs = frame * frameDuration;
    const time = frame / film.fps;

    currentVideoFrames.clear();
    for (const entry of videos) {
      const sourceTime = entry.binding.sourceStart * 1e6 + timeUs;
      const decoded = await entry.source.getFrame(sourceTime);
      if (decoded) currentVideoFrames.set(entry.binding.sourceKey, decoded);
      if (isCancelled()) throw new TicktoonError('Export was cancelled');
    }

    const drawStarted = performance.now();
    player.tick(frame);
    options.onFrame?.({ frame, time, drawMs: performance.now() - drawStarted });

    const pcm = readBlock(audios, frame, blockSize);
    for (const audioData of mixAudio(timeUs, pcm)) await encoder.encodeAudio(audioData);
    await encoder.encodeVideo(timeUs, frameDuration);

    const now = performance.now();
    if (now - lastProgressAt >= 500) {
      options.onProgress?.((frame + 1) / film.totalFrames);
      lastProgressAt = now;
    }
  }

  await encoder.flush();
  options.onProgress?.(1);
}

/**
 * Samples for block `frame`, in event-local coordinates.
 *
 * Every track returns exactly `blockSize` samples, silent where the event is not
 * sounding, so tracks stay aligned no matter when they start or end.
 */
function readBlock(entries: AudioEntry[], frame: number, blockSize: number): Float32Array[][] {
  const blockStart = frame * blockSize;
  const output: Float32Array[][] = [];
  for (const entry of entries) {
    const atSample = Math.round(entry.data.at * AUDIO_SAMPLE_RATE);
    const eventSamples = Math.round(entry.data.duration * AUDIO_SAMPLE_RATE);
    const local = blockStart - atSample;
    if (local + blockSize <= 0 || local >= eventSamples) continue;
    const samples = entry.source.read(local, local + blockSize);
    if (samples.length > 0) output.push(samples);
  }
  return output;
}

function defaultVideoBitrate(width: number, height: number, fps: number): number {
  return Math.max(1_000_000, Math.round(width * height * fps * 0.1));
}

async function loadVideo(src: string, name: string): Promise<Mp4VideoSource> {
  let source: Mp4VideoSource | null = null;
  try {
    const response = await fetch(src);
    if (!response.ok || !response.body) {
      throw new TicktoonError(`Video fetch failed: HTTP ${response.status}`, {
        resourceId: name,
      });
    }
    source = new Mp4VideoSource(response.body);
    await source.ready;
    return source;
  } catch (error) {
    source?.destroy();
    throw asTicktoonError(error, 'Video initialization failed', {
      resourceId: name,
    });
  }
}

async function cleanup(
  player: Player,
  videos: VideoEntry[],
  audioFiles: AudioFile[],
  encoder: Mp4Encoder | null,
): Promise<void> {
  // Several bindings may share one decoder, so destroy each source once.
  for (const source of new Set(videos.map((entry) => entry.source))) source.destroy();
  for (const file of audioFiles) file.destroy();
  player.dispose();
  await encoder?.close();
}
