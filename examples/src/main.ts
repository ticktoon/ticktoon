import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Player, type ThreeModule } from 'ticktoon';
import { createPreviewAudioSink, exportFilm } from 'ticktoon/io';
import { film } from './film';

// The engine never bundles a 3D library: the host hands one in, and every layer
// of the film shares its WebGL context.
const three = { ...THREE, GLTFLoader } as unknown as ThreeModule;
const sfx = createPreviewAudioSink();

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
};

const mount = $('mount');
const playButton = $<HTMLButtonElement>('play');
const scrub = $<HTMLInputElement>('scrub');
const readout = $('readout');
const exportButton = $<HTMLButtonElement>('export');
const filmCode = $<HTMLElement>('film-code');
const loading = $('loading');
const loadingText = $<HTMLElement>('loading-text');
filmCode.textContent = film.code;

let loadingTimer: ReturnType<typeof setTimeout> | undefined;
let activePaints = 0;
function showLoading(text: string, error = false): void {
  loadingText.textContent = text;
  loading.classList.toggle('error', error);
  loading.classList.add('visible');
}
function hideLoading(): void {
  loading.classList.remove('visible', 'error');
}

const { duration, fps } = film;
const totalFrames = Math.round(duration * (fps ?? 30));
mount.style.aspectRatio = `${film.width} / ${film.height}`;

showLoading('初始化引擎与 3D 场景…');
await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
let player: Player;
try {
  player = new Player(film, { three, audio: sfx.sink });
  window.addEventListener('pagehide', () => {
    sfx.dispose();
    player.dispose();
  });
  await player.ready;
} catch (error) {
  showLoading(error instanceof Error ? error.message : String(error), true);
  throw error;
}
export { player };
mount.append(player.canvas);

const requestedTime = Number(new URLSearchParams(window.location.search).get('t'));
const initialTime = Number.isFinite(requestedTime)
  ? Math.min(duration, Math.max(0, requestedTime))
  : 0;
const state = { time: initialTime, playing: false, scrubbing: false, last: performance.now() };
let raf = 0;
scrub.max = String(duration);
scrub.step = String(1 / (fps ?? 30));

async function paint(): Promise<void> {
  const time = state.time;
  const frame = player.frameAt(time);
  activePaints += 1;
  let failed = false;
  clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => showLoading('加载资源 / 准备 3D 场景…'), 120);
  try {
    await player.render(frame);
    if (!state.scrubbing) scrub.value = String(time);
    readout.textContent = `${time.toFixed(2)} / ${duration.toFixed(2)} s · Frame ${frame} / ${totalFrames}`;
  } catch (error) {
    failed = true;
    showLoading(error instanceof Error ? error.message : String(error), true);
    console.warn('demo frame failed', error);
  } finally {
    activePaints -= 1;
    if (activePaints === 0) {
      clearTimeout(loadingTimer);
      if (!failed) hideLoading();
    }
  }
}

function setPlaying(playing: boolean): void {
  state.playing = playing;
  sfx.setEnabled(playing);
  playButton.textContent = playing ? 'Pause' : 'Play';
  cancelAnimationFrame(raf);
  raf = 0;
  if (playing) {
    if (state.time >= duration) state.time = 0;
    state.last = performance.now();
    raf = requestAnimationFrame(tickLoop);
  }
}

function tickLoop(now: number): void {
  if (!state.playing) return;
  raf = 0;
  const delta = Math.min(0.25, (now - state.last) / 1000);
  state.last = now;
  state.time += delta;
  if (state.time >= duration) state.time %= duration;
  void paint().then(() => {
    if (state.playing && raf === 0) raf = requestAnimationFrame(tickLoop);
  });
}

playButton.addEventListener('click', () => {
  sfx.resume();
  setPlaying(!state.playing);
});

scrub.addEventListener('pointerdown', () => {
  state.scrubbing = true;
  setPlaying(false);
});
scrub.addEventListener('pointerup', () => {
  state.scrubbing = false;
});
scrub.addEventListener('input', () => {
  state.time = Number(scrub.value);
  paint();
});

function stepFrame(direction: -1 | 1): void {
  setPlaying(false);
  const frame = player.frameAt(state.time) + direction;
  state.time = Math.min(duration, Math.max(0, frame / (fps ?? 30)));
  void paint();
}

window.addEventListener('keydown', (event) => {
  if (event.key === ' ') {
    event.preventDefault();
    sfx.resume();
    setPlaying(!state.playing);
  }
  if (event.key === 'ArrowLeft') stepFrame(-1);
  if (event.key === 'ArrowRight') stepFrame(1);
});

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle>;
};

exportButton.addEventListener('click', async () => {
  const picker = (window as SaveFilePickerWindow).showSaveFilePicker;
  if (!picker) {
    exportButton.textContent = 'Unsupported';
    exportButton.title = 'Direct saving requires desktop Chrome or Edge.';
    exportButton.dataset.state = 'error';
    return;
  }

  exportButton.disabled = true;
  setPlaying(false);
  exportButton.textContent = 'Export MP4';
  exportButton.title = '';
  delete exportButton.dataset.state;
  exportButton.style.setProperty('--export-progress', '0%');
  let writable: FileSystemWritableFileStream | null = null;
  try {
    const fileHandle = await picker.call(window, {
      suggestedName: 'ticktoon-demo.mp4',
      types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
    });
    exportButton.textContent = 'Exporting 0%';
    const started = performance.now();
    const stream = await exportFilm(film, {
      three,
      onProgress: (value) => {
        const percent = Math.round(value * 100);
        exportButton.style.setProperty('--export-progress', `${percent}%`);
        exportButton.textContent = `Exporting ${percent}%`;
      },
    });

    writable = await fileHandle.createWritable();
    const reader = stream.getReader();
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = new Uint8Array(value.byteLength);
      chunk.set(value);
      await writable.write(chunk);
      bytes += value.byteLength;
    }
    await writable.close();
    writable = null;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    exportButton.textContent = 'Saved';
    exportButton.dataset.state = 'success';
    exportButton.title = `${fileHandle.name}\nVideo: ${duration.toFixed(1)} s\nFile size: ${(bytes / 1048576).toFixed(2)} MB\nEncoding time: ${seconds} s`;
  } catch (error) {
    if (writable) await writable.abort().catch(() => {});
    if (error instanceof DOMException && error.name === 'AbortError') {
      exportButton.textContent = 'Export MP4';
      exportButton.title = '';
      delete exportButton.dataset.state;
      exportButton.style.setProperty('--export-progress', '0%');
    } else {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('demo', error);
      exportButton.textContent = 'Export failed';
      exportButton.dataset.state = 'error';
      exportButton.title = message;
    }
  } finally {
    exportButton.disabled = false;
  }
});

setPlaying(false);
void paint();

// Host automation hook: `ticktoon render` calls this instead of the Save dialog.
const hostBridge = window as typeof window & {
  __ticktoonExport?: (options?: { onProgress?: (progress: number) => void }) => Promise<ReadableStream<Uint8Array>>;
};
hostBridge.__ticktoonExport = (options = {}) => exportFilm(film, { three, ...options });
