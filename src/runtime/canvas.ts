export type CanvasFactory = (width: number, height: number) => HTMLCanvasElement;

export const defaultCanvasFactory: CanvasFactory = (width, height) => {
  if (typeof document === 'undefined') {
    throw new Error('No browser document is available; inject a CanvasFactory for this host');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

type ResettableContext = CanvasRenderingContext2D & { reset?: () => void };

/** Clear pixels and drawing state, including an unbalanced scene save() stack where supported. */
export function resetCanvas(ctx: CanvasRenderingContext2D): void {
  const resettable = ctx as ResettableContext;
  if (typeof resettable.reset === 'function') {
    resettable.reset();
    return;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}
