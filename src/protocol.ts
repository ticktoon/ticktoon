export const PROTOCOL_VERSION = '1.0' as const;

export interface CueChar {
  text: string;
  start: number;
  end: number;
}

export interface Cue {
  text: string;
  start: number;
  end: number;
  /** Scene-relative character timing for caption templates and other code scenes. */
  chars: readonly CueChar[];
}

export type ClipResourceType = 'image' | 'font' | 'video' | 'data';

/**
 * An external asset a scene reads synchronously. Video is declared here too:
 * `api.video(name)` returns the decoded frame at the current scene time.
 * Data resources are fetched as raw bytes; parsing is left to the scene's own code.
 */
export interface ClipResource {
  type: ClipResourceType;
  /** Lookup key for api.img() / api.data() / api.video(), or FontFace family for fonts. */
  name: string;
  src: string;
  /** Video only: source-time offset in seconds this scene starts reading from. Defaults to 0. */
  start?: number;
}

/** Host capabilities a scene can require. The host loads them before the scene runs. */
export type SceneCapability = 'three';

/**
 * Authored scene: one contiguous slice of the picture. Scenes carry no absolute
 * start; their order defines the timeline and `duration` defines its length.
 */
export interface Scene {
  id: string;
  duration: number;
  /** Canvas fill behind the scene. Use 'transparent' to let the host background through. */
  background?: string;
  /** Deterministic seed for api.rng(). */
  seed?: number;
  code: string;
  cues?: Cue[];
  resources?: ClipResource[];
  /** Capabilities this scene needs, e.g. ['three']. Empty or absent means Canvas 2D only. */
  needs?: SceneCapability[];
}

/**
 * Sound event on the audio timeline. Audio is not a scene resource: no frame
 * reads it, the mixer does. Overlapping events simply sum.
 */
export interface AudioEvent {
  /** Optional stable label used in error messages. */
  id?: string;
  src: string;
  /** Composition-absolute start in seconds. */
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

/** Scene as the runtime sees it: absolute start and picture size resolved. */
export interface RuntimeScene {
  id: string;
  start: number;
  duration: number;
  width: number;
  height: number;
  background: string;
  seed: number;
  code: string;
  cues: Cue[];
  resources?: ClipResource[];
  needs: SceneCapability[];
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

/** Composition as the runtime sees it: every default applied, scenes timed. */
export interface RuntimeComposition {
  version: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps: number;
  duration: number;
  /** Picture, in playback order. Scenes are contiguous and cover the full duration. */
  scenes: RuntimeScene[];
  /** Sound, as a flat event list. Order is irrelevant; overlaps mix. */
  audio: RuntimeAudioEvent[];
}

/**
 * Composition as an author writes it: no absolute times, no resolved sizes.
 * Both hosts and generated code can produce this shape directly.
 */
export interface Composition {
  version?: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps?: number;
  duration: number;
  scenes: Scene[];
  audio?: AudioEvent[];
}
