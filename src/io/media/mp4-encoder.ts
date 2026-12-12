import {
  AudioSample,
  AudioSampleSource,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import { createTempFile } from './temp-file.js';

const OUTPUT_CHUNK_SIZE = 1024 * 1024;

export interface Mp4EncoderOptions {
  video: {
    width: number;
    height: number;
    fps: number;
    codec: string;
    fullCodecString?: string;
    bitrate: number;
    quantizer?: number;
    onEncoderConfig?: (config: VideoEncoderConfig) => void;
  };
  audio: {
    sampleRate: number;
    channelCount: number;
  } | null;
  /** Composition duration in microseconds, used to reserve faststart index space. */
  duration: number;
}

/** Mediabunny-owned WebCodecs encoding and positioned, ordinary-MP4 output. */
export async function createMp4Encoder(canvas: HTMLCanvasElement | OffscreenCanvas, options: Mp4EncoderOptions) {
  const outputFile = await createTempFile();
  let writerClosed = false;
  const closeWriter = async () => {
    if (writerClosed) return;
    writerClosed = true;
    await outputFile.close();
  };
  const target = new StreamTarget(new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      await outputFile.write(chunk.data, chunk.position);
    },
    close: closeWriter,
    abort: closeWriter,
  }), {
    chunked: true,
    chunkSize: OUTPUT_CHUNK_SIZE,
  });
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'reserve' }),
    target,
  });
  const durationSeconds = Math.max(0, options.duration / 1e6);
  const videoSource = new CanvasSource(canvas, {
    codec: mediabunnyVideoCodec(options.video.codec),
    ...(options.video.fullCodecString ? { fullCodecString: options.video.fullCodecString } : {}),
    quality: new Quality({
      bitrate: options.video.bitrate,
      ...(options.video.quantizer !== undefined ? { quantizer: options.video.quantizer } : {}),
    }),
    latencyMode: 'quality',
    ...(options.video.onEncoderConfig ? { onEncoderConfig: options.video.onEncoderConfig } : {}),
    keyFrameInterval: 3,
    alpha: 'discard',
  });
  output.addVideoTrack(videoSource, {
    frameRate: options.video.fps,
    maximumPacketCount: Math.ceil(durationSeconds * options.video.fps) + 32,
  });
  const audioSource = options.audio == null ? null : new AudioSampleSource({
    codec: 'aac',
    quality: new Quality({ bitrate: 128_000 }),
  });
  if (options.audio != null && audioSource != null) {
    output.addAudioTrack(audioSource, {
      maximumPacketCount: Math.ceil(durationSeconds * options.audio.sampleRate / 512) + 32,
    });
  }

  let finalized = false;
  let closing: Promise<void> | null = null;
  const close = () => {
    closing ??= (async () => {
      try {
        if (output.state !== 'finalized' && output.state !== 'canceled') {
          await output.cancel();
        }
        await closeWriter();
      } finally {
        await outputFile.remove();
      }
    })();
    return closing;
  };

  try {
    await output.start();
  } catch (error) {
    await close();
    throw error;
  }

  return {
    storageBackend: outputFile.backend,
    storageFallbackReason: outputFile.fallbackReason,
    async encodeVideo(timestampUs: number, durationUs: number): Promise<void> {
      await videoSource.add(timestampUs / 1e6, durationUs / 1e6);
    },
    async encodeAudio(data: AudioData): Promise<void> {
      if (audioSource == null) {
        data.close();
        return;
      }
      const sample = new AudioSample(data);
      try {
        await audioSource.add(sample);
      } catch (error) {
        throw new Error(`Audio encoding failed: ${(error as Error).message}`, { cause: error });
      } finally {
        sample.close();
      }
    },
    async flush(): Promise<void> {
      if (finalized) return;
      videoSource.close();
      audioSource?.close();
      await output.finalize();
      finalized = true;
    },
    close,
    async getOutputStream(): Promise<ReadableStream<Uint8Array>> {
      if (!finalized) throw new Error('MP4 encoder must be flushed before reading its output');
      return readOutputBlob(await outputFile.getBlob());
    },
  };
}

export type Mp4Encoder = Awaited<ReturnType<typeof createMp4Encoder>>;

function mediabunnyVideoCodec(codec: string): VideoCodec {
  if (codec === 'avc' || codec.startsWith('avc1')) return 'avc';
  if (codec === 'hevc' || codec.startsWith('hvc1') || codec.startsWith('hev1')) return 'hevc';
  if (codec === 'vp9' || codec.startsWith('vp09')) return 'vp9';
  if (codec === 'av1' || codec.startsWith('av01')) return 'av1';
  throw new Error(`Unsupported MP4 video codec: ${codec}`);
}

function readOutputBlob(blob: Blob): ReadableStream<Uint8Array> {
  let position = 0;
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (position >= blob.size) {
        controller.close();
        return;
      }
      const end = Math.min(position + OUTPUT_CHUNK_SIZE, blob.size);
      const bytes = await blob.slice(position, end).arrayBuffer();
      if (cancelled) return;
      position = end;
      controller.enqueue(new Uint8Array(bytes));
    },
    cancel() {
      cancelled = true;
    },
  });
}
