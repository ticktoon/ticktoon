/**
 * The authoring surface of a film: types only, no runtime.
 *
 * This is what `import type { FilmApi } from 'ticktoon/film'` resolves to. It is
 * deliberately narrower than the engine's internal `FilmApi` — host plumbing is
 * omitted — because the point of publishing it is that an author can be told
 * what exists without reading the engine.
 *
 * A type error here lands while the file is being edited. A runtime error only
 * lands after a capture round trip, so the types are the cheaper of the two.
 */
import type { Cue, FilmResourceType } from '../protocol.js';
import type { FilmApi as EngineFilmApi, FilmCanvas } from './code-film.js';
import type { ModelOptions } from './model-manager.js';
import type { ThreeLayer, ThreeLayerOptions, ThreeModule, ThreeRenderer } from './three-layer.js';

export type {
  Cue,
  FilmCanvas,
  FilmResourceType,
  ModelOptions,
  ThreeLayer,
  ThreeLayerOptions,
  ThreeModule,
  ThreeRenderer,
};

/**
 * Resource names declared in `ticktoon.json`, mapped to their declared type.
 *
 * `npx ticktoon init` writes and refreshes a `ticktoon.resources.d.ts` beside the film that
 * augments this interface, so `api.image('logo')` is checked against the files
 * the project actually has. Add a resource to `ticktoon.json` and re-run
 * `npx ticktoon init` to regenerate it.
 */
export interface ResourceMap {}

type KeysMatching<Source, Value> = {
  [Key in keyof Source]-?: Source[Key] extends Value ? Key : never;
}[keyof Source];

/**
 * A declared name of the given kind. When a project declares no resource of
 * that kind the check falls back to `string`: a stricter `never` would block
 * the call entirely and produce a message nobody can act on.
 */
export type ResourceName<Kind extends FilmResourceType> = keyof ResourceMap extends never
  ? string
  : KeysMatching<ResourceMap, Kind> extends never
    ? string
    : KeysMatching<ResourceMap, Kind>;

/** Monophonic PCM a film hands to the engine. */
export interface PcmSound {
  /** Samples in [-1, 1]. The engine never invents or parses sound on its own. */
  data: Float32Array;
  /** Source sample rate. Defaults to 48000, which needs no resampling. */
  rate?: number;
  /** Playback length in seconds. Defaults to the buffer's own length. */
  dur?: number;
  /** Linear gain. Defaults to 1. */
  gain?: number;
  /** -1 hard left to 1 hard right. Defaults to 0. */
  pan?: number;
  /** Repeat the buffer to fill `dur`. Defaults to false. */
  loop?: boolean;
}

/**
 * Where a film puts sound.
 *
 * The engine owns scheduling, resampling, mixing and export. The film owns every
 * sample, which is why no voice, instrument or music bed is built in.
 */
export interface FilmAudio {
  sfx(type: 'pcm', params: PcmSound): void;
}

/**
 * The API a film sees. Same members as the engine's, minus host plumbing, with
 * resource lookups narrowed to the names the project declared.
 */
export type FilmApi = Omit<EngineFilmApi, 'image' | 'data' | 'video'> & {
  /** Ready image; a cache miss interrupts the frame and retries it, so never null-check. */
  image(name: ResourceName<'image'>): CanvasImageSource;
  /** Raw bytes of a declared data resource. */
  data(name: ResourceName<'data'>): Uint8Array;
  /** Decoded frame at an explicit source time in seconds. */
  video(name: ResourceName<'video'>, sourceTime: number): CanvasImageSource;
};

/** The three values in scope inside `tick(frame)`. Nothing else is. */
export interface FilmContext {
  ctx: CanvasRenderingContext2D;
  api: FilmApi;
  audio: FilmAudio;
}

/** The shape of the entry module. */
export interface FilmModule {
  tick(frame: number): unknown;
}
