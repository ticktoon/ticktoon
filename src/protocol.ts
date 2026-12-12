export const PROTOCOL_VERSION = '3.0' as const;

export interface CueChar {
  text: string;
  start: number;
  end: number;
}

export interface Cue {
  text: string;
  start: number;
  end: number;
  /** Absolute character timing for caption templates and other code that draws text. */
  chars: readonly CueChar[];
}

export type FilmResourceType = 'image' | 'font' | 'video' | 'data';

/**
 * An external asset the film reads synchronously. Video is declared here too:
 * `api.video(name)` returns the decoded frame at the current time.
 * Data resources are fetched as raw bytes; parsing is left to the film's own code.
 */
export interface FilmResource {
  type: FilmResourceType;
  /** Lookup key for api.img() / api.data() / api.video(), or FontFace family for fonts. */
  name: string;
  src: string;
  /** Video only: source-time offset in seconds the film starts reading from. Defaults to 0. */
  start?: number;
}

/** Host capabilities a film can require. The host loads them before the film runs. */
export type FilmCapability = 'three';

/**
 * Sound event on the audio timeline. Audio is not a film resource: no frame
 * reads it, the mixer does. Overlapping events simply sum.
 *
 * Music and narration are each one event spanning the whole film. Sound effects
 * never appear here: they are written inside `tick(frame)` and synthesized per
 * block, so their trigger and their waveform come from the same call.
 */
export interface AudioEvent {
  /** Optional stable label used in error messages. */
  id?: string;
  src: string;
  /** Start in seconds, measured from the first frame. */
  at: number;
  duration: number;
  role?: 'narration' | 'bgm' | 'sfx';
  /** Normalized to [0, 1]. Defaults to 1. */
  volume?: number;
  /** Source-time offset in seconds. Defaults to 0. */
  sourceStart?: number;
  /** Linear ramp in seconds from the event start. Defaults to 0. */
  fadeIn?: number;
  /** Linear ramp in seconds ending at the event end. Defaults to 0. */
  fadeOut?: number;
}

/** Audio event with every default applied. */
export interface RuntimeAudioEvent {
  id: string;
  src: string;
  at: number;
  duration: number;
  role: 'narration' | 'bgm' | 'sfx';
  volume: number;
  sourceStart: number;
  fadeIn: number;
  fadeOut: number;
}

/**
 * The whole film, as an author writes it. There is no scene list and no
 * relative time: one `code` string is the body of `tick(frame)`, and every
 * picture is a function of the absolute frame number.
 */
export interface Film {
  version?: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps?: number;
  duration: number;
  /** Canvas fill behind every frame. Use 'transparent' to let the host background through. */
  background?: string;
  /** Deterministic seed for api.rng(). */
  seed?: number;
  /** Body of tick(frame). Compiled once; called once per frame. */
  code: string;
  /** Narration lines in absolute time, ordered. */
  cues?: Cue[];
  resources?: FilmResource[];
  /** Capabilities this film needs, e.g. ['three']. Empty or absent means Canvas 2D only. */
  needs?: FilmCapability[];
  /** Music and narration tracks. Sound effects are not events: tick() writes them. */
  audio?: AudioEvent[];
}

/** The film as the runtime sees it: every default applied, frame count resolved. */
export interface RuntimeFilm {
  version: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps: number;
  duration: number;
  /** Largest valid frame number plus one: `round(duration × fps)`. */
  totalFrames: number;
  background: string;
  seed: number;
  code: string;
  cues: Cue[];
  resources?: FilmResource[];
  needs: FilmCapability[];
  audio: RuntimeAudioEvent[];
}
