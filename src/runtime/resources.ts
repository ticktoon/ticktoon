import type { ClipResource } from '../protocol.js';
import { asTicktoonError } from './errors.js';
import { ResourcePool, type ResourcePoolOptions } from './resource-pool.js';

export { ResourcePool, fontBytes } from './resource-pool.js';
export type { DataLoader, FontLoader, ImageLoader, ResourcePoolOptions, ResourcePoolStats } from './resource-pool.js';

/** Video resources are descriptors only: decoding belongs to the host's frame sources. */
export interface VideoResourceRef {
  src: string;
  start: number;
}

/** Loaders belong to the shared pool, not to a single scene. */
export type ResourceStoreOptions = ResourcePoolOptions;

/**
 * Per-scene view of the shared pool. Declaring is synchronous and free; nothing
 * is fetched until acquire() runs, which is what makes loading lazy per scene.
 */
export class ResourceStore {
  private readonly byName = new Map<string, ClipResource>();
  private readonly videos = new Map<string, VideoResourceRef>();
  private readonly pool: ResourcePool;
  private readonly sceneId: string;
  private pending: Promise<void> | null = null;
  private disposed = false;

  constructor(pool: ResourcePool, sceneId: string) {
    this.pool = pool;
    this.sceneId = sceneId;
  }

  /** Validates and records names only. Call acquire() before the scene runs. */
  declare(resources: ClipResource[] | undefined): void {
    if (this.disposed) throw new Error(`Resource store for scene ${this.sceneId} is disposed`);
    const entries = resources ?? [];
    assertUniqueNames(entries, this.sceneId);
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
    if (this.disposed) return Promise.reject(new Error(`Resource store for scene ${this.sceneId} is disposed`));
    this.pending = Promise.all(
      [...this.byName.values()].map((resource) => this.pool.acquire(resource, this.sceneId)),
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

function assertUniqueNames(resources: ClipResource[], sceneId: string): void {
  const names = new Set<string>();
  for (const resource of resources) {
    const key = `${resource.type}:${resource.name}`;
    if (names.has(key)) {
      throw asTicktoonError(new Error(resource.name), `Duplicate ${resource.type} resource name`, {
        sceneId,
        resourceId: resource.name,
      });
    }
    names.add(key);
  }
}
