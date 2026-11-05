import {
  PROTOCOL_VERSION,
  type CodeClipData,
  type ClipResource,
  type Cue,
  type RuntimeComposition,
  type RuntimeTrack,
  type SubtitleClipData,
} from '../protocol.js';
import { TicktoonError } from './errors.js';

const TIME_EPSILON = 1e-6;

/** Validates normalized runtime input; it never silently repairs or normalizes authoring mistakes. */
export function validateComposition(input: unknown): RuntimeComposition {
  const root = record(input, 'Composition must be an object');
  if (root.version !== PROTOCOL_VERSION) fail(`Unsupported protocol version: ${String(root.version)}`);
  const width = positive(root.width, 'width');
  const height = positive(root.height, 'height');
  const fps = positive(root.fps, 'fps');
  if (!Number.isInteger(fps)) fail('fps must be an integer');
  const duration = positive(root.duration, 'duration');
  if (!Array.isArray(root.tracks)) fail('tracks must be an array');

  const trackIds = new Set<string>();
  const trackKinds = new Set<string>();
  let visualCount = 0;
  let computedDuration = 0;
  for (const rawTrack of root.tracks) {
    const track = validateTrack(rawTrack, duration);
    if (trackIds.has(track.id)) fail(`Duplicate track id: ${track.id}`, track.id);
    if (trackKinds.has(track.kind)) fail(`Duplicate ${track.kind} track`, track.id);
    trackIds.add(track.id);
    trackKinds.add(track.kind);
    if (track.kind === 'visual') {
      visualCount += 1;
      validateSequentialVisual(track.clips, track.id, duration);
    }
    for (const clip of track.clips) computedDuration = Math.max(computedDuration, clip.start + clip.duration);
  }
  if (visualCount !== 1) fail(`Expected exactly one visual track, received ${visualCount}`);
  if (Math.abs(computedDuration - duration) > TIME_EPSILON) {
    fail(`duration ${duration} does not match maximum clip end ${computedDuration}`);
  }

  // The checks above establish the discriminated runtime shape.
  return { version: PROTOCOL_VERSION, width, height, fps, duration, tracks: root.tracks as RuntimeTrack[] };
}

function validateTrack(input: unknown, compositionDuration: number): RuntimeTrack {
  const track = record(input, 'Track must be an object');
  const id = nonEmptyString(track.id, 'track.id');
  const kind = nonEmptyString(track.kind, 'track.kind');
  if (!['visual', 'audio', 'subtitle', 'video'].includes(kind)) fail(`Unknown track kind: ${kind}`, id);
  if (!Array.isArray(track.clips)) fail('track.clips must be an array', id);

  const clipIds = new Set<string>();
  for (const rawClip of track.clips) {
    const clip = record(rawClip, 'Clip must be an object');
    const clipId = nonEmptyString(clip.id, 'clip.id');
    if (clipIds.has(clipId)) fail(`Duplicate clip id: ${clipId}`, id, clipId);
    clipIds.add(clipId);
    const start = nonNegative(clip.start, 'clip.start', id, clipId);
    const duration = positive(clip.duration, 'clip.duration', id, clipId);
    if (start + duration > compositionDuration + TIME_EPSILON) {
      fail('Clip ends after composition duration', id, clipId);
    }
    const type = nonEmptyString(clip.type, 'clip.type', id, clipId);
    if (!['code', 'audio', 'subtitle', 'video'].includes(type)) fail(`Unknown clip type: ${type}`, id, clipId);

    if (kind === 'visual') {
      if (type !== 'code') fail(`Visual track only accepts code clips, received ${type}`, id, clipId);
      validateCodeClip(clip as unknown as CodeClipData, id);
    } else {
      if (type !== kind) fail(`${kind} track cannot contain ${type} clip`, id, clipId);
      if (type === 'audio' || type === 'video') nonEmptyString(clip.src, 'clip.src', id, clipId);
      if (clip.sourceStart !== undefined) nonNegative(clip.sourceStart, 'clip.sourceStart', id, clipId);
      if (type === 'video' && clip.rect !== undefined) {
        const rect = record(clip.rect, 'video.rect must be an object');
        nonNegative(rect.x, 'video.rect.x', id, clipId);
        nonNegative(rect.y, 'video.rect.y', id, clipId);
        positive(rect.width, 'video.rect.width', id, clipId);
        positive(rect.height, 'video.rect.height', id, clipId);
      }
      if (type === 'audio') {
        if (!['narration', 'bgm', 'sfx'].includes(String(clip.role))) fail(`Unknown audio role: ${String(clip.role)}`, id, clipId);
        const volume = finite(clip.volume, 'clip.volume', id, clipId);
        if (volume < 0 || volume > 1) fail('clip.volume must be normalized to [0, 1]', id, clipId);
      }
      if (type === 'subtitle') {
        validateCues(clip.cues, duration, id, clipId);
        validateSubtitleClip(clip as unknown as SubtitleClipData, id);
      }
    }
  }
  return track as unknown as RuntimeTrack;
}

function validateCodeClip(clip: CodeClipData, trackId: string): void {
  if (clip.renderer !== 'canvas' && clip.renderer !== 'three') fail(`Unknown code renderer: ${String(clip.renderer)}`, trackId, clip.id);
  positive(clip.width, 'code.width', trackId, clip.id);
  positive(clip.height, 'code.height', trackId, clip.id);
  nonEmptyString(clip.background, 'code.background', trackId, clip.id);
  finite(clip.seed, 'code.seed', trackId, clip.id);
  if (typeof clip.code !== 'string') fail('code.code must be a string', trackId, clip.id);
  validateCues(clip.cues, clip.duration, trackId, clip.id);

  validateResources(clip.resources, trackId, clip.id);
}

function validateSubtitleClip(clip: SubtitleClipData, trackId: string): void {
  positive(clip.width, 'subtitle.width', trackId, clip.id);
  positive(clip.height, 'subtitle.height', trackId, clip.id);
  const style = record(clip.style, 'subtitle.style must be an object');
  nonEmptyString(style.fontFamily, 'subtitle.fontFamily', trackId, clip.id);
  nonEmptyString(style.fontWeight, 'subtitle.fontWeight', trackId, clip.id);
  nonEmptyString(style.fontStyle, 'subtitle.fontStyle', trackId, clip.id);
  nonEmptyString(style.color, 'subtitle.color', trackId, clip.id);
  nonEmptyString(style.background, 'subtitle.background', trackId, clip.id);
  nonEmptyString(style.outlineColor, 'subtitle.outlineColor', trackId, clip.id);
  positive(style.fontSize, 'subtitle.fontSize', trackId, clip.id);
  positive(style.lineHeight, 'subtitle.lineHeight', trackId, clip.id);
  positive(style.maxWidth, 'subtitle.maxWidth', trackId, clip.id);
  finite(style.x, 'subtitle.x', trackId, clip.id);
  nonNegative(style.bottom, 'subtitle.bottom', trackId, clip.id);
  nonNegative(style.paddingX, 'subtitle.paddingX', trackId, clip.id);
  nonNegative(style.paddingY, 'subtitle.paddingY', trackId, clip.id);
  nonNegative(style.borderRadius, 'subtitle.borderRadius', trackId, clip.id);
  nonNegative(style.outlineWidth, 'subtitle.outlineWidth', trackId, clip.id);
  if (!['left', 'center', 'right'].includes(String(style.align))) fail(`Unknown subtitle align: ${String(style.align)}`, trackId, clip.id);
  validateResources(clip.resources, trackId, clip.id);
}

function validateResources(resources: ClipResource[] | undefined, trackId: string, clipId: string): void {
  if (resources === undefined) return;
  if (!Array.isArray(resources)) fail('resources must be an array', trackId, clipId);
  const names = new Set<string>();
  for (const resource of resources) {
    const value = record(resource, 'Resource must be an object');
    const type = nonEmptyString(value.type, 'resource.type', trackId, clipId);
    if (type !== 'image' && type !== 'font') fail(`Unknown resource type: ${type}`, trackId, clipId);
    const name = nonEmptyString(value.name, 'resource.name', trackId, clipId);
    const key = `${type}:${name}`;
    if (names.has(key)) fail(`Duplicate ${type} resource name: ${name}`, trackId, clipId);
    names.add(key);
    nonEmptyString(value.src, 'resource.src', trackId, clipId);
  }
}

function validateCues(input: unknown, limit: number, trackId: string, clipId: string): void {
  if (!Array.isArray(input)) fail('cues must be an array', trackId, clipId);
  for (const rawCue of input) {
    const cue = record(rawCue, 'Cue must be an object') as unknown as Cue;
    if (typeof cue.text !== 'string') fail('cue.text must be a string', trackId, clipId);
    const start = nonNegative(cue.start, 'cue.start', trackId, clipId);
    const end = nonNegative(cue.end, 'cue.end', trackId, clipId);
    if (end < start || end > limit + TIME_EPSILON) fail(`Invalid cue interval [${start}, ${end}]`, trackId, clipId);
  }
}

function validateSequentialVisual(clips: CodeClipData[], trackId: string, compositionDuration: number): void {
  if (clips.length === 0) fail('Visual track must contain at least one code clip', trackId);
  let expectedStart = 0;
  for (const clip of clips) {
    if (Math.abs(clip.start - expectedStart) > TIME_EPSILON) {
      fail(`Visual clips must be gapless and sequential; expected start ${expectedStart}, received ${clip.start}`, trackId, clip.id);
    }
    expectedStart = clip.start + clip.duration;
  }
  if (Math.abs(expectedStart - compositionDuration) > TIME_EPSILON) {
    fail(`Visual track must cover the composition; it ends at ${expectedStart}, expected ${compositionDuration}`, trackId);
  }
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(message);
  return value as Record<string, unknown>;
}

function finite(value: unknown, field: string, trackId?: string, clipId?: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field} must be finite`, trackId, clipId);
  return value;
}

function positive(value: unknown, field: string, trackId?: string, clipId?: string): number {
  const number = finite(value, field, trackId, clipId);
  if (number <= 0) fail(`${field} must be > 0`, trackId, clipId);
  return number;
}

function nonNegative(value: unknown, field: string, trackId?: string, clipId?: string): number {
  const number = finite(value, field, trackId, clipId);
  if (number < 0) fail(`${field} must be >= 0`, trackId, clipId);
  return number;
}

function nonEmptyString(value: unknown, field: string, trackId?: string, clipId?: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${field} must be a non-empty string`, trackId, clipId);
  return value;
}

function fail(message: string, trackId?: string, clipId?: string): never {
  throw new TicktoonError(message, {
    ...(trackId !== undefined ? { trackId } : {}),
    ...(clipId !== undefined ? { clipId } : {}),
  });
}
