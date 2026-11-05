import type { Cue, SubtitleClipData, SubtitleStyle } from '../protocol.js';
import { defaultCanvasFactory, resetCanvas, type CanvasFactory } from '../runtime/canvas.js';
import { clampTime } from '../runtime/deterministic.js';
import { TicktoonError } from '../runtime/errors.js';
import { ResourceStore, type ResourceStoreOptions } from '../runtime/resources.js';
import type { IFrameClip } from './frame-clip.js';

export interface SubtitleClipOptions extends ResourceStoreOptions {
  trackId?: string;
  renderScale?: number;
  canvasFactory?: CanvasFactory;
}

/** Deterministic subtitle rasterization. Every visual choice is normalized input, not an engine theme. */
export class SubtitleClip implements IFrameClip {
  readonly id: string;
  readonly ready: Promise<void>;
  readonly canvas: HTMLCanvasElement;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly data: SubtitleClipData;
  private readonly trackId: string | undefined;
  private readonly resources: ResourceStore;
  private isReady = false;
  private disposed = false;

  constructor(data: SubtitleClipData, options: SubtitleClipOptions = {}) {
    this.data = data;
    this.id = data.id;
    this.trackId = options.trackId;
    const scale = options.renderScale ?? 1.5;
    const factory = options.canvasFactory ?? defaultCanvasFactory;
    this.canvas = factory(Math.round(data.width * scale), Math.round(data.height * scale));
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new TicktoonError('Unable to create the subtitle 2D context', this.context());
    this.ctx = ctx;
    this.resources = new ResourceStore(options);
    this.ready = this.resources.preload(data.resources, data.id).then(() => {
      if (this.disposed) throw new TicktoonError('Subtitle was disposed during preload', this.context());
      this.isReady = true;
    }).catch((error) => {
      this.dispose();
      throw error;
    });
  }

  tick(time: number): HTMLCanvasElement {
    if (this.disposed) throw new TicktoonError('Cannot tick a disposed subtitle', this.context(time));
    if (!this.isReady) throw new TicktoonError('Await subtitle.ready before requesting frames', this.context(time));
    const t = clampTime(time, this.data.duration);
    resetCanvas(this.ctx);
    const cue = this.data.cues.find((item) => t >= item.start && t < item.end);
    if (!cue || !cue.text) return this.canvas;

    this.ctx.setTransform(this.canvas.width / this.data.width, 0, 0, this.canvas.height / this.data.height, 0, 0);
    drawCue(this.ctx, cue, this.data.style, this.data.height);
    return this.canvas;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isReady = false;
    this.resources.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private context(time?: number) {
    return {
      ...(this.trackId !== undefined ? { trackId: this.trackId } : {}),
      clipId: this.id,
      ...(time !== undefined ? { time } : {}),
    };
  }
}

function drawCue(ctx: CanvasRenderingContext2D, cue: Cue, style: SubtitleStyle, height: number): void {
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
  ctx.textAlign = style.align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const lines = wrapText(ctx, cue.text, style.maxWidth);
  const textWidth = Math.min(style.maxWidth, Math.max(0, ...lines.map((line) => ctx.measureText(line).width)));
  const boxWidth = textWidth + style.paddingX * 2;
  const boxHeight = lines.length * style.lineHeight + style.paddingY * 2;
  const textLeft = style.align === 'center'
    ? style.x - textWidth / 2
    : style.align === 'right'
      ? style.x - textWidth
      : style.x;
  const boxX = textLeft - style.paddingX;
  const boxY = height - style.bottom - boxHeight;

  if (style.background !== 'transparent') {
    ctx.fillStyle = style.background;
    roundedRect(ctx, boxX, boxY, boxWidth, boxHeight, style.borderRadius);
    ctx.fill();
  }
  for (let index = 0; index < lines.length; index += 1) {
    const y = boxY + style.paddingY + style.lineHeight * (index + 0.5);
    if (style.outlineWidth > 0) {
      ctx.strokeStyle = style.outlineColor;
      ctx.lineWidth = style.outlineWidth;
      ctx.strokeText(lines[index]!, style.x, y);
    }
    ctx.fillStyle = style.color;
    ctx.fillText(lines[index]!, style.x, y);
  }
}

/** Preserve explicit newlines; use word wrapping where possible and grapheme wrapping for CJK. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    const tokens = paragraph.match(/\S+\s*|\s+/gu) ?? [paragraph];
    let line = '';
    for (const token of tokens) {
      if (ctx.measureText(token).width > maxWidth) {
        if (line) {
          lines.push(line.trimEnd());
          line = '';
        }
        for (const char of token) {
          if (line && ctx.measureText(line + char).width > maxWidth) {
            lines.push(line.trimEnd());
            line = '';
          }
          line += char;
        }
      } else if (line && ctx.measureText(line + token).width > maxWidth) {
        lines.push(line.trimEnd());
        line = token.trimStart();
      } else {
        line += token;
      }
    }
    if (line || lines.length === 0) lines.push(line.trimEnd());
  }
  return lines;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(Math.max(0, radius), width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
