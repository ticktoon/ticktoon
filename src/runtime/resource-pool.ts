import type { ClipResource } from '../protocol.js';
import { asTicktoonError } from './errors.js';

export type ImageLoader = (resource: ClipResource) => Promise<CanvasImageSource>;
export type FontLoader = (resource: ClipResource) => Promise<FontFace>;
export type DataLoader = (resource: ClipResource) => Promise<string>;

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

/**
 * Data resources are fetched as raw text with no parsing: the engine does not
 * know whether the file is JSON, CSV or prose. Scene code interprets the text,
 * so the engine stays format-agnostic and deterministic (no per-frame IO).
 */
async function defaultDataLoader(resource: ClipResource): Promise<string> {
  const response = await fetch(resource.src);
  if (!response.ok) throw new Error(`Data fetch failed: HTTP ${response.status}`);
  return response.text();
}

type Value = CanvasImageSource | FontFace | string;

interface Entry {
  value: Value | null;
  bytes: number;
  /** Shared by every concurrent caller, so one source is fetched once. */
  promise: Promise<void> | null;
}

export interface ResourcePoolOptions {
  imageLoader?: ImageLoader;
  fontLoader?: FontLoader;
  dataLoader?: DataLoader;
}

export interface ResourcePoolStats {
  images: number;
  fonts: number;
  data: number;
  /** Estimated decoded bytes. Fonts and data count their file size, a lower bound. */
  bytes: number;
}

/**
 * Composition-wide cache of loaded media, keyed by source rather than by name.
 * Nothing loads until a scene is prepared, and a later scene naming the same
 * source reuses the decoded result. Entries live until the pool is disposed:
 * the cache never evicts, because a scrubbed timeline can return to any scene.
 */
export class ResourcePool {
  private readonly imagesBySrc = new Map<string, Entry>();
  private readonly fontsBySrc = new Map<string, Entry>();
  private readonly dataBySrc = new Map<string, Entry>();
  private readonly imageLoader: ImageLoader;
  private readonly fontLoader: FontLoader;
  private readonly dataLoader: DataLoader;
  private disposed = false;

  constructor(options: ResourcePoolOptions = {}) {
    this.imageLoader = options.imageLoader ?? defaultImageLoader;
    this.fontLoader = options.fontLoader ?? defaultFontLoader;
    this.dataLoader = options.dataLoader ?? defaultDataLoader;
  }

  /** Idempotent per source; concurrent callers share one load. Video is not loaded here. */
  acquire(resource: ClipResource, sceneId: string): Promise<void> {
    if (this.disposed) return Promise.reject(new Error(`Resource pool is disposed (scene ${sceneId})`));
    if (resource.type === 'video') return Promise.resolve();
    const table = this.tableFor(resource.type);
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
      if (resource.type === 'data') {
        const text = await this.dataLoader(resource);
        if (this.disposed) return;
        entry.value = text;
        entry.bytes = estimateDataBytes(text);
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
      throw asTicktoonError(error, `${this.labelFor(resource.type)} load failed`, {
        sceneId,
        resourceId: resource.name,
      });
    });
    table.set(resource.src, entry);
    return entry.promise;
  }

  image(src: string): CanvasImageSource | null {
    const value = this.imagesBySrc.get(src)?.value;
    return value == null ? null : value as CanvasImageSource;
  }

  font(src: string): FontFace | null {
    const value = this.fontsBySrc.get(src)?.value;
    return value == null ? null : value as FontFace;
  }

  /** Raw text of a data resource; no parsing is performed by the engine. */
  data(src: string): string | null {
    const value = this.dataBySrc.get(src)?.value;
    return typeof value === 'string' ? value : null;
  }

  /** True while this source is resident, loaded or in flight. */
  has(src: string): boolean {
    return this.imagesBySrc.has(src) || this.fontsBySrc.has(src) || this.dataBySrc.has(src);
  }

  /** Read-only accounting. Nothing in the engine makes decisions from it. */
  stats(): ResourcePoolStats {
    let bytes = 0;
    for (const entry of this.imagesBySrc.values()) bytes += entry.bytes;
    for (const entry of this.fontsBySrc.values()) bytes += entry.bytes;
    for (const entry of this.dataBySrc.values()) bytes += entry.bytes;
    return { images: this.imagesBySrc.size, fonts: this.fontsBySrc.size, data: this.dataBySrc.size, bytes };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.imagesBySrc.values()) releaseValue('image', entry.value as CanvasImageSource | null);
    for (const entry of this.fontsBySrc.values()) releaseValue('font', entry.value as FontFace | null);
    this.imagesBySrc.clear();
    this.fontsBySrc.clear();
    this.dataBySrc.clear();
  }

  private tableFor(type: ClipResource['type']): Map<string, Entry> {
    if (type === 'image') return this.imagesBySrc;
    if (type === 'data') return this.dataBySrc;
    return this.fontsBySrc;
  }

  private labelFor(type: ClipResource['type']): string {
    if (type === 'image') return 'Image';
    if (type === 'data') return 'Data';
    return 'Font';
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

function estimateDataBytes(text: string): number {
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).byteLength : text.length;
}

function releaseValue(type: 'image' | 'font', value: CanvasImageSource | FontFace | null): void {
  if (value === null) return;
  if (type === 'font') {
    if (typeof document !== 'undefined') document.fonts.delete(value as FontFace);
    return;
  }
  if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) value.close();
}
