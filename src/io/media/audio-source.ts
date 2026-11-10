import type { RuntimeAudioEvent } from '../../protocol.js';
import { TicktoonError } from '../../runtime/errors.js';
import { audioGain } from './audio-gain.js';

export const AUDIO_SAMPLE_RATE = 48_000;
export const AUDIO_CHANNEL_COUNT = 2;

let decodeContext: AudioContext | null = null;

function audioContext(): AudioContext {
  decodeContext ??= new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE });
  return decodeContext;
}

/**
 * One decoded file, shared by every event that names the same source. Decoding
 * is the expensive part of audio, so it happens once per file, not per event.
 */
export class AudioFile {
  readonly ready: Promise<void>;
  private channels: Float32Array[] = [];

  constructor(readonly src: string) {
    this.ready = this.load();
  }

  channel(index: number): Float32Array | null {
    return this.channels[index] ?? null;
  }

  get channelCount(): number {
    return this.channels.length;
  }

  get length(): number {
    return this.channels[0]?.length ?? 0;
  }

  destroy(): void {
    this.channels = [];
  }

  private async load(): Promise<void> {
    const response = await fetch(this.src);
    if (!response.ok) {
      throw new TicktoonError(`Audio fetch failed: HTTP ${response.status}`, { resourceId: this.src });
    }
    const bytes = await response.arrayBuffer();
    const decoded = await audioContext().decodeAudioData(bytes);
    this.channels = Array.from(
      { length: decoded.numberOfChannels },
      (_, channel) => decoded.getChannelData(channel).slice(),
    );
  }
}

/** Deterministic, absolute-time PCM reads for one event over a shared file. */
export class AudioEventSource {
  readonly ready: Promise<void>;
  private readonly file: AudioFile;
  private sourceOffset = 0;

  constructor(private readonly data: RuntimeAudioEvent, file: AudioFile) {
    this.file = file;
    this.ready = file.ready.then(() => {
      this.sourceOffset = Math.ceil(this.data.sourceStart * AUDIO_SAMPLE_RATE);
    });
  }

  /** Read a half-open event-local time interval in microseconds. */
  read(fromUs: number, toUs: number): Float32Array[] {
    if (toUs <= fromUs || this.file.channelCount === 0) return [];
    const first = timeToSample(fromUs);
    const end = timeToSample(toUs);
    const count = Math.max(0, end - first);
    if (count === 0) return [];

    const loop = this.data.role === 'bgm';
    const sourceLength = this.file.length;
    if (sourceLength === 0) return [];
    const faded = this.data.fadeIn > 0 || this.data.fadeOut > 0;
    const output: Float32Array[] = [];
    for (let channel = 0; channel < AUDIO_CHANNEL_COUNT; channel += 1) {
      const data = this.file.channel(channel) ?? this.file.channel(0);
      if (!data) break;
      const samples = new Float32Array(count);
      if (loop) {
        const loopLength = Math.max(1, sourceLength - this.sourceOffset);
        for (let index = 0; index < count; index += 1) {
          const sourceIndex = this.sourceOffset + ((first + index) % loopLength);
          samples[index] = (data[sourceIndex] ?? 0) * this.gainAt(first + index, faded);
        }
      } else {
        const sourceFirst = this.sourceOffset + first;
        samples.set(data.subarray(sourceFirst, sourceFirst + count));
        if (this.data.volume !== 1 || faded) {
          for (let index = 0; index < samples.length; index += 1) {
            samples[index] = (samples[index] ?? 0) * this.gainAt(first + index, faded);
          }
        }
      }
      output.push(samples);
    }
    if (output.length === 1 && output[0]) output.push(output[0]);
    return output;
  }

  destroy(): void {
    // The shared file outlives this event.
  }

  private gainAt(sampleIndex: number, faded: boolean): number {
    return faded ? audioGain(this.data, sampleIndex / AUDIO_SAMPLE_RATE) : this.data.volume;
  }
}

function timeToSample(timeUs: number): number {
  return Math.max(0, Math.ceil((timeUs / 1e6) * AUDIO_SAMPLE_RATE));
}
