/**
 * The engine's own render page.
 *
 * `ticktoon shot` / `render` need a page that holds the film's canvas, but the
 * author should never have to write one: this page asks the host for the
 * compiled film, builds a `Player` from it, and publishes the two automation
 * hooks (`__ticktoonCapture`, `__ticktoonExport`) the host drives. There is no
 * slider, no readout and no page contract to satisfy.
 */
import { Player } from '../src/player.js';
import { exportFilm } from '../src/io/export.js';
import { VideoFrameCache } from '../src/io/media/video-frame-cache.js';
import { validateFilm } from '../src/runtime/validate.js';
import type { ThreeModule } from '../src/film/three-layer.js';
import { filmMayUseThree, loadThree } from './three-loader.js';

const mount = document.getElementById('mount') as HTMLDivElement;
const statusLabel = document.getElementById('status') as HTMLSpanElement;
const errorLabel = document.getElementById('error') as HTMLSpanElement;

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
}

const host = window as HostWindow;

interface FilmPayload {
  film?: unknown;
  error?: string;
}

async function boot(): Promise<void> {
  const response = await fetch('/film?t=' + Date.now(), { cache: 'no-store' });
  const payload = (await response.json()) as FilmPayload;
  if (payload.error || !payload.film) throw new Error(payload.error ?? `/film 返回 HTTP ${response.status}`);

  statusLabel.textContent = '加载资源并初始化…';
  const three: ThreeModule | undefined = filmMayUseThree(payload.film as never) ? await loadThree() : undefined;
  const film = validateFilm(payload.film);
  const video = new VideoFrameCache();

  // Draw straight onto the page surface: one canvas, no copy between painting
  // and capture.
  const surface = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.aspectRatio = `${width} / ${height}`;
    return canvas;
  };

  const player = new Player(film, {
    canvasFactory: surface,
    videoProvider: video,
    ...(three ? { three } : {}),
  });
  await player.ready;
  mount.replaceChildren(player.canvas);
  await player.renderAt(0);

  host.__ticktoonCapture = {
    canvas: player.canvas,
    seek: async (time: number) => {
      await player.renderAt(time);
    },
  };
  host.__ticktoonExport = (options = {}) =>
    exportFilm(film, { ...(three ? { three } : {}), ...options });

  statusLabel.textContent = `${film.width}×${film.height} · ${film.fps} fps · ${film.duration.toFixed(2)}s`;
  host.__ticktoonReady = {
    ok: true,
    width: film.width,
    height: film.height,
    fps: film.fps,
    duration: film.duration,
  };
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  statusLabel.textContent = '启动失败';
  errorLabel.textContent = message;
  errorLabel.title = message;
  host.__ticktoonReady = { ok: false, error: message };
});
