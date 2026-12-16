import type { FilmResource } from '../protocol.js';
import { asTicktoonError, TicktoonError } from './errors.js';

export type ImageLoader = (resource: FilmResource) => Promise<CanvasImageSource>;
export type FontLoader = (resource: FilmResource) => Promise<FontFace>;
export type DataLoader = (resource: FilmResource) => Promise<Uint8Array>;

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024;

async function defaultImageLoader(resource: FilmResource): Promise<HTMLImageElement> {
  if (typeof Image === 'undefined') throw new Error('Image loading requires a browser host');
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`Unable to load image: ${resource.src}`));
    image.src = resource.src;
  });
  return image;
}

/** File size of a font loaded by the default loader; 0 for custom loaders. */
const fontSizes = new WeakMap<FontFace, number>();

export function fontBytes(font: FontFace): number {
  return fontSizes.get(font) ?? 0;
}

/**
 * Fonts are fetched once as bytes instead of handing the URL to FontFace: the
 * byte length is the only cheap size signal we have, and it avoids a second
 * download of the same file.
 */
async function defaultFontLoader(resource: FilmResource): Promise<FontFace> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
    throw new Error('Font loading requires a browser host');
  }
  const response = await fetch(resource.src);
  if (!response.ok) throw new Error(`Font fetch failed: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const font = new FontFace(resource.name, bytes);
  await font.load();
  document.fonts.add(font);
  fontSizes.set(font, bytes.byteLength);
  return font;
}

/**
 * Data resources are fetched as raw bytes with no parsing: the engine does not
 * know whether the file is JSON, CSV, a GLB or an HDR. Film code interprets the
 * bytes, so the engine stays format-agnostic and deterministic (no per-frame IO).
 */
async function defaultDataLoader(resource: FilmResource): Promise<Uint8Array> {
  const response = await fetch(resource.src);
  if (!response.ok) throw new Error(`Data fetch failed: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

type Value = CanvasImageSource | FontFace | Uint8Array;
type ResourceKind = 'image' | 'font' | 'data';

function isResourceKind(type: FilmResource['type']): type is ResourceKind {
  return type === 'image' || type === 'font' || type === 'data';
}

interface Entry {
  kind: ResourceKind;
  src: string;
  value: Value | null;
  bytes: number;
  /** Shared by every concurrent caller, so one source is fetched once. */
  promise: Promise<void> | null;
  lastUsed: number;
}

export interface ResourcePoolOptions {
  imageLoader?: ImageLoader;
  fontLoader?: FontLoader;
  dataLoader?: DataLoader;
  /**
   * Soft byte budget for images and data. Fonts stay resident for the film's
   * lifetime. A single oversized entry is allowed to exceed the budget.
   * Defaults to 2 GiB; Infinity disables eviction.
   */
  maxBytes?: number;
}

export interface ResourcePoolStats {
  images: number;
  fonts: number;
  data: number;
  /** Currently loaded estimated bytes. Fonts and data count file size; images count width × height × 4. */
  bytes: number;
  hits: number;
  misses: number;
  evictions: number;
  /** Highest observed resident byte count. */
  peakBytes: number;
}

/**
 * Film-wide cache of loaded media, keyed by resource kind and source rather
 * than by name. Nothing loads until film code requests it (or the host preloads
 * it). Entries are evicted least-recently-used after a successful frame; cache
 * warmth changes waiting time, never the rendered result.
 */
export class ResourcePool {
  private readonly entries = new Map<string, Entry>();
  private readonly imageLoader: ImageLoader;
  private readonly fontLoader: FontLoader;
  private readonly dataLoader: DataLoader;
  private readonly maxBytes: number;
  private totalBytes = 0;
  private clock = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private peakBytes = 0;
  private disposed = false;

  constructor(options: ResourcePoolOptions = {}) {
    this.imageLoader = options.imageLoader ?? defaultImageLoader;
    this.fontLoader = options.fontLoader ?? defaultFontLoader;
    this.dataLoader = options.dataLoader ?? defaultDataLoader;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if (Number.isNaN(this.maxBytes) || this.maxBytes < 0) {
      throw new RangeError('maxBytes must be a non-negative number or Infinity');
    }
  }

  /** Idempotent per source; concurrent callers share one load. Video is not loaded here. */
  acquire(resource: FilmResource): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('Resource pool is disposed'));
    if (resource.type === 'video') return Promise.resolve();
    const kind = resource.type;
    if (!isResourceKind(kind)) {
      return Promise.reject(new TicktoonError(
        `Resource "${resource.name}" has unsupported type "${kind}"; the pool loads image, font and data only`,
        { resourceId: resource.name },
      ));
    }
    const key = entryKey(kind, resource.src);
    const existing = this.entries.get(key);
    if (existing) return existing.promise ?? Promise.resolve();

    const entry: Entry = {
      kind,
      src: resource.src,
      value: null,
      bytes: 0,
      promise: null,
      lastUsed: 0,
    };
    const load = this.load(entry, resource);
    // Publish the entry before awaiting so a concurrent acquire joins this load.
    entry.promise = load.catch((error) => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw asTicktoonError(error, `${this.labelFor(resource.type)} load failed`, {
        resourceId: resource.name,
      });
    });
    this.entries.set(key, entry);
    return entry.promise;
  }

  image(src: string): CanvasImageSource | null {
    const value = this.read('image', src);
    return value as CanvasImageSource | null;
  }

  font(src: string): FontFace | null {
    const value = this.read('font', src);
    return value as FontFace | null;
  }

  /**
   * Raw bytes of a data resource; no parsing is performed by the engine. The
   * returned view is the cached buffer itself and must not be mutated.
   */
  data(src: string): Uint8Array | null {
    const value = this.read('data', src);
    return value instanceof Uint8Array ? value : null;
  }

  /** True while this source is resident, loaded or in flight. */
  has(src: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.src === src) return true;
    }
    return false;
  }

  /** Read-only accounting. Nothing in the engine makes decisions from it. */
  stats(): ResourcePoolStats {
    let images = 0;
    let fonts = 0;
    let data = 0;
    for (const entry of this.entries.values()) {
      if (entry.kind === 'image') images += 1;
      else if (entry.kind === 'font') fonts += 1;
      else data += 1;
    }
    return {
      images,
      fonts,
      data,
      bytes: this.totalBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      peakBytes: this.peakBytes,
    };
  }

  /**
   * Evict old images/data after a complete frame. Calling this only after a
   * successful tick keeps every resource used by the current attempt resident
   * until that frame has been drawn.
   */
  trim(): void {
    if (!Number.isFinite(this.maxBytes)) return;
    while (this.totalBytes > this.maxBytes) {
      let oldest: Entry | null = null;
      for (const entry of this.entries.values()) {
        if (entry.kind === 'font' || entry.value === null) continue;
        if (!oldest || entry.lastUsed < oldest.lastUsed) oldest = entry;
      }
      if (!oldest) break;
      this.evict(oldest);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) releaseValue(entry.kind, entry.value);
    this.entries.clear();
    this.totalBytes = 0;
  }

  private async load(entry: Entry, resource: FilmResource): Promise<void> {
    if (resource.type === 'image') {
      const image = await this.imageLoader(resource);
      if (this.disposed) {
        releaseValue('image', image);
        return;
      }
      entry.value = image;
      entry.bytes = estimateImageBytes(image);
    } else if (resource.type === 'data') {
      const bytes = await this.dataLoader(resource);
      if (this.disposed) return;
      entry.value = bytes;
      entry.bytes = bytes.byteLength;
    } else {
      const font = await this.fontLoader(resource);
      if (this.disposed) {
        releaseValue('font', font);
        return;
      }
      entry.value = font;
      entry.bytes = estimateFontBytes(font);
    }
    entry.lastUsed = ++this.clock;
    this.totalBytes += entry.bytes;
    this.peakBytes = Math.max(this.peakBytes, this.totalBytes);
  }

  private read(kind: ResourceKind, src: string): Value | null {
    const entry = this.entries.get(entryKey(kind, src));
    if (!entry || entry.value === null) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    entry.lastUsed = ++this.clock;
    return entry.value;
  }

  private evict(entry: Entry): void {
    const key = entryKey(entry.kind, entry.src);
    if (this.entries.get(key) !== entry) return;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    // Do not close an evicted ImageBitmap here: a Three texture may still use it.
    // Eviction only drops the pool's strong reference; final dispose releases
    // cached values and the player immediately loses the shared GL context.
    this.evictions += 1;
  }

  private labelFor(type: FilmResource['type']): string {
    if (type === 'image') return 'Image';
    if (type === 'data') return 'Data';
    if (type === 'font') return 'Font';
    return 'Resource';
  }
}

function entryKey(kind: ResourceKind, src: string): string {
  return `${kind}:${src}`;
}

function estimateImageBytes(image: CanvasImageSource): number {
  const source = image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const width = source.naturalWidth ?? (typeof source.width === 'number' ? source.width : 0);
  const height = source.naturalHeight ?? (typeof source.height === 'number' ? source.height : 0);
  return Math.max(0, width * height * 4);
}

function estimateFontBytes(font: FontFace): number {
  return fontBytes(font);
}

function releaseValue(kind: ResourceKind, value: Value | null): void {
  if (value === null) return;
  if (kind === 'font') {
    if (typeof document !== 'undefined') document.fonts.delete(value as FontFace);
    return;
  }
  if (kind === 'image' && typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) {
    value.close();
  }
}
