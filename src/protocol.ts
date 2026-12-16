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

/** Core resource kinds known to the engine; hosts may declare additional string types. */
export type CoreFilmResourceType = 'image' | 'font' | 'video' | 'data';

/**
 * The known kinds are kept for editor hints, but the protocol does not reject
 * extension types. Each consumer checks the kind it knows how to use.
 */
export type FilmResourceType = CoreFilmResourceType | (string & {});

/**
 * An external asset declaration. Images and data are read synchronously by the
 * film, video frames are decoded by the host, and fonts become CSS families.
 * Additional types may be consumed by host adapters rather than by the core.
 */
export interface FilmResource {
  type: FilmResourceType;
  /** Lookup key for the corresponding frame API, or the FontFace family for fonts. */
  name: string;
  src: string;
}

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
 * relative time: one `code` factory produces the single `tick(frame)`, and
 * every picture is a function of the absolute frame number.
 */
export interface Film {
  version?: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps?: number;
  duration: number;
  /** Canvas fill behind every frame. Use 'transparent' to let the host background through. */
  background?: string;
  /** Deterministic seed for api.random(). */
  seed?: number;
  /**
   * Film factory body, evaluated once after resources load. It must declare
   * `function tick(frame)`; top-level constants and helpers are shared by all
   * frames, while frame/t may only be read while tick is executing.
   */
  code: string;
  /** Optional source-map JSON for the bundled factory, produced by ticktoon/compiler. */
  sourceMap?: string;
  /** Narration lines in absolute time, ordered. */
  cues?: Cue[];
  resources?: FilmResource[];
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
  sound: boolean;
  code: string;
  sourceMap?: string;
  cues: Cue[];
  resources?: FilmResource[];
  audio: RuntimeAudioEvent[];
}
