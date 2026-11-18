import { CanvasCompositor } from '../src/compositor/canvas-compositor.js';
import { PreviewAudioMixer } from '../src/io/audio-preview.js';
import { PreviewVideoMixer } from '../src/io/video-preview.js';
import type { Composition, RuntimeComposition } from '../src/protocol.js';
import { validateComposition } from '../src/runtime/validate.js';
import type { ThreeModule } from '../src/clip/three-layer.js';
import { loadThree } from './three-loader.js';

const PAGE_TAG = 'ticktoon-preview-page';
const PANEL_TAG = 'ticktoon-preview-panel';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = byId<HTMLCanvasElement>('cv');
const visible = canvas.getContext('2d', { alpha: false })!;
const overlay = byId<HTMLDivElement>('overlay');
const playButton = byId<HTMLButtonElement>('play');
const previousButton = byId<HTMLButtonElement>('prev');
const nextButton = byId<HTMLButtonElement>('next');
const seekInput = byId<HTMLInputElement>('seek');
const timeLabel = byId<HTMLSpanElement>('time');
const debug = byId<HTMLDivElement>('debug');
const controls = byId<HTMLDivElement>('controls');
/**
 * Preview draws 1:1 — the surface is exactly what the screen shows, so scrubbing
 * stays cheap and what you inspect is what the scene drew. Export supersamples
 * instead (up to 2×, capped at 4K pixel area). The spec requires a preview that
 * renders below export quality to say so, so the label below is not decoration.
 */
const PREVIEW_RENDER_SCALE = 1;
const PREVIEW_QUALITY_LABEL = `预览 · ${PREVIEW_RENDER_SCALE}× 画布`;
const stage = byId<HTMLDivElement>('stage');

let loadGeneration = 0;
let compositor: CanvasCompositor | null = null;
let audio: PreviewAudioMixer | null = null;
let video: PreviewVideoMixer | null = null;
let composition: RuntimeComposition | null = null;
let currentTime = 0;
let playing = false;
let raf = 0;
let playAnchor = 0;
let drawMs = 0;

function clampTime(time: number, duration: number): number {
  return Math.min(duration, Math.max(0, Number.isFinite(time) ? time : 0));
}

function clipsAt(time: number): Array<{
  id: string;
  kind: 'scene' | 'audio';
  start: number;
  duration: number;
  rect: { x: number; y: number; width: number; height: number } | null;
}> {
  if (!composition) throw new Error('No composition is loaded');
  const t = clampTime(time, composition.duration);
  const full = { x: 0, y: 0, width: composition.width, height: composition.height };
  const clips: Array<{
    id: string;
    kind: 'scene' | 'audio';
    start: number;
    duration: number;
    rect: { x: number; y: number; width: number; height: number } | null;
  }> = [];
  for (const scene of composition.scenes) {
    const end = scene.start + scene.duration;
    const isFinalFrame = t === composition.duration && end === t;
    if (t < scene.start || (t >= end && !isFinalFrame)) continue;
    clips.push({ id: scene.id, kind: 'scene', start: scene.start, duration: scene.duration, rect: full });
  }
  for (const event of composition.audio) {
    if (t < event.at || t >= event.at + event.duration) continue;
    clips.push({ id: event.id, kind: 'audio', start: event.at, duration: event.duration, rect: null });
  }
  return clips;
}

async function captureFrame(time: number): Promise<{ time: number; width: number; height: number; image: Blob }> {
  const activeCompositor = compositor;
  const activeComposition = composition;
  if (!activeCompositor || !activeComposition) throw new Error('No composition is loaded');
  pause();
  const t = clampTime(time, activeComposition.duration);
  if (t !== currentTime) await seek(t);
  await video?.settle(t);
  if (compositor !== activeCompositor || composition !== activeComposition) {
    throw new Error('Composition changed while capturing the frame');
  }
  renderFrame();
  const image = await new Promise<Blob>((resolve, reject) => {
    activeCompositor.canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to capture the composition frame'));
    }, 'image/png');
  });
  return { time: t, width: activeComposition.width, height: activeComposition.height, image };
}

const post = (type: string, payload: Record<string, unknown> = {}) => {
  window.parent.postMessage({ __source: PANEL_TAG, type, ...payload }, '*');
};

function formatTime(time: number): string {
  const safe = Math.max(0, time);
  const minutes = Math.floor(safe / 60);
  const seconds = (safe % 60).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}`;
}

function showOverlay(text: string, error = false): void {
  overlay.textContent = text;
  overlay.classList.toggle('error', error);
  overlay.classList.remove('hidden');
}

function setPlaying(value: boolean): void {
  playing = value;
  playButton.textContent = value ? '⏸' : '▶';
}

function updateUi(): void {
  if (!composition) return;
  seekInput.value = String(currentTime);
  timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(composition.duration)}`;
  if (compositor) {
    const info = compositor.inspect(currentTime);
    debug.textContent = `${PREVIEW_QUALITY_LABEL} · scene ${info.sceneIndex} (${info.sceneId}) · api.t ${info.sceneTime.toFixed(3)} / api.d ${info.sceneDuration.toFixed(3)} · draw ${drawMs.toFixed(1)}ms`;
  }
  post('time', { time: currentTime, duration: composition.duration });
}

/** Loads the scene under the playhead in the background; playback resumes drawing when it lands. */
function ensurePrepared(): void {
  if (!compositor) return;
  void compositor.prepare(currentTime, { prefetch: true }).then(() => {
    if (playing) renderFrame();
  }).catch((error) => {
    showOverlay(error instanceof Error ? error.message : String(error), true);
  });
}

/**
 * `allowLoad` is false while scrubbing: dragging across the timeline must not
 * arm a load for every scene it passes. The last drawable frame stays on screen.
 */
function renderFrame(allowLoad = true): void {
  if (!compositor || !composition) return;
  video?.sync(currentTime, playing);
  if (!compositor.isPrepared(currentTime)) {
    if (allowLoad) ensurePrepared();
    return;
  }
  const started = performance.now();
  const frame = compositor.tick(currentTime);
  drawMs = performance.now() - started;
  visible.setTransform(1, 0, 0, 1, 0, 0);
  visible.clearRect(0, 0, canvas.width, canvas.height);
  visible.drawImage(frame, 0, 0, canvas.width, canvas.height);
  updateUi();
}

function pause(): void {
  cancelAnimationFrame(raf);
  setPlaying(false);
  audio?.sync(currentTime, false);
  video?.sync(currentTime, false);
}

function play(): void {
  if (!compositor || !composition || playing) return;
  if (currentTime >= composition.duration) void seek(0);
  setPlaying(true);
  playAnchor = performance.now() - currentTime * 1000;
  audio?.sync(currentTime, true, true);
  const frame = (now: number) => {
    if (!playing || !composition) return;
    currentTime = Math.min(composition.duration, (now - playAnchor) / 1000);
    renderFrame();
    audio?.sync(currentTime, true);
    if (currentTime >= composition.duration) pause();
    else raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

/** Scrubbing: redraw only when the target scene is already resident. */
function scrub(time: number): void {
  if (!compositor || !composition) return;
  currentTime = Math.min(composition.duration, Math.max(0, time));
  renderFrame(false);
}

/** Commit a seek (click, release, step): wait for the scene, then draw it. */
async function seek(time: number): Promise<void> {
  if (!compositor || !composition) return;
  currentTime = Math.min(composition.duration, Math.max(0, time));
  video?.sync(currentTime, playing, true);
  try {
    await compositor.prepare(currentTime);
  } catch (error) {
    showOverlay(error instanceof Error ? error.message : String(error), true);
    return;
  }
  renderFrame();
  audio?.sync(currentTime, playing, true);
}

function step(direction: number): void {
  if (!composition) return;
  pause();
  void seek(currentTime + direction / composition.fps);
}

function disposeCurrent(): void {
  pause();
  compositor?.dispose();
  audio?.dispose();
  video?.dispose();
  compositor = null;
  audio = null;
  video = null;
  composition = null;
  currentTime = 0;
  drawMs = 0;
  playButton.disabled = true;
  previousButton.disabled = true;
  nextButton.disabled = true;
  seekInput.disabled = true;
}

async function load(input: Composition, showControls: boolean): Promise<void> {
  const generation = ++loadGeneration;
  disposeCurrent();
  controls.style.display = showControls ? '' : 'none';
  showOverlay('校验 composition、加载图片/字体/音频…');
  post('loading');
  let nextCompositor: CanvasCompositor | null = null;
  let nextAudio: PreviewAudioMixer | null = null;
  let nextVideo: PreviewVideoMixer | null = null;
  try {
    const needsThree = Array.isArray(input.scenes)
      && input.scenes.some((scene) => Array.isArray(scene?.needs) && scene.needs.includes('three'));
    const three = needsThree
      ? await loadThree()
      : (globalThis as unknown as { THREE?: ThreeModule }).THREE;
    if (generation !== loadGeneration) return;
    const normalized = validateComposition(input);
    nextVideo = new PreviewVideoMixer(normalized, renderFrame);
    nextAudio = new PreviewAudioMixer(normalized, (error) => {
      post('audio-error', { message: error instanceof Error ? error.message : String(error) });
    });
    nextCompositor = new CanvasCompositor(normalized, {
      renderScale: PREVIEW_RENDER_SCALE,
      ...(three ? { three } : {}),
      videoSources: nextVideo.videoSources,
    });
    await Promise.all([nextCompositor.ready, nextAudio.ready, nextVideo.ready]);
    if (generation !== loadGeneration) {
      nextCompositor.dispose();
      nextAudio.dispose();
      nextVideo.dispose();
      return;
    }
    compositor = nextCompositor;
    audio = nextAudio;
    video = nextVideo;
    composition = nextCompositor.composition;
    canvas.width = composition.width;
    canvas.height = composition.height;
    seekInput.max = String(composition.duration);
    playButton.disabled = false;
    previousButton.disabled = false;
    nextButton.disabled = false;
    seekInput.disabled = false;
    currentTime = 0;
    renderFrame();
    overlay.classList.add('hidden');
    post('loaded', { duration: composition.duration, width: composition.width, height: composition.height });
  } catch (error) {
    nextCompositor?.dispose();
    nextAudio?.dispose();
    nextVideo?.dispose();
    if (generation !== loadGeneration) return;
    const message = error instanceof Error ? error.message : String(error);
    showOverlay(message, true);
    post('error', { message });
  }
}

playButton.addEventListener('click', () => playing ? pause() : play());
previousButton.addEventListener('click', () => step(-1));
nextButton.addEventListener('click', () => step(1));
seekInput.addEventListener('pointerdown', () => pause());
seekInput.addEventListener('input', () => {
  pause();
  scrub(Number(seekInput.value));
});
seekInput.addEventListener('change', () => {
  pause();
  void seek(Number(seekInput.value));
});

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const data = event.data as Record<string, unknown> | null;
  if (!data || data.__source !== PAGE_TAG) return;
  try {
    switch (data.type) {
      case 'load':
        void load(data.composition as Composition, data.controls !== false);
        break;
      case 'play': play(); break;
      case 'pause': pause(); break;
      case 'seek': void seek(Number(data.time) || 0); break;
      case 'step': step(Number(data.direction) < 0 ? -1 : 1); break;
      case 'clipsAt': {
        const requestId = data.requestId;
        try {
          const time = Number(data.time ?? currentTime);
          post('clips-at-result', {
            requestId,
            time: clampTime(time, composition?.duration ?? 0),
            clips: clipsAt(time),
          });
        } catch (error) {
          post('clips-at-error', {
            requestId,
            message: error instanceof Error ? error.message : String(error),
          });
        }
        break;
      }
      case 'capture': {
        const requestId = data.requestId;
        const generation = loadGeneration;
        void captureFrame(Number(data.time ?? currentTime)).then((result) => {
          if (generation !== loadGeneration) throw new Error('Composition changed while capturing the frame');
          post('capture-result', { requestId, ...result });
        }).catch((error) => {
          post('capture-error', {
            requestId,
            message: error instanceof Error ? error.message : String(error),
          });
        });
        break;
      }
      case 'destroy':
        loadGeneration += 1;
        disposeCurrent();
        break;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showOverlay(message, true);
    post('error', { message });
  }
});

post('ready');
