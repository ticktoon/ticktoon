import { AssetPending } from './asset-pending.js';
import { TicktoonError } from './errors.js';

export interface AssetGroup<T = any> {
  id: string;
  /** Rough GPU/resident bytes, or an estimate computed from the built value. */
  bytes?: number | ((value: T) => number);
  /** Shared groups are never evicted by LRU. Final dispose still releases them. */
  pinned?: boolean;
  build: () => T | Promise<T>;
  dispose: (value: T) => void;
}

interface Entry {
  group: AssetGroup<any>;
  value: unknown;
  bytes: number;
  status: 'idle' | 'loading' | 'ready';
  loading: Promise<unknown> | null;
  lastUsed: number;
  usedThisFrame: boolean;
  disposeWhenReady: boolean;
}

export interface AssetStreamOptions {
  groups?: readonly AssetGroup<any>[];
  /** Start evicting inactive groups above this approximate byte count. */
  highWaterBytes?: number;
  /** Evict down to this target, or until no removable group remains. */
  lowWaterBytes?: number;
}

export interface AssetStreamStats {
  groups: number;
  ready: number;
  loading: number;
  bytes: number;
  peakBytes: number;
  builds: number;
  evictions: number;
}

const DEFAULT_HIGH_WATER = 2 * 1024 * 1024 * 1024;

/**
 * Coarse group-level residency policy.
 *
 * `use(id)` is called by compiled/internal film code during tick. A missing group
 * starts one build and throws AssetPending; Player retries the same frame after
 * it resolves. After a successful frame, old non-current groups are evicted by
 * LRU. The budget is deliberately soft: active and pinned groups may exceed it.
 */
export class AssetStream {
  private readonly entries = new Map<string, Entry>();
  private readonly highWater: number;
  private readonly lowWater: number;
  private clock = 0;
  private bytes = 0;
  private peakBytes = 0;
  private builds = 0;
  private evictions = 0;
  private disposed = false;

  constructor(options: AssetStreamOptions = {}) {
    this.highWater = options.highWaterBytes ?? DEFAULT_HIGH_WATER;
    this.lowWater = options.lowWaterBytes ?? this.highWater * 0.75;
    if (!Number.isFinite(this.highWater) && this.highWater !== Infinity) {
      throw new RangeError('highWaterBytes must be finite or Infinity');
    }
    if (this.lowWater < 0 || this.lowWater > this.highWater || Number.isNaN(this.lowWater)) {
      throw new RangeError('lowWaterBytes must be >= 0 and <= highWaterBytes');
    }
    for (const group of options.groups ?? []) this.register(group);
  }

  /** Adds a compiler/model-adapter group before its first use. */
  register<T = unknown>(group: AssetGroup<T>): void {
    if (this.disposed) throw new TicktoonError('Cannot register an asset group after dispose');
    if (!group.id || this.entries.has(group.id)) {
      throw new TicktoonError(`Asset group id must be non-empty and unique: ${group.id}`);
    }
    if (typeof group.bytes === 'number' && (!Number.isFinite(group.bytes) || group.bytes < 0)) {
      throw new RangeError(`Invalid bytes for asset group ${group.id}`);
    }
    this.entries.set(group.id, {
      group,
      value: undefined,
      bytes: 0,
      status: 'idle',
      loading: null,
      lastUsed: 0,
      usedThisFrame: false,
      disposeWhenReady: false,
    });
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  use<T = unknown>(id: string): T {
    if (this.disposed) throw new TicktoonError('Cannot use an asset stream after dispose');
    const entry = this.entries.get(id);
    if (!entry) throw new TicktoonError(`Unknown asset group "${id}"`, { resourceId: id });

    if (entry.status === 'ready') {
      entry.lastUsed = ++this.clock;
      entry.usedThisFrame = true;
      return entry.value as T;
    }
    if (entry.status === 'loading' && entry.loading) {
      const ready = entry.loading.then(() => undefined);
      ready.catch(() => {});
      throw new AssetPending(`group:${id}`, ready);
    }

    entry.status = 'loading';
    const loading = Promise.resolve().then(() => entry.group.build()).then((value) => {
      if (this.disposed || entry.disposeWhenReady) {
        entry.group.dispose(value);
        return value;
      }
      entry.value = value;
      entry.status = 'ready';
      entry.lastUsed = ++this.clock;
      entry.usedThisFrame = true;
      const estimate = typeof entry.group.bytes === 'function' ? entry.group.bytes(value) : entry.group.bytes;
      const bytes = estimate ?? 0;
      entry.bytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
      this.bytes += entry.bytes;
      this.peakBytes = Math.max(this.peakBytes, this.bytes);
      this.builds += 1;
      return value;
    }).catch((error) => {
      entry.status = 'idle';
      entry.loading = null;
      throw error;
    });
    entry.loading = loading;
    // Player normally awaits this. Avoid unhandled rejections for direct tick callers.
    loading.catch(() => {});
    const ready = loading.then(() => undefined);
    ready.catch(() => {});
    throw new AssetPending(`group:${id}`, ready);
  }

  /** Called only after a complete frame succeeded. */
  endFrame(): void {
    if (this.disposed) return;
    if (this.bytes > this.highWater) {
      while (this.bytes > this.lowWater) {
        let oldest: Entry | null = null;
        for (const entry of this.entries.values()) {
          if (entry.status !== 'ready' || entry.usedThisFrame || entry.group.pinned) continue;
          if (!oldest || entry.lastUsed < oldest.lastUsed) oldest = entry;
        }
        if (!oldest) break;
        this.release(oldest);
        this.evictions += 1;
      }
    }
    for (const entry of this.entries.values()) entry.usedThisFrame = false;
  }

  stats(): AssetStreamStats {
    let ready = 0;
    let loading = 0;
    for (const entry of this.entries.values()) {
      if (entry.status === 'ready') ready += 1;
      if (entry.status === 'loading') loading += 1;
    }
    return {
      groups: this.entries.size,
      ready,
      loading,
      bytes: this.bytes,
      peakBytes: this.peakBytes,
      builds: this.builds,
      evictions: this.evictions,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) {
      if (entry.status === 'ready') this.release(entry);
      else if (entry.status === 'loading') entry.disposeWhenReady = true;
    }
  }

  private release(entry: Entry): void {
    if (entry.status === 'ready') {
      entry.group.dispose(entry.value);
      this.bytes = Math.max(0, this.bytes - entry.bytes);
    }
    entry.value = undefined;
    entry.status = 'idle';
    entry.loading = null;
    entry.usedThisFrame = false;
  }
}
