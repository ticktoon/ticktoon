import { CanvasCompositor } from '../src/compositor/canvas-compositor.js';
import { PreviewAudioMixer } from '../src/io/audio-preview.js';
import { PreviewVideoMixer } from '../src/io/video-preview.js';
import type { RuntimeComposition } from '../src/protocol.js';
import type { ThreeModule } from '../src/clip/three-clip.js';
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
const stage = byId<HTMLDivElement>('stage');
const selection = byId<HTMLDivElement>('selection');
const regionButton = byId<HTMLButtonElement>('region');

let loadGeneration = 0;
let compositor: CanvasCompositor | null = null;
let audio: PreviewAudioMixer | null = null;
let video: PreviewVideoMixer | null = null;
let composition: RuntimeComposition | null = null;
let currentTime = 0;
let playing = false;
let raf = 0;
let playAnchor = 0;
let selecting = false;
let dragStart: { x: number; y: number } | null = null;
let drawMs = 0;

interface Point { x: number; y: number }

function setSelecting(value: boolean): void {
  selecting = value;
  dragStart = null;
  stage.classList.toggle('selecting', value);
  regionButton.textContent = value ? '取消圈选' : '圈选改写';
  selection.style.display = 'none';
}

function contentBounds(): DOMRect {
  const bounds = canvas.getBoundingClientRect();
  if (!composition || !bounds.width || !bounds.height) return bounds;
  const scale = Math.min(bounds.width / composition.width, bounds.height / composition.height);
  const width = composition.width * scale;
  const height = composition.height * scale;
  return new DOMRect(bounds.left + (bounds.width - width) / 2, bounds.top + (bounds.height - height) / 2, width, height);
}

function eventPoint(event: Pick<PointerEvent, 'clientX' | 'clientY'>): Point | null {
  if (!composition) return null;
  const bounds = contentBounds();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
  return {
    x: (event.clientX - bounds.left) / bounds.width * composition.width,
    y: (event.clientY - bounds.top) / bounds.height * composition.height,
  };
}

function showSelection(start: Point, end: Point): void {
  if (!composition) return;
  const bounds = contentBounds();
  const stageBounds = stage.getBoundingClientRect();
  const x = Math.min(start.x, end.x) / composition.width * bounds.width + bounds.left - stageBounds.left;
  const y = Math.min(start.y, end.y) / composition.height * bounds.height + bounds.top - stageBounds.top;
  selection.style.left = `${x}px`;
  selection.style.top = `${y}px`;
  selection.style.width = `${Math.abs(end.x - start.x) / composition.width * bounds.width}px`;
  selection.style.height = `${Math.abs(end.y - start.y) / composition.height * bounds.height}px`;
  selection.style.display = 'block';
}

function finishRegion(start: Point, end: Point): void {
  if (!composition || !compositor) return;
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  if (width < 4 || height < 4) return;
  const info = compositor.inspect(currentTime);
  const visual = composition.tracks.find((track) => track.kind === 'visual');
  const clip = visual?.clips.find((item) => item.id === info.clipId);
  const request = {
    t: currentTime,
    region: { x, y, width, height },
    desc: '',
  };
  const generation = loadGeneration;
  canvas.toBlob((screenshot) => {
    if (!screenshot || generation !== loadGeneration) return;
    post('change-request', {
      request,
      screenshot,
      clip: clip ? { id: clip.id, start: clip.start, duration: clip.duration, cues: clip.cues, code: clip.code } : null,
    });
  }, 'image/png');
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
    debug.textContent = `只读 · clip ${info.clipIndex} (${info.clipId}) · api.t ${info.clipTime.toFixed(3)} / api.d ${info.clipDuration.toFixed(3)} · draw ${drawMs.toFixed(1)}ms`;
  }
  post('time', { time: currentTime, duration: composition.duration });
}

function renderFrame(): void {
  if (!compositor || !composition) return;
  const started = performance.now();
  const frame = compositor.tick(currentTime);
  drawMs = performance.now() - started;
  visible.setTransform(1, 0, 0, 1, 0, 0);
  visible.clearRect(0, 0, canvas.width, canvas.height);
  video?.sync(currentTime, playing);
  video?.draw(visible, currentTime, canvas.width, canvas.height);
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
  if (currentTime >= composition.duration) seek(0);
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

function seek(time: number): void {
  if (!compositor || !composition) return;
  currentTime = Math.min(composition.duration, Math.max(0, time));
  video?.sync(currentTime, playing, true);
  renderFrame();
  audio?.sync(currentTime, playing, true);
}

function step(direction: number): void {
  if (!composition) return;
  pause();
  seek(currentTime + direction / composition.fps);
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
  regionButton.disabled = true;
  setSelecting(false);
  seekInput.disabled = true;
}

async function load(input: RuntimeComposition, showControls: boolean): Promise<void> {
  const generation = ++loadGeneration;
  disposeCurrent();
  controls.style.display = showControls ? '' : 'none';
  showOverlay('校验 composition、加载图片/字体/音频…');
  post('loading');
  let nextCompositor: CanvasCompositor | null = null;
  let nextAudio: PreviewAudioMixer | null = null;
  let nextVideo: PreviewVideoMixer | null = null;
  try {
    const needsThree = input.tracks.some((track) => track.kind === 'visual' && track.clips.some((clip) => clip.renderer === 'three'));
    const three = needsThree
      ? await loadThree()
      : (globalThis as unknown as { THREE?: ThreeModule }).THREE;
    if (generation !== loadGeneration) return;
    nextCompositor = new CanvasCompositor(input, { ...(three ? { three } : {}) });
    nextAudio = new PreviewAudioMixer(nextCompositor.composition);
    nextVideo = new PreviewVideoMixer(nextCompositor.composition, renderFrame);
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
    regionButton.disabled = false;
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
seekInput.addEventListener('input', () => seek(Number(seekInput.value)));
regionButton.addEventListener('click', () => setSelecting(!selecting));
canvas.addEventListener('pointerdown', (event) => {
  if (!selecting || event.button !== 0) return;
  const point = eventPoint(event);
  if (!point) return;
  pause();
  dragStart = point;
  canvas.setPointerCapture(event.pointerId);
  showSelection(point, point);
  event.preventDefault();
});
canvas.addEventListener('pointermove', (event) => {
  if (!dragStart) return;
  const bounds = contentBounds();
  const point = eventPoint({
    clientX: Math.max(bounds.left, Math.min(bounds.right, event.clientX)),
    clientY: Math.max(bounds.top, Math.min(bounds.bottom, event.clientY)),
  });
  if (point) showSelection(dragStart, point);
});
canvas.addEventListener('pointerup', (event) => {
  if (!dragStart) return;
  const start = dragStart;
  const point = eventPoint(event) ?? start;
  dragStart = null;
  setSelecting(false);
  finishRegion(start, point);
});
canvas.addEventListener('pointercancel', () => { dragStart = null; setSelecting(false); });
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && selecting) setSelecting(false);
});

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const data = event.data as Record<string, unknown> | null;
  if (!data || data.__source !== PAGE_TAG) return;
  try {
    switch (data.type) {
      case 'load':
        void load(data.composition as RuntimeComposition, data.controls !== false);
        break;
      case 'play': play(); break;
      case 'pause': pause(); break;
      case 'seek': seek(Number(data.time) || 0); break;
      case 'step': step(Number(data.direction) < 0 ? -1 : 1); break;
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
