import {
  PROTOCOL_VERSION,
  type AudioEvent,
  type Cue,
  type FilmResource,
  type FilmResourceType,
  type RuntimeAudioEvent,
  type RuntimeFilm,
} from '../protocol.js';
import { TicktoonError } from './errors.js';

const TIME_EPSILON = 1e-6;
const DEFAULT_BACKGROUND = '#000000';
const DEFAULT_FPS = 30;
const DEFAULT_SEED = 0;
const DEFAULT_ROLE = 'narration';
const DEFAULT_VOLUME = 1;
const RESOURCE_TYPES: readonly FilmResourceType[] = ['image', 'font', 'video', 'data'];

/**
 * Validates runtime input, applying only documented defaults.
 *
 * A film carries absolute time throughout, so there is nothing to accumulate:
 * no scene order, no per-scene start, no sum check against duration.
 */
export function validateFilm(input: unknown): RuntimeFilm {
  const root = record(input, 'Film must be an object');
  const version = root.version === undefined ? PROTOCOL_VERSION : root.version;
  if (version !== PROTOCOL_VERSION) fail(`Unsupported protocol version: ${String(version)}`);
  const width = positive(root.width, 'width');
  const height = positive(root.height, 'height');
  const fps = root.fps === undefined ? DEFAULT_FPS : positive(root.fps, 'fps');
  if (!Number.isInteger(fps)) fail('fps must be an integer');
  const duration = positive(root.duration, 'duration');
  if (typeof root.code !== 'string') fail('code must be a string');
  if (!root.code.trim()) fail('code must not be empty');
  if (root.sourceMap !== undefined && (typeof root.sourceMap !== 'string' || !root.sourceMap.trim())) {
    fail('sourceMap must be a non-empty source-map JSON string');
  }

  const background = root.background === undefined
    ? DEFAULT_BACKGROUND
    : nonEmptyString(root.background, 'background');
  const seed = root.seed === undefined ? DEFAULT_SEED : finite(root.seed, 'seed');
  const cues = root.cues === undefined ? [] : validateCues(root.cues, duration);
  const resources = validateResources(root.resources);
  const audio = validateAudio(root.audio, duration);
  const totalFrames = Math.round(duration * fps);
  if (totalFrames < 1) fail(`duration × fps must cover at least one frame (got ${totalFrames})`);

  return {
    version: PROTOCOL_VERSION,
    width,
    height,
    fps,
    duration,
    totalFrames,
    background,
    seed,
    sound: usesSfx(root.code),
    code: root.code,
    ...(root.sourceMap !== undefined ? { sourceMap: root.sourceMap } : {}),
    cues,
    ...(resources ? { resources } : {}),
    audio,
  };
}

/**
 * Export has to allocate the audio track before the first frame runs, so it
 * cannot wait to observe sfx. Detect the documented call in the source instead:
 * a false positive only adds a silent track, while an alias would be missed and
 * is therefore not part of the API.
 */
const SFX_CALL = /\baudio\s*\.\s*sfx\s*\(/;
function usesSfx(code: string): boolean {
  return SFX_CALL.test(code);
}

function validateResources(input: unknown): FilmResource[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) fail('resources must be an array');
  const names = new Set<string>();
  for (const resource of input) {
    const value = record(resource, 'Resource must be an object');
    const type = nonEmptyString(value.type, 'resource.type') as FilmResourceType;
    if (!RESOURCE_TYPES.includes(type)) fail(`Unknown resource type: ${type}`);
    const name = nonEmptyString(value.name, 'resource.name');
    const key = `${type}:${name}`;
    if (names.has(key)) fail(`Duplicate ${type} resource name: ${name}`);
    names.add(key);
    nonEmptyString(value.src, 'resource.src');
    if (value.start !== undefined) {
      fail('resource.start was removed; pass an explicit sourceTime to api.video(name, sourceTime)');
    }
  }
  return input as FilmResource[];
}

function validateCues(input: unknown, limit: number): Cue[] {
  if (!Array.isArray(input)) fail('cues must be an array');
  for (const rawCue of input) {
    const cue = record(rawCue, 'Cue must be an object') as unknown as Cue;
    if (typeof cue.text !== 'string') fail('cue.text must be a string');
    const start = nonNegative(cue.start, 'cue.start');
    const end = nonNegative(cue.end, 'cue.end');
    if (end < start || end > limit + TIME_EPSILON) fail(`Invalid cue interval [${start}, ${end}]`);
    if (!Array.isArray(cue.chars)) fail('cue.chars must be an array');
    for (const rawChar of cue.chars) {
      const char = record(rawChar, 'Cue char must be an object');
      if (typeof char.text !== 'string') fail('cue.char.text must be a string');
      const charStart = nonNegative(char.start, 'cue.char.start');
      const charEnd = nonNegative(char.end, 'cue.char.end');
      if (charStart < start - TIME_EPSILON || charEnd < charStart || charEnd > end + TIME_EPSILON) {
        fail(`Invalid cue char interval [${charStart}, ${charEnd}] within [${start}, ${end}]`);
      }
    }
  }
  return input as Cue[];
}

function validateAudio(input: unknown, duration: number): RuntimeAudioEvent[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) fail('audio must be an array');
  const ids = new Set<string>();
  const output: RuntimeAudioEvent[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const event = record(input[index], 'Audio event must be an object') as unknown as AudioEvent;
    const id = event.id === undefined ? `audio[${index}]` : nonEmptyString(event.id, 'audio.id');
    if (ids.has(id)) fail(`Duplicate audio event id: ${id}`, id);
    ids.add(id);
    const src = nonEmptyString(event.src, 'audio.src', id);
    const at = nonNegative(event.at, 'audio.at', id);
    const length = positive(event.duration, 'audio.duration', id);
    if (at + length > duration + TIME_EPSILON) fail('Audio event ends after film duration', id);
    const role = event.role === undefined ? DEFAULT_ROLE : event.role;
    if (!['narration', 'bgm', 'sfx'].includes(String(role))) fail(`Unknown audio role: ${String(role)}`, id);
    const volume = event.volume === undefined ? DEFAULT_VOLUME : finite(event.volume, 'audio.volume', id);
    if (volume < 0 || volume > 1) fail('audio.volume must be normalized to [0, 1]', id);
    const sourceStart = event.sourceStart === undefined ? 0 : nonNegative(event.sourceStart, 'audio.sourceStart', id);
    const fadeIn = event.fadeIn === undefined ? 0 : nonNegative(event.fadeIn, 'audio.fadeIn', id);
    const fadeOut = event.fadeOut === undefined ? 0 : nonNegative(event.fadeOut, 'audio.fadeOut', id);
    output.push({
      id,
      src,
      at,
      duration: length,
      role: role as RuntimeAudioEvent['role'],
      volume,
      sourceStart,
      fadeIn,
      fadeOut,
    });
  }
  return output;
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(message);
  return value as Record<string, unknown>;
}

function finite(value: unknown, field: string, eventId?: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field} must be finite`, eventId);
  return value;
}

function positive(value: unknown, field: string, eventId?: string): number {
  const number = finite(value, field, eventId);
  if (number <= 0) fail(`${field} must be > 0`, eventId);
  return number;
}

function nonNegative(value: unknown, field: string, eventId?: string): number {
  const number = finite(value, field, eventId);
  if (number < 0) fail(`${field} must be >= 0`, eventId);
  return number;
}

function nonEmptyString(value: unknown, field: string, eventId?: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${field} must be a non-empty string`, eventId);
  return value;
}

function fail(message: string, eventId?: string): never {
  throw new TicktoonError(message, { ...(eventId !== undefined ? { audioEventId: eventId } : {}) });
}
