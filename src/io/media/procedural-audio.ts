import type { FilmAudioSink } from '../../film/code-film.js';

/**
 * Code-authored audio playback. The engine owns no sounds and no presets: the
 * film generates PCM (plain `Float32Array`) and hands it to `audio.sfx('pcm')`.
 * This module only schedules, resamples, fades, mixes and previews that PCM, so
 * a frame sounds the same in export and in the browser.
 */
export const AUDIO_SAMPLE_RATE = 48_000;

type Params = Readonly<Record<string, unknown>>;

function num(params: Params, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

interface PcmEvent {
  /** Mono PCM authored by the film or loaded from a project asset. */
  data: Float32Array;
  rate: number;
  gain: number;
  pan: number;
  /** Playback length in output frames at 48 kHz. */
  frames: number;
  loop: boolean;
}

function readEvent(params: Params): PcmEvent | null {
  const data = params.data;
  if (!(data instanceof Float32Array) || data.length === 0) return null;
  const rate = Math.max(1, num(params, 'rate', AUDIO_SAMPLE_RATE));
  const duration = Math.max(0, num(params, 'dur', data.length / rate));
  const frames = Math.round(duration * AUDIO_SAMPLE_RATE);
  if (frames <= 0) return null;
  return {
    data,
    rate,
    gain: Math.max(0, num(params, 'gain', 1)),
    pan: Math.max(-1, Math.min(1, num(params, 'pan', 0))),
    frames,
    loop: params.loop === true,
  };
}

/** One output sample, with linear resampling to 48 kHz and a 5 ms tail fade. */
function sampleAt(event: PcmEvent, outputIndex: number): number {
  if (outputIndex < 0 || outputIndex >= event.frames) return 0;
  const srcPos = (outputIndex * event.rate) / AUDIO_SAMPLE_RATE;
  const length = event.data.length;
  let pos: number;
  if (event.loop) {
    pos = srcPos % length;
  } else {
    if (srcPos >= length) return 0;
    pos = srcPos;
  }
  const index = Math.floor(pos);
  const fraction = pos - index;
  const a = event.data[index % length] ?? 0;
  const nextIndex = event.loop ? (index + 1) % length : index + 1;
  const b = event.data[nextIndex] ?? 0;
  let value = a + (b - a) * fraction;
  const fadeFrames = Math.min(event.frames, Math.round(0.005 * AUDIO_SAMPLE_RATE));
  if (fadeFrames > 0 && outputIndex >= event.frames - fadeFrames) {
    value *= (event.frames - outputIndex) / fadeFrames;
  }
  return value;
}

/**
 * Collects `audio.sfx('pcm', …)` events fired during export and slices their
 * PCM into 48 kHz blocks aligned with the video frames.
 */
export function createSfxTrack(fps: number): {
  sink: FilmAudioSink;
  slice(frame: number, blockSize: number): Float32Array[][];
} {
  interface Entry {
    start: number;
    event: PcmEvent;
  }
  const blockSize = Math.max(1, Math.round(AUDIO_SAMPLE_RATE / fps));
  const entries: Entry[] = [];
  let currentFrame = 0;
  const sink: FilmAudioSink = {
    beginBlock(frame) {
      currentFrame = frame;
    },
    sfx(type, params) {
      if (type !== 'pcm') return;
      const event = readEvent(params ?? {});
      if (!event) return;
      entries.push({ start: Math.round(currentFrame * blockSize), event });
    },
  };

  return {
    sink,
    slice(frame, size) {
      const from = Math.round(frame * blockSize);
      const tracks: Float32Array[][] = [];
      for (const entry of entries) {
        const lo = Math.max(from, entry.start);
        const hi = Math.min(from + size, entry.start + entry.event.frames);
        if (hi <= lo) continue;
        const left = new Float32Array(size);
        const right = new Float32Array(size);
        const panLeft = Math.cos(((entry.event.pan + 1) * Math.PI) / 4);
        const panRight = Math.sin(((entry.event.pan + 1) * Math.PI) / 4);
        for (let index = lo; index < hi; index += 1) {
          const value = sampleAt(entry.event, index - entry.start) * entry.event.gain;
          left[index - from] = value * panLeft;
          right[index - from] = value * panRight;
        }
        tracks.push([left, right]);
      }
      return tracks;
    },
  };
}

export interface PreviewAudioSink {
  sink: FilmAudioSink;
  /** Call from a user gesture so the browser allows playback. */
  resume(): void;
  /** Silence (and stop) outside playback/scrubbing. */
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

/** Browser preview: the same PCM through Web Audio. */
export function createPreviewAudioSink(): PreviewAudioSink {
  let context: AudioContext | null = null;
  let enabled = false;
  let frame = -1;
  const fired = new Set<string>();
  const active = new Set<AudioBufferSourceNode>();
  const ids = new WeakMap<object, number>();
  let nextId = 1;

  const dataId = (data: Float32Array): number => {
    let id = ids.get(data);
    if (id === undefined) {
      id = nextId;
      nextId += 1;
      ids.set(data, id);
    }
    return id;
  };

  const ensure = (): AudioContext => {
    context ??= new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE });
    return context;
  };

  const stopAll = (): void => {
    for (const source of active) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    active.clear();
  };

  const sink: FilmAudioSink = {
    beginBlock(next) {
      if (next !== frame) {
        frame = next;
        fired.clear();
      }
    },
    sfx(type, params) {
      if (!enabled || type !== 'pcm') return;
      const event = readEvent(params ?? {});
      if (!event) return;
      const key = `pcm:${dataId(event.data)}:${event.gain}:${event.frames}:${event.loop}`;
      if (fired.has(key)) return;
      fired.add(key);
      const ctx = ensure();

      const buffer = ctx.createBuffer(1, event.data.length, event.rate);
      buffer.getChannelData(0).set(event.data);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = event.loop;
      const gain = ctx.createGain();
      gain.gain.value = event.gain;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = event.pan;
        source.connect(gain).connect(panner).connect(ctx.destination);
      } else {
        source.connect(gain).connect(ctx.destination);
      }
      source.onended = () => active.delete(source);
      active.add(source);
      source.start(0, 0, event.frames / AUDIO_SAMPLE_RATE);
    },
  };

  return {
    sink,
    resume() {
      const ctx = ensure();
      if (ctx.state !== 'running') void ctx.resume();
    },
    setEnabled(value) {
      enabled = value;
      if (!value) stopAll();
    },
    dispose() {
      stopAll();
      if (!context) return;
      const ctx = context;
      context = null;
      void ctx.close().catch(() => {});
    },
  };
}
