import { canEncodeAudio, Quality } from 'mediabunny';

export type AacEncoderBackend = 'native' | 'wasm';

export interface AacEncoderOptions {
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
}

let wasmLoading: Promise<void> | null = null;

/** Keep the output codec fixed to AAC-LC and fall back only the encoder backend. */
export async function resolveAacEncoder(options: AacEncoderOptions = {}): Promise<AacEncoderBackend> {
  const sampleRate = options.sampleRate ?? 48000;
  const channels = options.channels ?? 2;
  const bitrate = options.bitrate ?? 128_000;
  if (await supportsNativeAac(sampleRate, channels, bitrate)) return 'native';

  wasmLoading ??= import('@mediabunny/aac-encoder').then(({ registerAacEncoder }) => {
    registerAacEncoder();
  });
  try {
    await wasmLoading;
  } catch (error) {
    wasmLoading = null;
    throw new Error(`Unable to load the AAC encoder fallback: ${(error as Error).message}`, { cause: error });
  }

  const supported = await canEncodeAudio('aac', {
    sampleRate,
    numberOfChannels: channels,
    quality: new Quality({ bitrate }),
  });
  if (!supported) throw new Error('AAC-LC encoding is unavailable through both native and WASM encoders');
  return 'wasm';
}

async function supportsNativeAac(sampleRate: number, channels: number, bitrate: number): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false;
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels: channels,
    bitrate,
  };
  try {
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return false;
    // Some implementations report support but reject the same configuration synchronously.
    const encoder = new AudioEncoder({ output: () => {}, error: () => {} });
    try {
      encoder.configure(config);
    } finally {
      if (encoder.state === 'configured') encoder.close();
    }
    return true;
  } catch {
    return false;
  }
}
