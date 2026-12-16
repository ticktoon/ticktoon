import type { FilmResource } from '../protocol.js';
import { AssetPending } from './asset-pending.js';
import { asTicktoonError, TicktoonError } from './errors.js';
import { ResourcePool, type ResourcePoolOptions } from './resource-pool.js';

export { ResourcePool, fontBytes } from './resource-pool.js';
export type { DataLoader, FontLoader, ImageLoader, ResourcePoolOptions, ResourcePoolStats } from './resource-pool.js';

/** Video resources are descriptors only: decoding belongs to the host's frame sources. */
export interface VideoResourceRef {
  src: string;
}

/** Loaders belong to the pool the film shares with its host. */
export type ResourceStoreOptions = ResourcePoolOptions;

/**
 * The film's view of the shared pool. Declaring is synchronous and free; fonts
 * are prepared up front, while images and data load on first use inside tick.
 */
export class ResourceStore {
  private readonly byName = new Map<string, FilmResource>();
  private readonly videos = new Map<string, VideoResourceRef>();
  private readonly pool: ResourcePool;
  private preparingFonts: Promise<void> | null = null;
  private disposed = false;

  constructor(pool: ResourcePool) {
    this.pool = pool;
  }

  /** Validates and records names only. */
  declare(resources: FilmResource[] | undefined): void {
    if (this.disposed) throw new Error('Resource store is disposed');
    const entries = resources ?? [];
    assertUniqueNames(entries);
    for (const resource of entries) {
      if (resource.type === 'video') {
        this.videos.set(resource.name, { src: resource.src });
        continue;
      }
      this.byName.set(resource.name, resource);
    }
  }

  /** Fonts must be resident before text is drawn; they stay for the film's lifetime. */
  prepare(): Promise<void> {
    if (this.preparingFonts) return this.preparingFonts;
    if (this.disposed) return Promise.reject(new Error('Resource store is disposed'));
    const loading = Promise.all(
      [...this.byName.values()]
        .filter((resource) => resource.type === 'font')
        .map((resource) => this.pool.acquire(resource)),
    ).then(() => undefined);
    this.preparingFonts = loading.catch((error) => {
      this.preparingFonts = null;
      throw error;
    });
    return this.preparingFonts;
  }

  image(name: string): CanvasImageSource {
    const resource = this.require(name, 'image');
    const value = this.pool.image(resource.src);
    if (value === null) throw this.pending(resource);
    return value;
  }

  data(name: string): Uint8Array {
    const resource = this.require(name, 'data');
    const value = this.pool.data(resource.src);
    if (value === null) throw this.pending(resource);
    return value;
  }

  /** Async loader used by model-group build functions, which run outside a frame. */
  async loadDataSource(src: string): Promise<Uint8Array> {
    const resource: FilmResource = { type: 'data', name: src, src };
    await this.pool.acquire(resource);
    const value = this.pool.data(src);
    if (!value) throw new TicktoonError(`Data resource "${src}" did not load`, { resourceId: src });
    return value;
  }

  video(name: string): VideoResourceRef {
    const ref = this.videos.get(name);
    if (!ref) throw new TicktoonError(`Unknown video resource "${name}"`, { resourceId: name });
    return ref;
  }

  /** Give the LRU a chance to evict only after a complete frame was drawn. */
  endFrame(): void {
    if (!this.disposed) this.pool.trim();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.byName.clear();
    this.videos.clear();
  }

  private require(name: string, type: FilmResource['type']): FilmResource {
    const resource = this.byName.get(name);
    if (!resource) {
      throw new TicktoonError(`Unknown ${type} resource "${name}"`, { resourceId: name });
    }
    if (resource.type !== type) {
      throw new TicktoonError(`Resource "${name}" is not a ${type}`, { resourceId: name });
    }
    return resource;
  }

  private pending(resource: FilmResource): AssetPending {
    const ready = this.pool.acquire(resource);
    // The player normally awaits this. Avoid an unhandled rejection if a direct
    // synchronous tick caller catches AssetPending but never waits for it.
    ready.catch(() => {});
    return new AssetPending(resource.name, ready);
  }
}

function assertUniqueNames(resources: FilmResource[]): void {
  const names = new Set<string>();
  for (const resource of resources) {
    const key = `${resource.type}:${resource.name}`;
    if (names.has(key)) {
      throw asTicktoonError(new Error(resource.name), `Duplicate ${resource.type} resource name`, {
        resourceId: resource.name,
      });
    }
    names.add(key);
  }
}
