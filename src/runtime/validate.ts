import {
  PROTOCOL_VERSION,
  type AudioEvent,
  type ClipResource,
  type Cue,
  type RuntimeAudioEvent,
  type RuntimeComposition,
  type RuntimeScene,
  type Scene,
} from '../protocol.js';
import { TicktoonError } from './errors.js';

const TIME_EPSILON = 1e-6;
const DEFAULT_BACKGROUND = '#000000';
const DEFAULT_ROLE = 'narration';
const DEFAULT_VOLUME = 1;

/**
 * Validates runtime input, applying only documented defaults. Scenes are ordered:
 * their starts are accumulated here so authored data never carries absolute time.
 */
export function validateComposition(input: unknown): RuntimeComposition {
  const root = record(input, 'Composition must be an object');
  const version = root.version === undefined ? PROTOCOL_VERSION : root.version;
  if (version !== PROTOCOL_VERSION) fail(`Unsupported protocol version: ${String(version)}`);
  const width = positive(root.width, 'width');
  const height = positive(root.height, 'height');
  const fps = root.fps === undefined ? 30 : positive(root.fps, 'fps');
  if (!Number.isInteger(fps)) fail('fps must be an integer');
  const duration = positive(root.duration, 'duration');
  if (!Array.isArray(root.scenes)) fail('scenes must be an array');
  if (root.scenes.length === 0) fail('scenes must contain at least one scene');

  const scenes: RuntimeScene[] = [];
  const sceneIds = new Set<string>();
  let cursor = 0;
  for (const rawScene of root.scenes) {
    const scene = validateScene(rawScene, width, height);
    if (sceneIds.has(scene.id)) fail(`Duplicate scene id: ${scene.id}`, scene.id);
    sceneIds.add(scene.id);
    scenes.push({ ...scene, start: cursor, width, height });
    cursor += scene.duration;
  }
  if (Math.abs(cursor - duration) > TIME_EPSILON) {
    fail(`duration ${duration} does not match the sum of scene durations ${cursor}`);
  }

  const audio = validateAudio(root.audio, duration);

  return { version: PROTOCOL_VERSION, width, height, fps, duration, scenes, audio };
}

/** Scene shape after defaults, before the runtime adds start and picture size. */
interface AuthoredScene {
  id: string;
  duration: number;
  background: string;
  seed: number;
  code: string;
  cues: Cue[];
  resources?: ClipResource[];
  needs: RuntimeScene['needs'];
}

function validateScene(input: unknown, width: number, height: number): AuthoredScene {
  const scene = record(input, 'Scene must be an object');
  const id = nonEmptyString(scene.id, 'scene.id');
  const duration = positive(scene.duration, 'scene.duration', id);
  if (typeof scene.code !== 'string') fail('scene.code must be a string', id);
  const background = scene.background === undefined
    ? DEFAULT_BACKGROUND
    : nonEmptyString(scene.background, 'scene.background', id);
  const seed = scene.seed === undefined ? 0 : finite(scene.seed, 'scene.seed', id);
  const cues = scene.cues === undefined ? [] : validateCues(scene.cues, duration, id);
  validateNeeds(scene.needs, id);
  validateResources(scene.resources, id);

  return {
    id,
    duration,
    code: scene.code,
    background,
    seed,
    cues,
    ...(Array.isArray(scene.resources) ? { resources: scene.resources as ClipResource[] } : {}),
    needs: Array.isArray(scene.needs) ? scene.needs as RuntimeScene['needs'] : [],
  };
}

function validateNeeds(needs: unknown, sceneId: string): void {
  if (needs === undefined) return;
  if (!Array.isArray(needs)) fail('scene.needs must be an array', sceneId);
  for (const need of needs) {
    if (need !== 'three') fail(`Unknown required capability: ${String(need)}`, sceneId);
  }
}

function validateResources(resources: unknown, sceneId: string): void {
  if (resources === undefined) return;
  if (!Array.isArray(resources)) fail('scene.resources must be an array', sceneId);
  const names = new Set<string>();
  for (const resource of resources) {
    const value = record(resource, 'Resource must be an object');
    const type = nonEmptyString(value.type, 'resource.type', sceneId);
    if (type !== 'image' && type !== 'font' && type !== 'video' && type !== 'data') {
      fail(`Unknown resource type: ${type}`, sceneId);
    }
    const name = nonEmptyString(value.name, 'resource.name', sceneId);
    const key = `${type}:${name}`;
    if (names.has(key)) fail(`Duplicate ${type} resource name: ${name}`, sceneId);
    names.add(key);
    nonEmptyString(value.src, 'resource.src', sceneId);
    if (value.start !== undefined) {
      if (type !== 'video') fail('resource.start is only valid for video resources', sceneId);
      nonNegative(value.start, 'resource.start', sceneId);
    }
  }
}

function validateCues(input: unknown, limit: number, sceneId: string): Cue[] {
  if (!Array.isArray(input)) fail('scene.cues must be an array', sceneId);
  for (const rawCue of input) {
    const cue = record(rawCue, 'Cue must be an object') as unknown as Cue;
    if (typeof cue.text !== 'string') fail('cue.text must be a string', sceneId);
    const start = nonNegative(cue.start, 'cue.start', sceneId);
    const end = nonNegative(cue.end, 'cue.end', sceneId);
    if (end < start || end > limit + TIME_EPSILON) fail(`Invalid cue interval [${start}, ${end}]`, sceneId);
    if (!Array.isArray(cue.chars)) fail('cue.chars must be an array', sceneId);
    for (const rawChar of cue.chars) {
      const char = record(rawChar, 'Cue char must be an object');
      if (typeof char.text !== 'string') fail('cue.char.text must be a string', sceneId);
      const charStart = nonNegative(char.start, 'cue.char.start', sceneId);
      const charEnd = nonNegative(char.end, 'cue.char.end', sceneId);
      if (charStart < start - TIME_EPSILON || charEnd < charStart || charEnd > end + TIME_EPSILON) {
        fail(`Invalid cue char interval [${charStart}, ${charEnd}] within [${start}, ${end}]`, sceneId);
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
    if (at + length > duration + TIME_EPSILON) fail('Audio event ends after composition duration', id);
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

function finite(value: unknown, field: string, sceneId?: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field} must be finite`, sceneId);
  return value;
}

function positive(value: unknown, field: string, sceneId?: string): number {
  const number = finite(value, field, sceneId);
  if (number <= 0) fail(`${field} must be > 0`, sceneId);
  return number;
}

function nonNegative(value: unknown, field: string, sceneId?: string): number {
  const number = finite(value, field, sceneId);
  if (number < 0) fail(`${field} must be >= 0`, sceneId);
  return number;
}

function nonEmptyString(value: unknown, field: string, sceneId?: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${field} must be a non-empty string`, sceneId);
  return value;
}

function fail(message: string, sceneId?: string): never {
  throw new TicktoonError(message, { ...(sceneId !== undefined ? { sceneId } : {}) });
}
