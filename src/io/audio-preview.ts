import type { RuntimeAudioEvent, RuntimeFilm } from '../protocol.js';
import { asTicktoonError } from '../runtime/errors.js';
import { audioGain } from './media/audio-gain.js';

interface AudioEntry {
  element: HTMLAudioElement;
  objectUrl: string;
  lastSeekAt: number;
  playRequest: number;
  playPending: boolean;
}

const SEEK_THRESHOLD = 0.5;
const RATE_THRESHOLD = 0.12;
const SEEK_COOLDOWN_MS = 600;

/**
 * Browser-only preview audio. One element per source file, driven by whichever
 * event currently covers the playhead. Wall-clock drift correction never enters
 * deterministic frame rendering.
 */
export class PreviewAudioMixer {
  readonly ready: Promise<void>;

  private readonly events: readonly RuntimeAudioEvent[];
  private readonly entries = new Map<string, AudioEntry>();
  private readonly onPlaybackError: (error: unknown) => void;
  private disposed = false;

  constructor(film: RuntimeFilm, onPlaybackError: (error: unknown) => void = () => {}) {
    this.onPlaybackError = onPlaybackError;
    this.events = film.audio;
    for (const src of new Set(this.events.map((event) => event.src))) {
      const element = document.createElement('audio');
      element.preload = 'auto';
      element.style.display = 'none';
      document.body.appendChild(element);
      this.entries.set(src, { element, objectUrl: '', lastSeekAt: -Infinity, playRequest: 0, playPending: false });
    }
    this.ready = this.load().catch((error) => {
      this.dispose();
      throw error;
    });
  }

  sync(time: number, playing: boolean, forceSeek = false): void {
    if (this.disposed) return;
    const now = performance.now();
    for (const [src, entry] of this.entries) {
      const active = this.eventAt(src, time);
      const { element } = entry;
      if (!active) {
        entry.playRequest += 1;
        entry.playPending = false;
        if (!element.paused) element.pause();
        element.playbackRate = 1;
        continue;
      }

      const local = time - active.at;
      // Same envelope as the export path so preview never hides a bad fade.
      element.volume = audioGain(active, local);
      element.loop = active.role === 'bgm';
      const desired = active.sourceStart + local;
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

      if (playing && element.paused) {
        // A non-looping file may end before its event does when `duration`
        // defaults to the film end. Do not restart it on every later frame;
        // seeking back inside the event resets `ended` by setting currentTime.
        if (!entry.playPending && !(element.ended && !element.loop)) {
          entry.playPending = true;
          const request = ++entry.playRequest;
          void element.play().then(() => {
            entry.playPending = false;
            if (request !== entry.playRequest) element.pause();
          }).catch((error) => {
            entry.playPending = false;
            if (error?.name === 'AbortError') return;
            if (request === entry.playRequest) this.onPlaybackError(error);
          });
        }
      } else if (!playing) {
        entry.playRequest += 1;
        entry.playPending = false;
        if (!element.paused) element.pause();
        element.playbackRate = 1;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) {
      entry.playRequest += 1;
      entry.playPending = false;
      entry.element.pause();
      entry.element.removeAttribute('src');
      entry.element.load();
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      entry.element.remove();
    }
    this.entries.clear();
  }

  /** Events may overlap; the first match wins so one file plays at most once. */
  private eventAt(src: string, time: number): RuntimeAudioEvent | null {
    for (const event of this.events) {
      if (event.src !== src) continue;
      if (time >= event.at && time < event.at + event.duration) return event;
    }
    return null;
  }

  private async load(): Promise<void> {
    await Promise.all([...this.entries].map(async ([src, entry]) => {
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (this.disposed) throw new Error('Audio mixer was disposed during preload');
        entry.objectUrl = URL.createObjectURL(blob);
        entry.element.src = entry.objectUrl;
        await waitForMedia(entry.element, () => this.disposed);
        if (this.disposed) throw new Error('Audio mixer was disposed during media initialization');
      } catch (error) {
        throw asTicktoonError(error, 'Audio preview preload failed', { resourceId: src });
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
