/**
 * The engine's own workbench page.
 *
 * `ticktoon workbench` / `shot` / `render` need a page that holds the film's
 * canvas, but the author should never have to write one: this page asks the host
 * for the compiled film, builds a `Player` from it, and provides playback plus
 * the automation hooks (`__ticktoonCapture`, `__ticktoonExport`,
 * `__ticktoonUpdate`) the host drives. There is no bundler, no dev server and no
 * page contract to satisfy.
 */
import { Player } from '../src/player.js';
import { exportFilm } from '../src/io/export.js';
import { PreviewAudioMixer } from '../src/io/audio-preview.js';
import { createPreviewAudioSink, type PreviewAudioSink } from '../src/io/media/procedural-audio.js';
import { VideoFrameCache } from '../src/io/media/video-frame-cache.js';
import { validateFilm } from '../src/runtime/validate.js';
import type { RuntimeFilm } from '../src/protocol.js';
import type { ThreeModule } from '../src/film/three-layer.js';
import { filmMayUseThree, loadThree } from './three-loader.js';

const mount = document.getElementById('mount') as HTMLDivElement;
const statusLabel = document.getElementById('status') as HTMLSpanElement;
const errorLabel = document.getElementById('error') as HTMLSpanElement;
const diagnosticsLabel = document.getElementById('diagnostics') as HTMLPreElement;
const playButton = document.getElementById('play') as HTMLButtonElement;
const previousButton = document.getElementById('prev') as HTMLButtonElement;
const nextButton = document.getElementById('next') as HTMLButtonElement;
const seekInput = document.getElementById('seek') as HTMLInputElement;
const timeLabel = document.getElementById('time') as HTMLSpanElement;
const controls = document.getElementById('controls') as HTMLDivElement;

interface ReadyState {
  ok: boolean;
  error?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
}

interface HostWindow extends Window {
  __ticktoonReady?: ReadyState;
  __ticktoonCapture?: { canvas: HTMLCanvasElement; seek(time: number): Promise<void> };
  __ticktoonExport?: (options?: { onProgress?: (progress: number) => void }) => Promise<ReadableStream<Uint8Array>>;
  __ticktoonUpdate?: () => Promise<ReadyState>;
  __ticktoonLock?: () => Promise<number>;
  __ticktoonUnlock?: (token: number) => void;
}

const host = window as HostWindow;

interface FilmPayload {
  film?: unknown;
  error?: string;
}

interface Instance {
  player: Player;
  runtime: RuntimeFilm;
  audioMixer: PreviewAudioMixer;
  sfx: PreviewAudioSink;
  video: VideoFrameCache;
  three: ThreeModule | undefined;
}

let player: Player | null = null;
let runtime: RuntimeFilm | null = null;
let audioMixer: PreviewAudioMixer | null = null;
let sfx: PreviewAudioSink | null = null;
let videoCache: VideoFrameCache | null = null;
let threeModule: ThreeModule | undefined;
let currentTime = 0;
let playing = false;
let raf = 0;
let playAnchor = 0;
let loadGeneration = 0;
let pagehideBound = false;

// Captures, sheets and in-place updates all use the same Player. The page is
// the only shared resource across short-lived CLI processes, so it owns the
// queue. A lease prevents a crashed command from locking the workbench forever.
const leaseMs = 15 * 60 * 1000;
let lockSequence = 0;
let lockTail: Promise<void> = Promise.resolve();
const lockReleases = new Map<number, () => void>();

async function acquireLock(): Promise<number> {
  const token = ++lockSequence;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const previous = lockTail;
  lockTail = previous.then(() => gate);
  await previous;
  lockReleases.set(token, release);
  setTimeout(() => {
    if (lockReleases.delete(token)) release();
  }, leaseMs);
  return token;
}

function releaseLock(token: number): void {
  const release = lockReleases.get(token);
  if (!release) return;
  lockReleases.delete(token);
  release();
}

function clampTime(time: number): number {
  const duration = runtime?.duration ?? 0;
  return Math.min(duration, Math.max(0, Number.isFinite(time) ? time : 0));
}

function formatTime(time: number): string {
  const safe = Math.max(0, time);
  const minutes = Math.floor(safe / 60);
  const seconds = (safe % 60).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}`;
}

function setPlaying(value: boolean): void {
  playing = value;
  playButton.textContent = value ? '⏸' : '▶';
}

function setControlsEnabled(enabled: boolean): void {
  playButton.disabled = !enabled;
  previousButton.disabled = !enabled;
  nextButton.disabled = !enabled;
  seekInput.disabled = !enabled;
  controls.classList.toggle('disabled', !enabled);
}

function clearDiagnostics(): void {
  errorLabel.textContent = '';
  errorLabel.title = '';
  diagnosticsLabel.textContent = '';
  diagnosticsLabel.classList.remove('visible');
}

function reportFailure(error: unknown, status: string): ReadyState {
  const message = error instanceof Error ? error.message : String(error);
  statusLabel.textContent = status;
  errorLabel.textContent = '见下方诊断';
  errorLabel.title = message;
  diagnosticsLabel.textContent = message;
  diagnosticsLabel.classList.add('visible');
  const ready: ReadyState = { ok: false, error: message };
  host.__ticktoonReady = ready;
  return ready;
}

function updateUi(): void {
  if (!runtime) return;
  seekInput.max = String(runtime.duration);
  seekInput.value = String(currentTime);
  timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(runtime.duration)}`;
  const frame = player?.frameAt(currentTime) ?? 0;
  statusLabel.textContent = `${runtime.width}×${runtime.height} · ${runtime.fps} fps · frame ${frame} / ${runtime.totalFrames}`;
}

async function paint(): Promise<void> {
  if (!player) return;
  await player.renderAt(currentTime);
  updateUi();
}

function pause(): void {
  cancelAnimationFrame(raf);
  raf = 0;
  setPlaying(false);
  sfx?.setEnabled(false);
  audioMixer?.sync(currentTime, false);
}

function play(): void {
  if (!player || !runtime || playing) return;
  const activeRuntime = runtime;
  if (currentTime >= activeRuntime.duration) currentTime = 0;
  setPlaying(true);
  sfx?.resume();
  sfx?.setEnabled(true);
  audioMixer?.sync(currentTime, true, true);
  playAnchor = performance.now() - currentTime * 1000;
  const frame = (now: number) => {
    if (!playing) return;
    currentTime = Math.min(activeRuntime.duration, (now - playAnchor) / 1000);
    void paint()
      .then(() => {
        if (!playing) return;
        audioMixer?.sync(currentTime, true);
        if (currentTime >= activeRuntime.duration) pause();
        else raf = requestAnimationFrame(frame);
      })
      .catch((error: unknown) => {
        pause();
        reportFailure(error, '运行出错');
      });
  };
  raf = requestAnimationFrame(frame);
}

function togglePlay(): void {
  if (playing) pause();
  else play();
}

function step(direction: -1 | 1): void {
  if (!player || !runtime) return;
  pause();
  const frame = player.frameAt(currentTime) + direction;
  currentTime = Math.min(runtime.duration, Math.max(0, frame / runtime.fps));
  void paint()
    .then(() => audioMixer?.sync(currentTime, false, true))
    .catch((error: unknown) => reportFailure(error, '运行出错'));
}

function showAudioError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  errorLabel.textContent = `音频播放失败：${message}`;
  errorLabel.title = message;
}

async function seekTo(time: number): Promise<void> {
  pause();
  currentTime = clampTime(time);
  await paint();
  audioMixer?.sync(currentTime, false, true);
}

function dispose(instance: Instance): void {
  instance.audioMixer.dispose();
  instance.sfx.dispose();
  instance.player.dispose();
  instance.video.destroy();
}

function bindPagehide(): void {
  if (pagehideBound) return;
  pagehideBound = true;
  window.addEventListener('pagehide', () => {
    pause();
    if (player && runtime) {
      dispose({
        player,
        runtime,
        audioMixer: audioMixer as PreviewAudioMixer,
        sfx: sfx as PreviewAudioSink,
        video: videoCache as VideoFrameCache,
        three: threeModule,
      });
    }
  }, { once: true });
}

/**
 * Compiles a fresh player in the page and swaps it in only after it is ready.
 * A compile or validation error leaves the current player, frame and playback
 * position untouched; the caller reports the failure.
 */
async function loadFilm(preserveTime: boolean): Promise<ReadyState> {
  const generation = ++loadGeneration;
  const response = await fetch('/film?t=' + Date.now(), { cache: 'no-store' });
  const payload = (await response.json()) as FilmPayload;
  if (payload.error || !payload.film) {
    return reportFailure(payload.error ?? `/film 返回 HTTP ${response.status}`, '编译失败');
  }

  statusLabel.textContent = '加载资源并初始化…';
  const three: ThreeModule | undefined = filmMayUseThree(payload.film as never) ? await loadThree() : undefined;
  const film = validateFilm(payload.film);

  // Draw straight onto the page surface: one canvas, no copy between painting
  // and capture.
  const surface = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.aspectRatio = `${width} / ${height}`;
    return canvas;
  };

  const video = new VideoFrameCache();
  const activeSfx = createPreviewAudioSink();
  const activeMixer = new PreviewAudioMixer(film, showAudioError);
  const active = new Player(film, {
    canvasFactory: surface,
    videoProvider: video,
    audio: activeSfx.sink,
    ...(three ? { three } : {}),
  });
  try {
    await Promise.all([active.ready, activeMixer.ready]);
  } catch (error) {
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    throw error;
  }
  if (generation !== loadGeneration) {
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    return { ok: false, error: 'superseded' };
  }

  const previous: Instance | null = player && runtime && audioMixer && sfx && videoCache
    ? { player, runtime, audioMixer, sfx, video: videoCache, three: threeModule }
    : null;
  const previousTime = currentTime;

  player = active;
  runtime = film;
  audioMixer = activeMixer;
  sfx = activeSfx;
  videoCache = video;
  threeModule = three;
  currentTime = Math.min(film.duration, Math.max(0, preserveTime ? previousTime : 0));
  mount.replaceChildren(active.canvas);
  setControlsEnabled(true);

  try {
    await paint();
  } catch (error) {
    // A runtime error in the new film must not cost the last good frame.
    player = previous?.player ?? null;
    runtime = previous?.runtime ?? null;
    audioMixer = previous?.audioMixer ?? null;
    sfx = previous?.sfx ?? null;
    videoCache = previous?.video ?? null;
    threeModule = previous?.three;
    currentTime = previousTime;
    if (previous) mount.replaceChildren(previous.player.canvas);
    else mount.replaceChildren();
    setControlsEnabled(previous !== null);
    active.dispose();
    activeMixer.dispose();
    activeSfx.dispose();
    video.destroy();
    throw error;
  }

  if (previous) dispose(previous);
  bindPagehide();

  host.__ticktoonCapture = {
    canvas: active.canvas,
    seek: async (time: number) => {
      await seekTo(time);
    },
  };
  host.__ticktoonExport = async (options = {}) => {
    pause();
    return exportFilm(film, { ...(three ? { three } : {}), ...options });
  };

  clearDiagnostics();
  updateUi();
  const ready: ReadyState = {
    ok: true,
    width: film.width,
    height: film.height,
    fps: film.fps,
    duration: film.duration,
  };
  host.__ticktoonReady = ready;
  return ready;
}

async function updateFilm(): Promise<ReadyState> {
  const token = await acquireLock();
  const hadFrame = player !== null;
  try {
    pause();
    const ready = await loadFilm(true);
    if (!ready.ok) {
      reportFailure(ready.error ?? '编译失败', hadFrame ? '编译失败，保留上一帧' : '启动失败');
    }
    return ready;
  } catch (error) {
    return reportFailure(error, hadFrame ? '更新失败，保留上一帧' : '启动失败');
  } finally {
    releaseLock(token);
  }
}

async function boot(): Promise<void> {
  try {
    const ready = await loadFilm(false);
    if (!ready.ok) reportFailure(ready.error ?? '启动失败', '启动失败');
  } catch (error) {
    reportFailure(error, '启动失败');
  }
}

playButton.addEventListener('click', togglePlay);
previousButton.addEventListener('click', () => step(-1));
nextButton.addEventListener('click', () => step(1));
seekInput.addEventListener('input', () => {
  pause();
  void seekTo(Number(seekInput.value)).catch((error: unknown) => reportFailure(error, '运行出错'));
});

window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'BUTTON')) return;
  if (event.key === ' ') {
    event.preventDefault();
    togglePlay();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    step(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    step(1);
  }
});

host.__ticktoonUpdate = updateFilm;
host.__ticktoonLock = acquireLock;
host.__ticktoonUnlock = releaseLock;
setControlsEnabled(false);
void boot();
