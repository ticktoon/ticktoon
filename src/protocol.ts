export const PROTOCOL_VERSION = '0.1' as const;

export type PublicClipType = 'code' | 'audio' | 'subtitle' | 'video';
export type TrackKind = 'visual' | 'audio' | 'subtitle' | 'video';

export interface Cue {
  text: string;
  start: number;
  end: number;
}

export type ClipResourceType = 'image' | 'font';

export interface ClipResource {
  type: ClipResourceType;
  /** Image lookup key for api.img(), or FontFace family for fonts. */
  name: string;
  src: string;
}

interface ClipBase {
  id: string;
  start: number;
  duration: number;
}

export interface CodeClipData extends ClipBase {
  type: 'code';
  renderer: 'canvas' | 'three';
  width: number;
  height: number;
  background: string;
  seed: number;
  code: string;
  cues: Cue[];
  resources?: ClipResource[];
}

export interface AudioClipData extends ClipBase {
  type: 'audio';
  src: string;
  role: 'narration' | 'bgm' | 'sfx';
  volume: number;
  sourceStart?: number;
}

export interface SubtitleStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  lineHeight: number;
  color: string;
  background: string;
  outlineColor: string;
  outlineWidth: number;
  paddingX: number;
  paddingY: number;
  borderRadius: number;
  x: number;
  bottom: number;
  maxWidth: number;
  align: 'left' | 'center' | 'right';
}

export interface SubtitleClipData extends ClipBase {
  type: 'subtitle';
  width: number;
  height: number;
  cues: Cue[];
  style: SubtitleStyle;
  resources?: ClipResource[];
}

export interface VideoClipData extends ClipBase {
  type: 'video';
  src: string;
  sourceStart?: number;
  /** Logical destination rectangle; defaults to the full composition. */
  rect?: { x: number; y: number; width: number; height: number };
}

export type RuntimeClip = CodeClipData | AudioClipData | SubtitleClipData | VideoClipData;

interface TrackBase<K extends TrackKind, C extends RuntimeClip> {
  id: string;
  kind: K;
  clips: C[];
}

export type RuntimeTrack =
  | TrackBase<'visual', CodeClipData>
  | TrackBase<'audio', AudioClipData>
  | TrackBase<'subtitle', SubtitleClipData>
  | TrackBase<'video', VideoClipData>;

export interface RuntimeComposition {
  version: typeof PROTOCOL_VERSION;
  width: number;
  height: number;
  fps: number;
  duration: number;
  tracks: RuntimeTrack[];
}
