import type { AudioClipData, RuntimeComposition } from '../protocol.js';
import { asTicktoonError } from '../runtime/errors.js';

interface AudioEntry {
  data: AudioClipData;
  element: HTMLAudioElement;
  objectUrl: string;
  lastSeekAt: number;
}

const SEEK_THRESHOLD = 0.5;
const RATE_THRESHOLD = 0.12;
const SEEK_COOLDOWN_MS = 600;

/** Browser-only preview audio. Wall-clock drift correction never enters deterministic frame rendering. */
export class PreviewAudioMixer {
  readonly ready: Promise<void>;

  private readonly entries: AudioEntry[] = [];
  private disposed = false;

  constructor(composition: RuntimeComposition) {
    for (const track of composition.tracks) {
      if (track.kind !== 'audio') continue;
      for (const data of track.clips) {
        const element = document.createElement('audio');
        element.preload = 'auto';
        element.volume = data.volume;
        element.loop = data.role === 'bgm';
        element.style.display = 'none';
        document.body.appendChild(element);
        this.entries.push({ data, element, objectUrl: '', lastSeekAt: -Infinity });
      }
    }
    this.ready = this.load().catch((error) => {
      this.dispose();
      throw error;
    });
  }

  sync(time: number, playing: boolean, forceSeek = false): void {
    if (this.disposed) return;
    const now = performance.now();
    for (const entry of this.entries) {
      const { data, element } = entry;
      const inRange = time >= data.start && time < data.start + data.duration;
      if (!inRange) {
        if (!element.paused) element.pause();
        element.playbackRate = 1;
        continue;
      }

      const desired = (data.sourceStart ?? 0) + time - data.start;
      const drift = element.currentTime - desired;
      if (forceSeek) entry.lastSeekAt = -Infinity;
      if ((forceSeek || Math.abs(drift) > SEEK_THRESHOLD) && element.readyState >= 1 && !element.seeking) {
        if (now - entry.lastSeekAt > SEEK_COOLDOWN_MS || forceSeek) {
          element.currentTime = desired;
          entry.lastSeekAt = now;
        }
      } else if (element.readyState >= 3 && !element.seeking) {
        if (Math.abs(drift) > RATE_THRESHOLD) element.playbackRate = drift > 0 ? 0.95 : 1.05;
        else if (Math.abs(drift) <= 0.08) element.playbackRate = 1;
      }

      if (playing && element.paused) void element.play().catch(() => {});
      else if (!playing && !element.paused) {
        element.pause();
        element.playbackRate = 1;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries) {
      entry.element.pause();
      entry.element.removeAttribute('src');
      entry.element.load();
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      entry.element.remove();
    }
    this.entries.length = 0;
  }

  private async load(): Promise<void> {
    await Promise.all(this.entries.map(async (entry) => {
      try {
        const response = await fetch(entry.data.src);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (this.disposed) throw new Error('Audio mixer was disposed during preload');
        entry.objectUrl = URL.createObjectURL(blob);
        entry.element.src = entry.objectUrl;
        await waitForMedia(entry.element, () => this.disposed);
        if (this.disposed) throw new Error('Audio mixer was disposed during media initialization');
      } catch (error) {
        throw asTicktoonError(error, 'Audio preview preload failed', {
          clipId: entry.data.id,
          resourceId: entry.data.src,
        });
      }
    }));
  }
}

function waitForMedia(element: HTMLAudioElement, disposed: () => boolean): Promise<void> {
  if (element.readyState >= 1) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      element.removeEventListener('loadedmetadata', check);
      element.removeEventListener('canplay', check);
      element.removeEventListener('error', fail);
      element.removeEventListener('emptied', check);
    };
    const check = () => {
      if (disposed()) { cleanup(); reject(new Error('Audio mixer was disposed during media initialization')); return; }
      if (element.readyState >= 1) { cleanup(); resolve(); }
    };
    const fail = () => { cleanup(); reject(new Error('Audio element failed to initialize')); };
    element.addEventListener('loadedmetadata', check);
    element.addEventListener('canplay', check);
    element.addEventListener('error', fail);
    element.addEventListener('emptied', check);
    element.load();
  });
}
