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

async function defaultFontLoader(resource: ClipResource): Promise<FontFace> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
    throw new Error('Font loading requires a browser host');
  }
  const font = new FontFace(resource.name, `url(${JSON.stringify(resource.src)})`);
  await font.load();
  document.fonts.add(font);
  return font;
}

export interface ResourceStoreOptions {
  imageLoader?: ImageLoader;
  fontLoader?: FontLoader;
}

/** Clip-owned resources. No scene-frame code is allowed to populate these stores. */
export class ResourceStore {
  private readonly images = new Map<string, CanvasImageSource>();
  private readonly fonts = new Map<string, FontFace>();
  private readonly imageLoader: ImageLoader;
  private readonly fontLoader: FontLoader;
  private disposed = false;

  constructor(options: ResourceStoreOptions = {}) {
    this.imageLoader = options.imageLoader ?? defaultImageLoader;
    this.fontLoader = options.fontLoader ?? defaultFontLoader;
  }

  async preload(resources: ClipResource[] | undefined, clipId: string): Promise<void> {
    if (this.disposed) throw new Error(`Resource store for clip ${clipId} is disposed`);
    const entries = resources ?? [];
    assertUniqueNames(entries, clipId);

    await Promise.all(entries.map(async (resource) => {
      if (resource.type === 'image') {
        try {
          const image = await this.imageLoader(resource);
          if (this.disposed) {
            closeImage(image);
            throw new Error('Resource store was disposed during image preload');
          }
          this.images.set(resource.name, image);
        } catch (error) {
          throw asTicktoonError(error, 'Image preload failed', { clipId, resourceId: resource.name });
        }
      } else {
        try {
          const font = await this.fontLoader(resource);
          if (this.disposed) {
            if (typeof document !== 'undefined') document.fonts.delete(font);
            throw new Error('Resource store was disposed during font preload');
          }
          this.fonts.set(resource.name, font);
        } catch (error) {
          throw asTicktoonError(error, 'Font preload failed', { clipId, resourceId: resource.name });
        }
      }
    }));
  }

  image(name: string): CanvasImageSource | null {
    return this.images.get(name) ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const image of this.images.values()) closeImage(image);
    if (typeof document !== 'undefined') {
      for (const font of this.fonts.values()) document.fonts.delete(font);
    }
    this.images.clear();
    this.fonts.clear();
  }
}

function closeImage(image: CanvasImageSource): void {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
}

function assertUniqueNames(resources: ClipResource[], clipId: string): void {
  const names = new Set<string>();
  for (const resource of resources) {
    const key = `${resource.type}:${resource.name}`;
    if (names.has(key)) {
      throw asTicktoonError(new Error(resource.name), `Duplicate ${resource.type} resource name`, {
        clipId,
        resourceId: resource.name,
      });
    }
    names.add(key);
  }
}
