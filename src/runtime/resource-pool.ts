import type { ClipResource } from '../protocol.js';
import { asTicktoonError } from './errors.js';

export type ImageLoader = (resource: ClipResource) => Promise<CanvasImageSource>;
export type FontLoader = (resource: ClipResource) => Promise<FontFace>;

async function defaultImageLoader(resource: ClipResource): Promise<HTMLImageElement> {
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
async function defaultFontLoader(resource: ClipResource): Promise<FontFace> {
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

interface Entry {
  value: CanvasImageSource | FontFace | null;
  bytes: number;
  /** Shared by every concurrent caller, so one source is fetched once. */
  promise: Promise<void> | null;
}

export interface ResourcePoolOptions {
  imageLoader?: ImageLoader;
  fontLoader?: FontLoader;
}

export interface ResourcePoolStats {
  images: number;
  fonts: number;
  /** Estimated decoded bytes. Fonts count their file size, which is a lower bound. */
  bytes: number;
}

/**
 * Composition-wide cache of loaded media, keyed by source rather than by name.
 * Nothing loads until a scene is prepared, and a later scene naming the same
 * source reuses the decoded result. Entries live until the pool is disposed:
 * the cache never evicts, because a scrubbed timeline can return to any scene.
 */
export class ResourcePool {
  private readonly images = new Map<string, Entry>();
  private readonly fonts = new Map<string, Entry>();
  private readonly imageLoader: ImageLoader;
  private readonly fontLoader: FontLoader;
  private disposed = false;

  constructor(options: ResourcePoolOptions = {}) {
    this.imageLoader = options.imageLoader ?? defaultImageLoader;
    this.fontLoader = options.fontLoader ?? defaultFontLoader;
  }

  /** Idempotent per source; concurrent callers share one load. Video is not loaded here. */
  acquire(resource: ClipResource, sceneId: string): Promise<void> {
    if (this.disposed) return Promise.reject(new Error(`Resource pool is disposed (scene ${sceneId})`));
    if (resource.type === 'video') return Promise.resolve();
    const table = resource.type === 'image' ? this.images : this.fonts;
    const existing = table.get(resource.src);
    if (existing) return existing.promise ?? Promise.resolve();

    const entry: Entry = { value: null, bytes: 0, promise: null };
    const load = async (): Promise<void> => {
      if (resource.type === 'image') {
        const image = await this.imageLoader(resource);
        if (this.disposed) {
          releaseValue('image', image);
          return;
        }
        entry.value = image;
        entry.bytes = estimateImageBytes(image);
        return;
      }
      const font = await this.fontLoader(resource);
      if (this.disposed) {
        releaseValue('font', font);
        return;
      }
      entry.value = font;
      entry.bytes = estimateFontBytes(font);
    };
    // Publish the entry before awaiting so a concurrent acquire joins this load.
    entry.promise = load().catch((error) => {
      table.delete(resource.src);
      throw asTicktoonError(error, `${resource.type === 'image' ? 'Image' : 'Font'} load failed`, {
        sceneId,
        resourceId: resource.name,
      });
    });
    table.set(resource.src, entry);
    return entry.promise;
  }

  image(src: string): CanvasImageSource | null {
    const value = this.images.get(src)?.value;
    return value == null ? null : value as CanvasImageSource;
  }

  font(src: string): FontFace | null {
    const value = this.fonts.get(src)?.value;
    return value == null ? null : value as FontFace;
  }

  /** True while this source is resident, loaded or in flight. */
  has(src: string): boolean {
    return this.images.has(src) || this.fonts.has(src);
  }

  /** Read-only accounting. Nothing in the engine makes decisions from it. */
  stats(): ResourcePoolStats {
    let bytes = 0;
    for (const entry of this.images.values()) bytes += entry.bytes;
    for (const entry of this.fonts.values()) bytes += entry.bytes;
    return { images: this.images.size, fonts: this.fonts.size, bytes };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.images.values()) releaseValue('image', entry.value);
    for (const entry of this.fonts.values()) releaseValue('font', entry.value);
    this.images.clear();
    this.fonts.clear();
  }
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

function releaseValue(type: 'image' | 'font', value: CanvasImageSource | FontFace | null): void {
  if (value === null) return;
  if (type === 'font') {
    if (typeof document !== 'undefined') document.fonts.delete(value as FontFace);
    return;
  }
  if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) value.close();
}
