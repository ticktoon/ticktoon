import { CanvasCompositor } from 'ticktoon';
import { exportComposition } from 'ticktoon/io';
import { composition } from './scenes';
import scenesSource from './scenes.ts?raw';

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
};

const mount = $('mount');
const playButton = $<HTMLButtonElement>('play');
const prevButton = $<HTMLButtonElement>('prev');
const nextButton = $<HTMLButtonElement>('next');
const scrub = $<HTMLInputElement>('scrub');
const readout = $('readout');
const exportButton = $<HTMLButtonElement>('export');
const sceneCode = $<HTMLElement>('scene-code');
sceneCode.textContent = scenesSource;

const { duration } = composition;
const fps = composition.fps ?? 30;
mount.style.aspectRatio = `${composition.width} / ${composition.height}`;

const compositor = new CanvasCompositor(composition);
await compositor.ready;
mount.append(compositor.canvas);

const state = { time: 0, playing: false, scrubbing: false, last: performance.now() };
scrub.max = String(duration);
scrub.step = String(1 / fps);

function paint(): void {
  if (!compositor.isPrepared(state.time)) {
    // Scenes load on first use; the previous frame stays on screen meanwhile.
    void compositor.prepare(state.time, { prefetch: true }).then(paint).catch((error) => {
      console.warn('demo', error);
    });
    return;
  }
  compositor.tick(state.time);
  if (!state.scrubbing) scrub.value = String(state.time);
  const frame = Math.min(Math.floor(state.time * fps), Math.round(duration * fps) - 1);
  readout.textContent = `${state.time.toFixed(2)} / ${duration.toFixed(2)} s · Frame ${frame}`;
}

function setPlaying(playing: boolean): void {
  state.playing = playing;
  playButton.textContent = playing ? 'Pause' : 'Play';
}

function tickLoop(now: number): void {
  const delta = Math.min(0.25, (now - state.last) / 1000);
  state.last = now;
  if (state.playing) {
    state.time += delta;
    if (state.time >= duration) state.time %= duration;
  }
  paint();
  requestAnimationFrame(tickLoop);
}

playButton.addEventListener('click', () => setPlaying(!state.playing));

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

prevButton.addEventListener('click', () => {
  setPlaying(false);
  state.time = Math.max(0, (Math.round(state.time * fps) - 1) / fps);
  paint();
});

nextButton.addEventListener('click', () => {
  setPlaying(false);
  state.time = Math.min(duration, (Math.round(state.time * fps) + 1) / fps);
  paint();
});

window.addEventListener('keydown', (event) => {
  if (event.key === ' ') {
    event.preventDefault();
    setPlaying(!state.playing);
  }
  if (event.key === 'ArrowLeft') prevButton.click();
  if (event.key === 'ArrowRight') nextButton.click();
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
    const stream = await exportComposition(composition, {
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
paint();
requestAnimationFrame(tickLoop);
