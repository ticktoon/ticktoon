export interface AacEncodedOutput {
  chunk: EncodedAudioChunk;
  metadata?: EncodedAudioChunkMetadata;
}
export interface AacEncoderLike {
  encode(channels: readonly Float32Array[], timestampUs: number): void;
  flush(): Promise<void>;
  close(): void;
}
export interface AacEncoderOptions {
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
  onOutput(output: AacEncodedOutput): void;
  onError(error: unknown): void;
  /** Lazy host-supplied small wasm encoder; no fallback payload is bundled into the core. */
  loadFallback?: () => Promise<AacEncoderLike>;
}

/** Native AAC first, with an explicit host-supplied fallback when native AAC is unavailable. */
export async function createAacEncoder(options: AacEncoderOptions): Promise<AacEncoderLike> {
  const sampleRate = options.sampleRate ?? 48000;
  const channels = options.channels ?? 2;
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels: channels,
    bitrate: options.bitrate ?? 128_000,
  };
  let nativeSupported = false;
  if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
    try { nativeSupported = Boolean((await AudioEncoder.isConfigSupported(config)).supported); } catch { /* use the explicit fallback below */ }
  }
  if (nativeSupported) return new NativeAacEncoder(config, options);
  if (options.loadFallback) return options.loadFallback();
  throw new Error('Native AAC is unavailable and no lazy wasm AAC fallback was supplied; provide loadFallback or select the Opus export path');
}

class NativeAacEncoder implements AacEncoderLike {
  private readonly encoder: AudioEncoder;
  private readonly sampleRate: number;
  private readonly channelCount: number;
  private closed = false;

  constructor(config: AudioEncoderConfig, options: AacEncoderOptions) {
    this.sampleRate = config.sampleRate;
    this.channelCount = config.numberOfChannels;
    this.encoder = new AudioEncoder({
      output: (chunk, metadata) => options.onOutput({ chunk, ...(metadata ? { metadata } : {}) }),
      error: (error) => options.onError(error),
    });
    this.encoder.configure(config);
  }

  encode(channels: readonly Float32Array[], timestampUs: number): void {
    if (this.closed) throw new Error('Cannot encode with a closed AAC encoder');
    if (channels.length !== this.channelCount || !channels.length || channels.some((channel) => channel.length !== channels[0]!.length)) {
      throw new Error(`AAC input must contain ${this.channelCount} equally sized planar channels`);
    }
    const frames = channels[0]!.length;
    if (!frames) throw new Error('AAC input must contain at least one audio frame');
    const data = new Float32Array(frames * channels.length);
    for (let channel = 0; channel < channels.length; channel += 1) data.set(channels[channel]!, channel * frames);
    const audio = new AudioData({
      format: 'f32-planar',
      sampleRate: this.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: channels.length,
      timestamp: Math.round(timestampUs),
      data,
    });
    try { this.encoder.encode(audio); }
    finally { audio.close(); }
  }

  async flush(): Promise<void> {
    if (!this.closed) await this.encoder.flush();
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.encoder.close();
  }
}
