import type { VideoFrameSources } from '../runtime/video-frames.js';
import type { RuntimeComposition } from '../protocol.js';
import { asTicktoonError } from '../runtime/errors.js';
import { videoResourceBindings, type VideoResourceBinding } from './media/video-resources.js';

interface VideoEntry {
  binding: VideoResourceBinding;
}

/**
 * Browser video I/O and seek scheduling. One element per source file; a scene
 * reads its frame through api.video() and decides placement and masking.
 */
export class PreviewVideoMixer {
  readonly ready: Promise<void>;
  readonly videoSources: VideoFrameSources = {};
  private readonly entries: VideoEntry[] = [];
  private readonly elements = new Map<string, HTMLVideoElement>();
  private readonly objectUrls = new Map<string, string>();
  private readonly lastSeekAt = new Map<string, number>();
  private disposed = false;

  constructor(composition: RuntimeComposition, private readonly onSeeked: () => void = () => {}) {
    for (const binding of videoResourceBindings(composition)) {
      this.entries.push({ binding });
      if (this.elements.has(binding.src)) continue;
      const element = document.createElement('video');
      element.muted = true;
      element.playsInline = true;
      element.preload = 'auto';
      element.style.display = 'none';
      document.body.appendChild(element);
      this.elements.set(binding.src, element);
      this.lastSeekAt.set(binding.src, -Infinity);
    }
    for (const entry of this.entries) {
      const element = this.elements.get(entry.binding.src)!;
      this.videoSources[entry.binding.sourceKey] = () => element.readyState >= 2 && !this.disposed ? element : null;
    }
    this.ready = this.load().catch((error) => {
      this.dispose();
      throw error;
    });
  }

  sync(time: number, playing: boolean, forceSeek = false): void {
    if (this.disposed) return;
    const now = performance.now();
    for (const [src, element] of this.elements) {
      const active = this.bindingAt(src, time);
      if (!active) {
        if (!element.paused) element.pause();
        continue;
      }
      const desired = active.sourceStart + time - active.start;
      if (forceSeek) this.lastSeekAt.set(src, -Infinity);
      if ((forceSeek || Math.abs(element.currentTime - desired) > 0.5) && element.readyState >= 1 && !element.seeking) {
        if (now - (this.lastSeekAt.get(src) ?? -Infinity) > 400 || forceSeek) {
          element.currentTime = desired;
          this.lastSeekAt.set(src, now);
        }
      }
      if (playing && element.paused) void element.play().catch(() => {});
      else if (!playing && !element.paused) element.pause();
    }
  }

  /** Wait until active video elements have presented the requested seek frame. */
  async settle(time: number): Promise<void> {
    if (this.disposed) return;
    const pending: Promise<void>[] = [];
    for (const [src, element] of this.elements) {
      const active = this.bindingAt(src, time);
      if (!active || element.readyState < 2) continue;
      const desired = active.sourceStart + time - active.start;
      if (!element.seeking && Math.abs(element.currentTime - desired) < 0.001) continue;
      pending.push(waitForSeekFrame(element, desired));
    }
    await Promise.all(pending);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const element of this.elements.values()) {
      element.pause();
      element.removeEventListener('seeked', this.onSeeked);
      element.removeAttribute('src');
      element.load();
      element.remove();
    }
    for (const url of this.objectUrls.values()) URL.revokeObjectURL(url);
    this.elements.clear();
    this.objectUrls.clear();
    this.lastSeekAt.clear();
    this.entries.length = 0;
  }

  /** Windows never overlap across scenes, so one source has at most one active binding. */
  private bindingAt(src: string, time: number): VideoResourceBinding | null {
    for (const entry of this.entries) {
      const { binding } = entry;
      if (binding.src !== src) continue;
      if (time >= binding.start && time < binding.start + binding.duration) return binding;
    }
    return null;
  }

  private async load(): Promise<void> {
    await Promise.all([...this.elements].map(async ([src, element]) => {
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (this.disposed) throw new Error('Video mixer was disposed during preload');
        const objectUrl = URL.createObjectURL(blob);
        this.objectUrls.set(src, objectUrl);
        element.addEventListener('seeked', this.onSeeked);
        element.src = objectUrl;
        await waitForMedia(element, 2, () => this.disposed);
        if (this.disposed) throw new Error('Video mixer was disposed during media initialization');
      } catch (error) {
        throw asTicktoonError(error, 'Video preview preload failed', { resourceId: src });
      }
    }));
  }
}

function waitForSeekFrame(element: HTMLVideoElement, desired: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let presenting = false;
    const cleanup = () => {
      element.removeEventListener('seeked', onSeeked);
      element.removeEventListener('error', onError);
      element.removeEventListener('emptied', onError);
    };
    const onSeeked = () => {
      if (Math.abs(element.currentTime - desired) >= 0.001) {
        try {
          if (!element.seeking) element.currentTime = desired;
        } catch (error) {
          cleanup();
          reject(error);
        }
        return;
      }
      if (presenting) return;
      presenting = true;
      const presented = () => {
        cleanup();
        resolve();
      };
      if (typeof element.requestVideoFrameCallback === 'function') {
        element.requestVideoFrameCallback(presented);
      } else {
        presented();
      }
    };
    const onError = () => {
      cleanup();
      reject(new Error('Video element failed while seeking the capture frame'));
    };
    element.addEventListener('seeked', onSeeked);
    element.addEventListener('error', onError);
    element.addEventListener('emptied', onError);
    if (!element.seeking && Math.abs(element.currentTime - desired) < 0.001) {
      cleanup();
      resolve();
      return;
    }
    try {
      if (!element.seeking) element.currentTime = desired;
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function waitForMedia(element: HTMLVideoElement, readyState: number, disposed: () => boolean): Promise<void> {
  if (element.readyState >= readyState) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      element.removeEventListener('loadedmetadata', check);
      element.removeEventListener('loadeddata', check);
      element.removeEventListener('canplay', check);
      element.removeEventListener('error', fail);
      element.removeEventListener('emptied', check);
    };
    const check = () => {
      if (disposed()) { cleanup(); reject(new Error('Video mixer was disposed during media initialization')); return; }
      if (element.readyState >= readyState) { cleanup(); resolve(); }
    };
    const fail = () => { cleanup(); reject(new Error('Video element failed to initialize')); };
    element.addEventListener('loadedmetadata', check);
    element.addEventListener('loadeddata', check);
    element.addEventListener('canplay', check);
    element.addEventListener('error', fail);
    element.addEventListener('emptied', check);
    element.load();
  });
}
