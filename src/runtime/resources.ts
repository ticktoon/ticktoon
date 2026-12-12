import type { FilmResource } from '../protocol.js';
import { asTicktoonError } from './errors.js';
import { ResourcePool, type ResourcePoolOptions } from './resource-pool.js';

export { ResourcePool, fontBytes } from './resource-pool.js';
export type { DataLoader, FontLoader, ImageLoader, ResourcePoolOptions, ResourcePoolStats } from './resource-pool.js';

/** Video resources are descriptors only: decoding belongs to the host's frame sources. */
export interface VideoResourceRef {
  src: string;
  start: number;
}

/** Loaders belong to the pool the film shares with its host. */
export type ResourceStoreOptions = ResourcePoolOptions;

/**
 * The film's view of the shared pool. Declaring is synchronous and free; nothing
 * is fetched until acquire() runs, so a dry run costs no network.
 */
export class ResourceStore {
  private readonly byName = new Map<string, FilmResource>();
  private readonly videos = new Map<string, VideoResourceRef>();
  private readonly pool: ResourcePool;
  private pending: Promise<void> | null = null;
  private disposed = false;

  constructor(pool: ResourcePool) {
    this.pool = pool;
  }

  /** Validates and records names only. Call acquire() before the film runs. */
  declare(resources: FilmResource[] | undefined): void {
    if (this.disposed) throw new Error('Resource store is disposed');
    const entries = resources ?? [];
    assertUniqueNames(entries);
    for (const resource of entries) {
      if (resource.type === 'video') {
        this.videos.set(resource.name, { src: resource.src, start: resource.start ?? 0 });
        continue;
      }
      this.byName.set(resource.name, resource);
    }
  }

  /** Idempotent. Concurrent callers wait on the same load. */
  acquire(): Promise<void> {
    if (this.pending) return this.pending;
    if (this.disposed) return Promise.reject(new Error('Resource store is disposed'));
    this.pending = Promise.all(
      [...this.byName.values()].map((resource) => this.pool.acquire(resource)),
    ).then(() => undefined);
    return this.pending;
  }

  image(name: string): CanvasImageSource | null {
    const resource = this.byName.get(name);
    return resource ? this.pool.image(resource.src) : null;
  }

  font(name: string): FontFace | null {
    const resource = this.byName.get(name);
    return resource ? this.pool.font(resource.src) : null;
  }

  data(name: string): Uint8Array | null {
    const resource = this.byName.get(name);
    return resource ? this.pool.data(resource.src) : null;
  }

  video(name: string): VideoResourceRef | null {
    return this.videos.get(name) ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.byName.clear();
    this.videos.clear();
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
