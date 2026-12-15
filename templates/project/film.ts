/**
 * One film is one function: tick(frame) paints frame "frame".
 *
 * Everything that moves comes from frame alone — no clocks, no random, no
 * state carried between frames. Types are erased before the film runs, so they
 * cost nothing at render time and catch mistakes while you edit.
 */
import type { FilmApi } from 'ticktoon/film';

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const easeOutCubic = (value: number): number => 1 - Math.pow(1 - clamp01(value), 3);
const reveal = (t: number, start: number, duration = 0.6): number => easeOutCubic((t - start) / duration);
const pad = (value: number, width: number): string => String(value).padStart(width, '0');

const PALETTE = {
  preview: '#050A0F',
  accentA: '#42E9F5',
  accentB: '#42A7F5',
  accentLight: '#9BE2F9',
  primary: '#7FD8FF',
  headline: '#FFFFFF',
  featureTitle: '#E9F1F7',
  body: '#CBD9E4',
  dim: '#93A5B4',
  faint: '#627789',
} as const;

const tint = (hex: string, alpha: number): string => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
};

const FEATURES = [
  { title: 'tick(frame)', body: 'One timeline. No scenes or hidden state.' },
  { title: 'Canvas + Three.js', body: 'Images, video and WebGL on one canvas.' },
  { title: 'Assets + audio', body: 'Fonts, models, timeline audio and cues.' },
  { title: 'Studio + export', body: 'Annotate, capture frames, export MP4.' },
] as const;

const CUBE_POINTS = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
] as const;
const CUBE_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
] as const;

function drawBackdrop(api: FilmApi): void {
  const { W, H, t } = api;
  ctx.fillStyle = PALETTE.preview;
  ctx.fillRect(0, 0, W, H);

  const cyan = ctx.createRadialGradient(W * 0.86, H * 0.14, 0, W * 0.86, H * 0.14, W * 0.58);
  cyan.addColorStop(0, tint(PALETTE.accentA, 0.16));
  cyan.addColorStop(0.46, tint(PALETTE.accentB, 0.06));
  cyan.addColorStop(0.74, tint(PALETTE.accentB, 0));
  ctx.fillStyle = cyan;
  ctx.fillRect(0, 0, W, H);

  const blue = ctx.createRadialGradient(W * 0.02, H * 0.96, 0, W * 0.02, H * 0.96, W * 0.44);
  blue.addColorStop(0, tint(PALETTE.accentB, 0.1));
  blue.addColorStop(0.68, tint(PALETTE.accentB, 0));
  ctx.fillStyle = blue;
  ctx.fillRect(0, 0, W, H);

  const step = 80;
  const drift = (t * 6) % step;
  ctx.fillStyle = PALETTE.body;
  for (let x = 40; x < W; x += step) {
    for (let y = -step + drift; y < H + step; y += step) {
      const pulse = 0.5 + 0.5 * Math.sin((x + y) * 0.01 + t * 1.2);
      ctx.globalAlpha = 0.008 + pulse * 0.014;
      ctx.fillRect(x, y, 1.6, 1.6);
    }
  }
  ctx.globalAlpha = 1;

  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, W * 0.68);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

function drawHero(api: FilmApi): void {
  const { t } = api;
  const eyebrow = reveal(t, 0.1, 0.7);
  ctx.globalAlpha = eyebrow;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.beginPath();
  ctx.arc(124, 172, 3, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.accentA;
  ctx.fill();
  ctx.font = '18px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText('TICKTOON 3.0  /  DETERMINISTIC VIDEO ENGINE', 138, 178);

  const title = reveal(t, 0.25, 0.9);
  ctx.globalAlpha = title;
  ctx.save();
  ctx.translate(0, (1 - title) * 26);
  ctx.font = '700 122px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = PALETTE.headline;
  ctx.fillText('Video, written', 120, 342);

  const accent = ctx.createLinearGradient(120, 390, 760, 500);
  accent.addColorStop(0, PALETTE.accentA);
  accent.addColorStop(1, PALETTE.accentB);
  ctx.fillStyle = accent;
  ctx.fillText('as code.', 120, 478);
  ctx.restore();

  const subtitle = reveal(t, 0.65, 0.8);
  ctx.globalAlpha = subtitle;
  ctx.font = '26px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = PALETTE.body;
  ctx.fillText('TypeScript films on one absolute timeline. Every frame reproducible.', 120, 552);
}

function drawFeatures(api: FilmApi): void {
  const { t } = api;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (let index = 0; index < FEATURES.length; index += 1) {
    const feature = FEATURES[index]!;
    const start = 1.4 + index * 0.38;
    const enter = reveal(t, start, 0.55);
    if (enter <= 0) continue;
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = 120 + column * 550;
    const y = 646 + row * 138;
    const drift = (1 - enter) * -20;

    const accentLine = ctx.createLinearGradient(x - 22, y - 20, x - 22, y + 28);
    accentLine.addColorStop(0, PALETTE.accentA);
    accentLine.addColorStop(1, PALETTE.accentB);
    ctx.globalAlpha = enter;
    ctx.fillStyle = accentLine;
    ctx.fillRect(x - 22, y - 20, 2, 48);

    ctx.font = '16px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = PALETTE.accentA;
    ctx.fillText('0' + (index + 1), x + drift, y - 2);

    ctx.font = '600 30px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = PALETTE.featureTitle;
    ctx.fillText(feature.title, x + 48 + drift, y - 2);

    ctx.font = '21px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = PALETTE.dim;
    ctx.fillText(feature.body, x + 48 + drift, y + 32);
  }
  ctx.globalAlpha = 1;

  const line = ctx.createLinearGradient(0, 170, 0, 930);
  line.addColorStop(0, tint(PALETTE.body, 0));
  line.addColorStop(0.5, tint(PALETTE.body, 0.14));
  line.addColorStop(1, tint(PALETTE.body, 0));
  ctx.fillStyle = line;
  ctx.fillRect(1185, 170, 1, 760);
}

function drawEngine(api: FilmApi): void {
  const { W, H, t } = api;
  const enter = reveal(t, 0.7, 1.1);
  if (enter <= 0) return;

  const cx = 1510;
  const cy = 522;
  const spin = t * 0.85;
  const tilt = 0.52 + Math.sin(t * 0.4) * 0.18;

  ctx.globalAlpha = enter;

  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, 330);
  halo.addColorStop(0, tint(PALETTE.accentB, 0.1));
  halo.addColorStop(0.55, tint(PALETTE.accentB, 0.03));
  halo.addColorStop(1, tint(PALETTE.accentB, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(cx - 340, cy - 340, 680, 680);

  ctx.save();
  ctx.translate(cx, cy);
  for (let ring = 0; ring < 3; ring += 1) {
    ctx.save();
    ctx.rotate(tilt * 0.3 + ring * Math.PI / 3 + t * 0.12);
    const rx = 246 + ring * 14;
    const ry = 92 + ring * 10;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0.28, 0, Math.PI * 2);
    ctx.strokeStyle = tint(PALETTE.accentA, 0.13 - ring * 0.025);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const angle = t * (0.7 + ring * 0.15) + ring * 2.1;
    ctx.beginPath();
    ctx.arc(Math.cos(angle) * rx, Math.sin(angle) * ry, ring === 0 ? 3.6 : 2.4, 0, Math.PI * 2);
    ctx.fillStyle = ring === 0 ? PALETTE.accentLight : PALETTE.accentB;
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const cosY = Math.cos(spin);
  const sinY = Math.sin(spin);
  const cosX = Math.cos(tilt);
  const sinX = Math.sin(tilt);
  const projected = CUBE_POINTS.map(([x, y, z]) => {
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y1 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;
    const perspective = 2.8 / (3 + z2);
    return {
      x: cx + x1 * 172 * perspective,
      y: cy + y1 * 172 * perspective,
      z: z2,
    };
  });

  const edgeGradient = ctx.createLinearGradient(cx - 220, cy - 220, cx + 220, cy + 220);
  edgeGradient.addColorStop(0, tint(PALETTE.accentA, 0.7));
  edgeGradient.addColorStop(1, tint(PALETTE.accentB, 0.7));

  for (const [from, to] of CUBE_EDGES) {
    const a = projected[from]!;
    const b = projected[to]!;
    const depth = (a.z + b.z) / 2;
    const near = 1 - (depth + 1) / 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = edgeGradient;
    ctx.globalAlpha = enter * (0.55 + near * 0.35);
    ctx.lineWidth = 1.2 + near * 1.1;
    ctx.stroke();
  }
  ctx.globalAlpha = enter;

  for (const point of projected) {
    const near = 1 - (point.z + 1) / 2;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 2.4 + near * 1.8, 0, Math.PI * 2);
    ctx.fillStyle = tint(PALETTE.accentLight, 0.35 + near * 0.55);
    ctx.fill();
  }

  for (let index = 0; index < 14; index += 1) {
    const angle = index * 2.399 + t * (0.14 + (index % 5) * 0.025);
    const radius = 214 + (index % 7) * 19;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius * 0.56;
    const alpha = 0.08 + 0.12 * (0.5 + 0.5 * Math.sin(t * 1.8 + index));
    ctx.beginPath();
    ctx.arc(x, y, 1.4, 0, Math.PI * 2);
    ctx.fillStyle = tint(PALETTE.accentLight, alpha);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillStyle = tint(PALETTE.dim, 0.8);
  ctx.fillText('ONE CANVAS  ·  2D + 3D', cx, 878);
  ctx.globalAlpha = 1;
}

interface TimedChar {
  text: string;
  start: number;
  end: number;
}

/** Uses authored char timings when present; otherwise distributes them by weight. */
function cueCharacters(cue: FilmApi['cues'][number]): TimedChar[] {
  const chars = Array.from(cue.text);
  if (cue.chars.length === chars.length) {
    return chars.map((text, index) => ({
      text,
      start: cue.chars[index]!.start,
      end: cue.chars[index]!.end,
    }));
  }

  const weights = chars.map((char) => {
    if (char.trim() === '') return 0.35;
    if (/[.,!?;:—–-]/.test(char)) return 0.55;
    return 1;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = cue.start;
  return chars.map((text, index) => {
    const start = cursor;
    cursor += (weights[index]! / total) * (cue.end - cue.start);
    return { text, start, end: cursor };
  });
}

function drawCaptions(api: FilmApi): void {
  const cue = api.cues.find((item) => api.t >= item.start && api.t < item.end);
  if (!cue || !cue.text) return;

  const fade = Math.min(1, (api.t - cue.start) / 0.2, (cue.end - api.t) / 0.2);
  if (fade <= 0) return;

  const chars = cueCharacters(cue);
  let size = 32;
  let widths: number[] = [];
  let totalWidth = 0;
  for (;;) {
    ctx.font = '500 ' + size + 'px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    widths = chars.map((char) => ctx.measureText(char.text).width);
    totalWidth = widths.reduce((sum, width) => sum + width, 0);
    if (totalWidth <= api.W - 360 || size <= 22) break;
    size -= 2;
  }
  const y = api.H - 112;
  let x = (api.W - totalWidth) / 2;

  ctx.globalAlpha = fade;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowOffsetY = 2;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]!;
    const spoken = api.t >= char.end;
    const active = api.t >= char.start && api.t < char.end;
    if (active) {
      ctx.fillStyle = PALETTE.accentLight;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 8;
    } else if (spoken) {
      ctx.fillStyle = PALETTE.featureTitle;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
      ctx.shadowBlur = 6;
    } else {
      ctx.fillStyle = tint(PALETTE.dim, 0.35);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 4;
    }
    ctx.fillText(char.text, x, y);
    x += widths[index]!;
  }
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = 'transparent';
  ctx.textBaseline = 'alphabetic';
  ctx.globalAlpha = 1;
}

/** The Ticktoon mark, drawn from its SVG geometry so the film needs no asset. */
function drawLogo(x: number, y: number, width: number): void {
  const height = width * 540 / 760;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width / 760, height / 540);
  ctx.translate(-100, -90);

  const pills = [
    { x: 351.5, y: 221.2, angle: 45.2, length: 195, thickness: 56, color: '#00A8FF' },
    { x: 619.3, y: 213.7, angle: -44.1, length: 200, thickness: 56, color: '#1DCDB8' },
    { x: 700.9, y: 294.8, angle: -21.3, length: 205, thickness: 56, color: '#F7A82F' },
    { x: 753.2, y: 487.2, angle: 23.9, length: 155, thickness: 52, color: '#FD3272' },
  ];
  for (const pill of pills) {
    ctx.save();
    ctx.translate(pill.x, pill.y);
    ctx.rotate(pill.angle * Math.PI / 180);
    ctx.fillStyle = pill.color;
    capsule(pill.length, pill.thickness);
    ctx.restore();
  }

  const spokes = [
    [500, 131, 500, 313, 26],
    [227, 383, 430, 383, 26],
    [570, 383, 812, 383, 26],
    [448, 430, 285, 576, 30],
    [547, 435, 673, 576, 30],
  ] as const;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineCap = 'round';
  for (const [x1, y1, x2, y2, lineWidth] of spokes) {
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(500, 383, 60, 0, Math.PI * 2);
  ctx.lineWidth = 20;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(500, 383, 38, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();
}

function capsule(length: number, thickness: number): void {
  const half = (length - thickness) / 2;
  const radius = thickness / 2;
  ctx.beginPath();
  ctx.moveTo(-half, -radius);
  ctx.lineTo(half, -radius);
  ctx.arc(half, 0, radius, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(-half, radius);
  ctx.arc(-half, 0, radius, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fill();
}

function drawHud(api: FilmApi): void {
  const { H, t, d, fps, frame } = api;
  const enter = reveal(t, 0.2, 0.8);
  ctx.globalAlpha = enter;
  ctx.textBaseline = 'alphabetic';

  drawLogo(120, 31, 58);
  ctx.textAlign = 'left';
  ctx.font = '600 18px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = PALETTE.featureTitle;
  ctx.fillText('TICKTOON', 192, 57);

  ctx.textAlign = 'right';
  ctx.font = '16px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillStyle = PALETTE.faint;
  ctx.fillText('1920 × 1080   ·   30 FPS   ·   DETERMINISTIC', 1800, 57);

  ctx.fillStyle = tint(PALETTE.body, 0.14);
  ctx.fillRect(120, 92, 1680, 1);

  const progress = d > 0 ? clamp01(t / d) : 0;
  const barY = H - 40;
  ctx.fillStyle = tint(PALETTE.body, 0.12);
  ctx.fillRect(120, barY, 1680, 3);
  const bar = ctx.createLinearGradient(120, 0, 1800, 0);
  bar.addColorStop(0, PALETTE.accentA);
  bar.addColorStop(1, PALETTE.accentB);
  ctx.fillStyle = bar;
  ctx.fillRect(120, barY, 1680 * progress, 3);
  ctx.beginPath();
  ctx.arc(120 + 1680 * progress, barY + 1.5, 3, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.accentLight;
  ctx.fill();

  ctx.globalAlpha = enter;
  ctx.textAlign = 'left';
  ctx.font = '600 19px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = PALETTE.featureTitle;
  const studioLabel = 'Ticktoon Studio';
  const studioWidth = ctx.measureText(studioLabel).width;
  ctx.fillText(studioLabel, 120, H - 62);
  ctx.font = '16px system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText('preview · annotate · export', 120 + studioWidth + 14, H - 62);

  ctx.textAlign = 'right';
  ctx.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillStyle = PALETTE.faint;
  const total = Math.round(d * fps);
  const time = pad(Math.floor(t / 60), 2) + ':' + pad(Math.floor(t % 60), 2) + '.' + Math.floor((t % 1) * 10);
  const totalTime = pad(Math.floor(d / 60), 2) + ':' + pad(Math.floor(d % 60), 2) + '.' + Math.floor((d % 1) * 10);
  ctx.fillText(time + ' / ' + totalTime + '   ·   FRAME ' + pad(frame, 3) + ' / ' + pad(total, 3), 1800, H - 62);
  ctx.globalAlpha = 1;
}

export function tick(frame: number): void {
  // Time has exactly one source: the frame number.
  drawBackdrop(api);
  drawHero(api);
  drawFeatures(api);
  drawEngine(api);
  drawCaptions(api);
  drawHud(api);
}
