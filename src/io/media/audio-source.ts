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

  /**
   * Read a half-open interval in event-local samples, always returning exactly
   * `toSample - fromSample` samples per channel.
   *
   * The caller works in samples, never in seconds, so a block boundary is exact:
   * a sound starting at 0.5 s with 48 kHz begins at sample 24000, the first
   * sample of block 15 at 30 fps, and it is audible in that very block. Samples
   * outside the event are zero rather than trimmed, so one quiet block can never
   * shift every later block.
   */
  read(fromSample: number, toSample: number): Float32Array[] {
    const from = Math.trunc(fromSample);
    const to = Math.trunc(toSample);
    const count = to - from;
    if (count <= 0 || this.file.channelCount === 0) return [];
    const eventSamples = Math.round(this.data.duration * AUDIO_SAMPLE_RATE);
    const sourceLength = this.file.length;
    if (eventSamples <= 0 || sourceLength === 0) return [];

    const loop = this.data.role === 'bgm';
    const faded = this.data.fadeIn > 0 || this.data.fadeOut > 0;
    const plainGain = this.data.volume !== 1 || faded;
    const lo = Math.max(0, from);
    const hi = Math.min(eventSamples, to);
    const output: Float32Array[] = [];

    for (let channel = 0; channel < AUDIO_CHANNEL_COUNT; channel += 1) {
      const data = this.file.channel(channel) ?? this.file.channel(0);
      if (!data) break;
      const samples = new Float32Array(count);
      if (hi > lo) {
        if (loop) {
          const loopLength = Math.max(1, sourceLength - this.sourceOffset);
          for (let local = lo; local < hi; local += 1) {
            const sourceIndex = this.sourceOffset + (local % loopLength);
            samples[local - from] = (data[sourceIndex] ?? 0) * this.gainAt(local, faded);
          }
        } else {
          const sourceFirst = this.sourceOffset + lo;
          const take = Math.min(hi - lo, Math.max(0, sourceLength - sourceFirst));
          if (take > 0) {
            const target = samples.subarray(lo - from, lo - from + take);
            target.set(data.subarray(sourceFirst, sourceFirst + take));
            if (plainGain) {
              for (let index = 0; index < take; index += 1) {
                target[index] = (target[index] ?? 0) * this.gainAt(lo + index, faded);
              }
            }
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
