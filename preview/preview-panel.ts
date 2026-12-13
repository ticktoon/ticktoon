import { Player } from '../src/player.js';
import { PreviewAudioMixer } from '../src/io/audio-preview.js';
import { VideoFrameCache } from '../src/io/media/video-frame-cache.js';
import type { Film, RuntimeFilm } from '../src/protocol.js';
import { validateFilm } from '../src/runtime/validate.js';
import type { ThreeModule } from '../src/film/three-layer.js';
import { filmMayUseThree, loadThree } from './three-loader.js';

const PAGE_TAG = 'ticktoon-preview-page';
const PANEL_TAG = 'ticktoon-preview-panel';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = byId<HTMLCanvasElement>('cv');
const overlay = byId<HTMLDivElement>('overlay');
const playButton = byId<HTMLButtonElement>('play');
const previousButton = byId<HTMLButtonElement>('prev');
const nextButton = byId<HTMLButtonElement>('next');
const seekInput = byId<HTMLInputElement>('seek');
const timeLabel = byId<HTMLSpanElement>('time');
const debug = byId<HTMLDivElement>('debug');
const controls = byId<HTMLDivElement>('controls');
/**
 * Preview draws 1:1 into the visible canvas: the player's surface *is* the
 * canvas on screen, so there is no copy between drawing and looking at it.
 */
const PREVIEW_QUALITY_LABEL = '预览 · 原生尺寸';

let loadGeneration = 0;
let player: Player | null = null;
let audio: PreviewAudioMixer | null = null;
let video: VideoFrameCache | null = null;
let film: RuntimeFilm | null = null;
let currentTime = 0;
let playing = false;
let raf = 0;
let playAnchor = 0;
let drawMs = 0;
let maxDrawMs = 0;

function clampTime(time: number, duration: number): number {
  return Math.min(duration, Math.max(0, Number.isFinite(time) ? time : 0));
}

function audioAt(time: number): Array<{
  id: string;
  kind: 'audio';
  start: number;
  duration: number;
  rect: null;
}> {
  if (!film) throw new Error('No film is loaded');
  const t = clampTime(time, film.duration);
  const clips: Array<{ id: string; kind: 'audio'; start: number; duration: number; rect: null }> = [];
  for (const event of film.audio) {
    if (t < event.at || t >= event.at + event.duration) continue;
    clips.push({ id: event.id, kind: 'audio', start: event.at, duration: event.duration, rect: null });
  }
  return clips;
}

async function captureFrame(time: number): Promise<{ time: number; width: number; height: number; image: Blob }> {
  const activePlayer = player;
  const activeFilm = film;
  if (!activePlayer || !activeFilm) throw new Error('No film is loaded');
  pause();
  const t = clampTime(time, activeFilm.duration);
  if (t !== currentTime) await seek(t);
  if (player !== activePlayer || film !== activeFilm) {
    throw new Error('Film changed while capturing the frame');
  }
  await renderFrame();
  const image = await new Promise<Blob>((resolve, reject) => {
    activePlayer.canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to capture the frame'));
    }, 'image/png');
  });
  return { time: t, width: activeFilm.width, height: activeFilm.height, image };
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
  if (!film || !player) return;
  seekInput.value = String(currentTime);
  timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(film.duration)}`;
  const frame = player.frameAt(currentTime);
  const stats = player.resourceStats();
  debug.textContent = `${PREVIEW_QUALITY_LABEL} · frame ${frame} / ${film.totalFrames} · api.t ${(frame / film.fps).toFixed(3)} / api.d ${film.duration.toFixed(3)} · draw ${drawMs.toFixed(1)}ms · max ${maxDrawMs.toFixed(1)}ms · misses ${stats.misses} · evictions ${stats.evictions}`;
  post('time', { time: currentTime, duration: film.duration });
}

async function renderFrame(): Promise<void> {
  const activePlayer = player;
  if (!activePlayer || !film) return;
  const loadingTimer = setTimeout(() => showOverlay('加载资源 / 准备 3D 场景…'), 120);
  try {
    drawMs = await activePlayer.renderAt(currentTime);
    if (player !== activePlayer) return;
    maxDrawMs = Math.max(maxDrawMs, drawMs);
    updateUi();
    overlay.classList.add('hidden');
  } catch (error) {
    if (player === activePlayer) {
      showOverlay(error instanceof Error ? error.message : String(error), true);
    }
    throw error;
  } finally {
    clearTimeout(loadingTimer);
  }
}

function scheduleRender(): void {
  void renderFrame().catch((error) => {
    if (player) post('error', { message: error instanceof Error ? error.message : String(error) });
  });
}

function pause(): void {
  cancelAnimationFrame(raf);
  setPlaying(false);
  audio?.sync(currentTime, false);
}

function play(): void {
  if (!player || !film || playing) return;
  const duration = film.duration;
  if (currentTime >= duration) void seek(0);
  setPlaying(true);
  playAnchor = performance.now() - currentTime * 1000;
  audio?.sync(currentTime, true, true);
  const frame = (now: number) => {
    if (!playing) return;
    currentTime = Math.min(duration, (now - playAnchor) / 1000);
    void renderFrame().then(() => {
      if (!playing) return;
      audio?.sync(currentTime, true);
      if (currentTime >= duration) pause();
      else raf = requestAnimationFrame(frame);
    }).catch((error) => {
      pause();
      post('error', { message: error instanceof Error ? error.message : String(error) });
    });
  };
  raf = requestAnimationFrame(frame);
}

function scrub(time: number): void {
  if (!player || !film) return;
  currentTime = Math.min(film.duration, Math.max(0, time));
  scheduleRender();
}

async function seek(time: number): Promise<boolean> {
  if (!player || !film) return false;
  currentTime = Math.min(film.duration, Math.max(0, time));
  try {
    await renderFrame();
  } catch (error) {
    post('error', { message: error instanceof Error ? error.message : String(error) });
    return false;
  }
  audio?.sync(currentTime, playing, true);
  return true;
}

function step(direction: number): void {
  if (!film) return;
  pause();
  void seek(currentTime + direction / film.fps);
}

function disposeCurrent(): void {
  pause();
  player?.dispose();
  audio?.dispose();
  video?.destroy();
  player = null;
  audio = null;
  video = null;
  film = null;
  currentTime = 0;
  drawMs = 0;
  maxDrawMs = 0;
  playButton.disabled = true;
  previousButton.disabled = true;
  nextButton.disabled = true;
  seekInput.disabled = true;
}

async function load(input: Film, showControls: boolean): Promise<void> {
  const generation = ++loadGeneration;
  disposeCurrent();
  controls.style.display = showControls ? '' : 'none';
  showOverlay('校验 film、加载资源并初始化 3D 场景…');
  post('loading');
  let nextPlayer: Player | null = null;
  let nextAudio: PreviewAudioMixer | null = null;
  let nextVideo: VideoFrameCache | null = null;
  try {
    const three = filmMayUseThree(input)
      ? await loadThree()
      : (globalThis as unknown as { THREE?: ThreeModule }).THREE;
    if (generation !== loadGeneration) return;
    const normalized = validateFilm(input);
    nextVideo = new VideoFrameCache();
    nextAudio = new PreviewAudioMixer(normalized, (error) => {
      post('audio-error', { message: error instanceof Error ? error.message : String(error) });
    });
    // The player paints straight onto the visible canvas: one surface, no copy.
    const surface = (width: number, height: number): HTMLCanvasElement => {
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };
    nextPlayer = new Player(normalized, {
      canvasFactory: surface,
      ...(three ? { three } : {}),
      videoProvider: nextVideo,
    });
    // Let the loading overlay paint before synchronous shader compilation.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await Promise.all([nextPlayer.ready, nextAudio.ready]);
    if (generation !== loadGeneration) {
      nextPlayer.dispose();
      nextAudio.dispose();
      nextVideo.destroy();
      return;
    }
    player = nextPlayer;
    audio = nextAudio;
    video = nextVideo;
    film = normalized;
    seekInput.max = String(normalized.duration);
    playButton.disabled = false;
    previousButton.disabled = false;
    nextButton.disabled = false;
    seekInput.disabled = false;
    currentTime = 0;
    await renderFrame();
    overlay.classList.add('hidden');
    post('loaded', { duration: normalized.duration, width: normalized.width, height: normalized.height });
  } catch (error) {
    nextPlayer?.dispose();
    nextAudio?.dispose();
    nextVideo?.destroy();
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
        void load(data.film as Film, data.controls !== false);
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
            time: clampTime(time, film?.duration ?? 0),
            clips: audioAt(time),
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
          if (generation !== loadGeneration) throw new Error('Film changed while capturing the frame');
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
