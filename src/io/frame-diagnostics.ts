import { CanvasCompositor, type CanvasCompositorOptions } from '../compositor/canvas-compositor.js';

/** Hash raw pixels, never PNG/JPEG bytes. Browser/GPU differences still require environment labels. */
export function hashFrame(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Frame hash requires a readable 2D canvas');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 0x811c9dc5;
  for (let index = 0; index < pixels.length; index += 1) {
    hash ^= pixels[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface CapturedFrame {
  time: number;
  hash: string;
  width: number;
  height: number;
  drawMs: number;
  blob: Blob;
}

/** Reuses one compositor for repeated arbitrary-time captures; caller controls all policy. */
export class FrameCaptureSession {
  readonly ready: Promise<void>;
  private readonly compositor: CanvasCompositor;

  constructor(input: unknown, options: CanvasCompositorOptions = {}) {
    this.compositor = new CanvasCompositor(input, options);
    this.ready = this.compositor.ready;
  }

  async capture(time: number, type: 'image/png' | 'image/jpeg' = 'image/png', quality?: number): Promise<CapturedFrame> {
    await this.ready;
    const started = performance.now();
    const canvas = this.compositor.tick(time);
    const drawMs = performance.now() - started;
    const hash = hashFrame(canvas);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Canvas capture returned no blob')), type, quality);
    });
    return { time, hash, width: canvas.width, height: canvas.height, drawMs, blob };
  }

  dispose(): void { this.compositor.dispose(); }
}

export async function createContactSheet(
  frames: readonly CapturedFrame[],
  options: { columns?: number; cellWidth?: number; quality?: number } = {},
): Promise<Blob> {
  if (!frames.length) throw new Error('Contact sheet requires at least one frame');
  const columns = Math.max(1, options.columns ?? Math.ceil(Math.sqrt(frames.length)));
  const cellWidth = Math.max(32, options.cellWidth ?? 480);
  const aspect = frames[0]!.height / frames[0]!.width;
  const cellHeight = Math.round(cellWidth * aspect) + 28;
  const canvas = document.createElement('canvas');
  canvas.width = columns * cellWidth;
  canvas.height = Math.ceil(frames.length / columns) * cellHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Unable to create contact-sheet context');
  ctx.fillStyle = '#11141A';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '16px sans-serif';
  ctx.textBaseline = 'middle';
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    const bitmap = await createImageBitmap(frame.blob);
    const x = (index % columns) * cellWidth;
    const y = Math.floor(index / columns) * cellHeight;
    try { ctx.drawImage(bitmap, x, y, cellWidth, cellHeight - 28); }
    finally { bitmap.close(); }
    ctx.fillStyle = '#E4E9F2';
    ctx.fillText(`${frame.time.toFixed(3)}s · ${frame.hash}`, x + 8, y + cellHeight - 14);
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Contact-sheet encoding failed')), 'image/jpeg', options.quality ?? 0.86);
  });
}
