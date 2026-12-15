/**
 * Turns an empty directory into a ticktoon project.
 *
 * The value here is not saving keystrokes: `AGENTS.md` is the contract an agent
 * reads before writing a single line of film code, and the project files are the
 * whole authoring surface. `init` is idempotent — running it twice must never
 * overwrite a film that someone already wrote.
 *
 * A project is TypeScript by default. Types are erased before the film runs, so
 * they cost nothing at render time, and they are the only part of the authoring
 * contract that cannot drift away from the engine: `ticktoon/film` is generated
 * from the same source the renderer uses.
 */
import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_FILE, type ProjectConfig } from './project.js';

const DEMO_NARRATION = ['01', '02', '03', '04'].map((index) => ({
  name: `assets/narration/line-${index}.mp3`,
  url: new URL(`../../assets/demo-narration/line-${index}.mp3`, import.meta.url),
}));
const DEMO_VOICE_SCRIPT = new URL('../../templates/scripts/voice.mjs', import.meta.url);
const DEMO_EDGE_TTS_SCRIPT = new URL('../../templates/scripts/edge-tts.mjs', import.meta.url);

export const FILM_TEMPLATE = `/**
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
`;

export const CONFIG_TEMPLATE = `{
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "duration": 10,
  "background": "#050814",
  "seed": 1,
  "entry": "film.ts",
  "timeline": "timeline.json",
  "resources": []
}
`;

export const TIMELINE_TEMPLATE = `{
  "audio": [
    {
      "src": "assets/narration/line-01.mp3",
      "at": 0.3,
      "duration": 1.875,
      "role": "narration",
      "volume": 1
    },
    {
      "src": "assets/narration/line-02.mp3",
      "at": 2.325,
      "duration": 2.65,
      "role": "narration",
      "volume": 1
    },
    {
      "src": "assets/narration/line-03.mp3",
      "at": 5.125,
      "duration": 2.875,
      "role": "narration",
      "volume": 1
    },
    {
      "src": "assets/narration/line-04.mp3",
      "at": 8.15,
      "duration": 1.787,
      "role": "narration",
      "volume": 1
    }
  ],
  "cues": [
    {
      "text": "Code in.",
      "start": 0.4,
      "end": 1.07,
      "chars": [
        {
          "text": "C",
          "start": 0.4,
          "end": 0.478
        },
        {
          "text": "o",
          "start": 0.478,
          "end": 0.556
        },
        {
          "text": "d",
          "start": 0.556,
          "end": 0.634
        },
        {
          "text": "e",
          "start": 0.634,
          "end": 0.712
        },
        {
          "text": " ",
          "start": 0.712,
          "end": 0.725
        },
        {
          "text": "i",
          "start": 0.725,
          "end": 0.837
        },
        {
          "text": "n",
          "start": 0.837,
          "end": 0.95
        },
        {
          "text": ".",
          "start": 0.95,
          "end": 1.07
        }
      ]
    },
    {
      "text": "Frames out.",
      "start": 1.313,
      "end": 2.145,
      "chars": [
        {
          "text": "F",
          "start": 1.313,
          "end": 1.39
        },
        {
          "text": "r",
          "start": 1.39,
          "end": 1.467
        },
        {
          "text": "a",
          "start": 1.467,
          "end": 1.544
        },
        {
          "text": "m",
          "start": 1.544,
          "end": 1.621
        },
        {
          "text": "e",
          "start": 1.621,
          "end": 1.698
        },
        {
          "text": "s",
          "start": 1.698,
          "end": 1.775
        },
        {
          "text": " ",
          "start": 1.775,
          "end": 1.788
        },
        {
          "text": "o",
          "start": 1.788,
          "end": 1.867
        },
        {
          "text": "u",
          "start": 1.867,
          "end": 1.946
        },
        {
          "text": "t",
          "start": 1.946,
          "end": 2.025
        },
        {
          "text": ".",
          "start": 2.025,
          "end": 2.145
        }
      ]
    },
    {
      "text": "One timeline.",
      "start": 2.425,
      "end": 3.395,
      "chars": [
        {
          "text": "O",
          "start": 2.425,
          "end": 2.521
        },
        {
          "text": "n",
          "start": 2.521,
          "end": 2.617
        },
        {
          "text": "e",
          "start": 2.617,
          "end": 2.712
        },
        {
          "text": " ",
          "start": 2.712,
          "end": 2.725
        },
        {
          "text": "t",
          "start": 2.725,
          "end": 2.794
        },
        {
          "text": "i",
          "start": 2.794,
          "end": 2.862
        },
        {
          "text": "m",
          "start": 2.862,
          "end": 2.931
        },
        {
          "text": "e",
          "start": 2.931,
          "end": 3
        },
        {
          "text": "l",
          "start": 3,
          "end": 3.069
        },
        {
          "text": "i",
          "start": 3.069,
          "end": 3.137
        },
        {
          "text": "n",
          "start": 3.137,
          "end": 3.206
        },
        {
          "text": "e",
          "start": 3.206,
          "end": 3.275
        },
        {
          "text": ".",
          "start": 3.275,
          "end": 3.395
        }
      ]
    },
    {
      "text": "Frames reproducible.",
      "start": 3.637,
      "end": 4.945,
      "chars": [
        {
          "text": "F",
          "start": 3.637,
          "end": 3.715
        },
        {
          "text": "r",
          "start": 3.715,
          "end": 3.792
        },
        {
          "text": "a",
          "start": 3.792,
          "end": 3.869
        },
        {
          "text": "m",
          "start": 3.869,
          "end": 3.946
        },
        {
          "text": "e",
          "start": 3.946,
          "end": 4.023
        },
        {
          "text": "s",
          "start": 4.023,
          "end": 4.1
        },
        {
          "text": " ",
          "start": 4.1,
          "end": 4.112
        },
        {
          "text": "r",
          "start": 4.112,
          "end": 4.172
        },
        {
          "text": "e",
          "start": 4.172,
          "end": 4.231
        },
        {
          "text": "p",
          "start": 4.231,
          "end": 4.291
        },
        {
          "text": "r",
          "start": 4.291,
          "end": 4.35
        },
        {
          "text": "o",
          "start": 4.35,
          "end": 4.409
        },
        {
          "text": "d",
          "start": 4.409,
          "end": 4.469
        },
        {
          "text": "u",
          "start": 4.469,
          "end": 4.528
        },
        {
          "text": "c",
          "start": 4.528,
          "end": 4.587
        },
        {
          "text": "i",
          "start": 4.587,
          "end": 4.647
        },
        {
          "text": "b",
          "start": 4.647,
          "end": 4.706
        },
        {
          "text": "l",
          "start": 4.706,
          "end": 4.766
        },
        {
          "text": "e",
          "start": 4.766,
          "end": 4.825
        },
        {
          "text": ".",
          "start": 4.825,
          "end": 4.945
        }
      ]
    },
    {
      "text": "Canvas, media, Three.js.",
      "start": 5.225,
      "end": 7.97,
      "chars": [
        {
          "text": "C",
          "start": 5.225,
          "end": 5.331
        },
        {
          "text": "a",
          "start": 5.331,
          "end": 5.438
        },
        {
          "text": "n",
          "start": 5.438,
          "end": 5.544
        },
        {
          "text": "v",
          "start": 5.544,
          "end": 5.65
        },
        {
          "text": "a",
          "start": 5.65,
          "end": 5.756
        },
        {
          "text": "s",
          "start": 5.756,
          "end": 5.862
        },
        {
          "text": ",",
          "start": 5.862,
          "end": 5.938
        },
        {
          "text": " ",
          "start": 5.938,
          "end": 6.013
        },
        {
          "text": "m",
          "start": 6.013,
          "end": 6.103
        },
        {
          "text": "e",
          "start": 6.103,
          "end": 6.192
        },
        {
          "text": "d",
          "start": 6.192,
          "end": 6.283
        },
        {
          "text": "i",
          "start": 6.283,
          "end": 6.373
        },
        {
          "text": "a",
          "start": 6.373,
          "end": 6.463
        },
        {
          "text": ",",
          "start": 6.463,
          "end": 6.644
        },
        {
          "text": " ",
          "start": 6.644,
          "end": 6.825
        },
        {
          "text": "T",
          "start": 6.825,
          "end": 6.867
        },
        {
          "text": "h",
          "start": 6.867,
          "end": 6.91
        },
        {
          "text": "r",
          "start": 6.91,
          "end": 6.952
        },
        {
          "text": "e",
          "start": 6.952,
          "end": 6.995
        },
        {
          "text": "e",
          "start": 6.995,
          "end": 7.037
        },
        {
          "text": ".",
          "start": 7.05,
          "end": 7.213
        },
        {
          "text": "j",
          "start": 7.225,
          "end": 7.537
        },
        {
          "text": "s",
          "start": 7.537,
          "end": 7.85
        },
        {
          "text": ".",
          "start": 7.85,
          "end": 7.97
        }
      ]
    },
    {
      "text": "Annotate.",
      "start": 8.25,
      "end": 8.945,
      "chars": [
        {
          "text": "A",
          "start": 8.25,
          "end": 8.322
        },
        {
          "text": "n",
          "start": 8.322,
          "end": 8.394
        },
        {
          "text": "n",
          "start": 8.394,
          "end": 8.466
        },
        {
          "text": "o",
          "start": 8.466,
          "end": 8.538
        },
        {
          "text": "t",
          "start": 8.538,
          "end": 8.609
        },
        {
          "text": "a",
          "start": 8.609,
          "end": 8.681
        },
        {
          "text": "t",
          "start": 8.681,
          "end": 8.753
        },
        {
          "text": "e",
          "start": 8.753,
          "end": 8.825
        },
        {
          "text": ".",
          "start": 8.825,
          "end": 8.945
        }
      ]
    },
    {
      "text": "Export.",
      "start": 9.188,
      "end": 9.907,
      "chars": [
        {
          "text": "E",
          "start": 9.188,
          "end": 9.287
        },
        {
          "text": "x",
          "start": 9.287,
          "end": 9.387
        },
        {
          "text": "p",
          "start": 9.387,
          "end": 9.488
        },
        {
          "text": "o",
          "start": 9.488,
          "end": 9.588
        },
        {
          "text": "r",
          "start": 9.588,
          "end": 9.688
        },
        {
          "text": "t",
          "start": 9.688,
          "end": 9.787
        },
        {
          "text": ".",
          "start": 9.787,
          "end": 9.907
        }
      ]
    }
  ]
}
`;

export const NARRATION_TEMPLATE = `# One line per caption. Run "npm run voice -- --write" to regenerate.
# Lines starting with # and blank lines are ignored.
Code in. Frames out.
One timeline. Frames reproducible.
Canvas, media, Three.js.
Annotate. Export.
`;

/**
 * The three injected values, declared globally.
 *
 * They have to be globals: the runtime calls `tick` directly, so there is no
 * import to receive them from. Keeping the declaration in the project rather
 * than in the package means a host that injects more can say so here.
 */
export const ENV_DTS = `/**
 * The three values ticktoon injects into tick(frame).
 *
 * Declared globally because the runtime calls your tick function directly —
 * there is no import to receive them from.
 */
import type { FilmApi, FilmAudio } from 'ticktoon/film';

declare global {
  /** The film's 2D context, already scaled to the logical width and height. */
  const ctx: CanvasRenderingContext2D;
  /** Frame-derived state: time, size, resources, 3D. */
  const api: FilmApi;
  /** Where the film puts sound; the engine owns playback and mixing. */
  const audio: FilmAudio;
}

export {};
`;

export const TSCONFIG_TEMPLATE = `{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": true,
    "types": []
  },
  "include": ["**/*.ts", "**/*.d.ts"],
  "exclude": ["node_modules", "out"]
}
`;

export const AGENTS_TEMPLATE = `# ticktoon 项目

影片就是一个函数：\`film.ts\` 里的 \`export function tick(frame)\` 决定第 \`frame\` 帧画什么。
没有时间轴文件、没有组件树、没有 scene。

## 命令

| 目的 | 命令 |
| --- | --- |
| 类型自检 | \`npx tsc --noEmit\` |
| 截几帧自查 | \`npx ticktoon shot 0.5 3 7.5\` → \`.ticktoon/shots/*.png\` |
| 拼联系表 | \`npx ticktoon sheet 0 2 4 6 8 --columns 3\` → 一张 jpg |
| 出片 | \`npx ticktoon render --out out/film.mp4\` |
| 生成旁白/字幕 | \`npm run voice -- --write\`（Node + Edge TTS，读 \`narration.txt\`） |
| 开工作台 | \`npx ticktoon workbench\`（给人看；页面内可播放、seek、保存帧、导出） |
| 读圈注 | \`npx ticktoon feedback --json\` |

改完 \`film.ts\` 或 \`timeline.json\` 直接再跑命令即可。宿主浏览器会复用，不需要重启任何服务。

\`narration.txt\` 一行一句旁白，对应一条字幕。\`npm run voice\` 用内置的 Node Edge TTS 客户端（仅依赖 \`ws\`）生成 \`assets/narration/\` 和 \`voice.timeline.json\`；加 \`--write\` 才会替换 \`timeline.json\` 里的旁白和 cues。Edge 返回真实 WordBoundary，词内字符均分。默认项目已经带一份可播放的旁白，不跑 TTS 也能出片。

## 圈注反馈

用户可能在工作台圈注。收到“处理圈注”后：

1. 运行 \`npx ticktoon feedback --json\`，读未处理的 items；
2. 用 Read 打开每条的 \`snapshotPath\` 图片，结合 \`time\` / \`frame\` / \`text\` 定位问题；
3. 修改 \`film.ts\`；
4. 处理完后运行 \`npx ticktoon feedback resolve <id>\`。

不要删除 \`.ticktoon/annotations.json\`，也不要把已解决圈注当成未处理。默认查询只返回 \`open\` 条目。

## 类型就是说明书

\`ctx\` / \`api\` / \`audio\` 三个自由变量的类型来自 \`ticktoon/film\`：

\`\`\`ts
import type { FilmApi } from 'ticktoon/film';
\`\`\`

写错成员名、参数类型或资源名时 \`npx tsc --noEmit\` 立刻报出来，比跑一次 render 便宜得多。
完整成员清单在 \`node_modules/ticktoon/dist/film/code-film.d.ts\`，或运行 \`npx ticktoon\` 看速查。
往 \`ticktoon.json\` 加了资源后，重跑 \`npx ticktoon\` 刷新 \`ticktoon.resources.d.ts\`。

## tick(frame) 的硬规则

1. 时间只能由 frame 推导：\`t = frame / api.fps\`。禁止 \`Date.now()\`、\`performance.now()\`、\`setTimeout\`、\`requestAnimationFrame\`。
2. 每帧必须是纯函数：同一个 frame 必须画出同样的像素。
3. 不能有模块级可变状态（\`let n = 0\` 会被拒绝）。常量、纯函数、句柄可以放模块级。
4. 不能用 \`Math.random()\`。要随机用 \`api.random()\`——零参数，每次调用返回一个 0..1 的数，可重放。
5. \`api\` / \`audio\` 只能在 \`tick\` 内部使用；模块顶层访问 \`api.t\` 会被拒绝。
6. \`api.image('x')\`、\`api.data('x')\`、\`api.video('x', t)\` 里的名字必须先在 \`ticktoon.json\` 的 \`resources\` 声明。
7. 不能 import npm 包。本地模块用相对路径，必须写成 TypeScript：\`'./lib/ease'\` 或 \`'./lib/ease.ts'\`，不能用 \`.js/.mjs/.mts\`。

以上七条都有对应的编译期诊断，报错会直接写出应该改成什么。

## 随机数

\`api.random()\` 就是一个可重放的 \`Math.random\`：零参数，每次调用返回下一个 0..1 的数。同一帧内第 n 次调用永远是同一个值（每帧游标归零），所以星星位置、粒子色相、固定相位跨帧恒定，seek / 截帧 / 导出都一致。

- 随手调用即可，不需要 id、不需要编号：\`api.random() * W\`、\`api.random() * 360\`。
- 随机值由**调用顺序**决定。在中间插入一次 \`api.random()\` 会让后面的值顺移——要小心别在循环中途多加调用。
- 随机只负责"固定的不规则值"。要让东西动起来用 \`api.t\` 的数学函数：\`0.5 + 0.5 * Math.sin(api.t * 3 + phase)\`，其中 \`phase = api.random() * Math.PI * 2\`。不要用随机模拟连续运动。

## 改尺寸和时长

\`ticktoon.json\` 里的 \`width\` / \`height\` / \`fps\` / \`duration\`。\`fps\` 必须整除 48000
（音频按帧切块），30 / 25 / 24 / 60 都安全。

## 资源

把文件放 \`assets/\`，然后在 \`ticktoon.json\` 里声明：

\`\`\`json
"resources": [{ "type": "image", "name": "logo", "src": "assets/logo.png" }]
\`\`\`

之后就能在 \`tick\` 里 \`api.image('logo')\`，名字写错编辑器会提示。

## 声音

文件音频和字幕时间轴放在 \`timeline.json\`，\`src\` 写项目相对路径：

\`\`\`json
{
  "audio": [
    { "src": "assets/bgm.mp3", "at": 0, "duration": 10, "role": "bgm", "volume": 0.4 },
    { "src": "assets/voice.mp3", "at": 1.2, "duration": 3.1, "role": "narration" }
  ],
  "cues": [
    { "text": "第一句字幕", "start": 1.2, "end": 3.4 }
  ]
}
\`\`\`

- \`duration\` 可省略，默认到影片结尾。
- cue 的 \`chars\` 可省略；需要逐字高亮时再提供。
- 代码当场合成的声音仍用 \`audio.sfx('pcm', { data, rate, gain, pan, loop, dur })\`。
- 不要用 \`api.data()\` 读音频文件自己解码；文件音频统一走 \`timeline.json\`。
`;

/**
 * Declared resources as a module augmentation.
 *
 * This is what makes `api.image('logo')` reject a name the project never declared.
 * It is derived from `ticktoon.json`, so it is regenerated rather than kept.
 */
export function resourceTypes(config: Partial<ProjectConfig>): string {
  const lines = (config.resources ?? []).map(
    (resource) => `    ${JSON.stringify(resource.name)}: ${JSON.stringify(resource.type)};`,
  );
  return `/**
 * Declared resources, as types. Regenerated by \`npx ticktoon\` from ticktoon.json.
 *
 * Augmenting ResourceMap is what makes api.image('logo') reject a name that is not
 * declared, so the check and the config cannot drift apart. Do not edit by hand:
 * add the resource to ticktoon.json and run \`npx ticktoon\` again.
 */
export {};

declare module 'ticktoon/film' {
  interface ResourceMap {
${lines.length > 0 ? lines.join('\n') : '    // No resources declared yet.'}
  }
}
`;
}

interface PackageJson {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  private?: boolean;
  type?: string;
  [key: string]: unknown;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function packageVersion(): Promise<string> {
  try {
    const raw = await readFile(new URL('../../package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? 'latest';
  } catch {
    return 'latest';
  }
}

function runNpmInstall(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
      cwd: dir,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

export interface InitOptions {
  /** Set false to skip `npm install`. */
  install?: boolean;
  /** Overwrite files that already exist. Off by default; init must be idempotent. */
  force?: boolean;
}

export interface InitResult {
  dir: string;
  created: string[];
  kept: string[];
  installed: boolean;
}

async function writeOnce(dir: string, name: string, content: string, force: boolean, result: InitResult): Promise<void> {
  const file = path.join(dir, name);
  if (!force && (await exists(file))) {
    result.kept.push(name);
    return;
  }
  await writeFile(file, content, 'utf8');
  result.created.push(name);
}

/** Binary counterpart to writeOnce; used for the demo narration shipped with the package. */
async function copyOnce(dir: string, name: string, source: URL, force: boolean, result: InitResult): Promise<void> {
  const file = path.join(dir, name);
  if (!force && (await exists(file))) {
    result.kept.push(name);
    return;
  }
  await copyFile(source, file);
  result.created.push(name);
}

export async function initProject(dir: string, options: InitOptions = {}): Promise<InitResult> {
  const root = path.resolve(dir);
  await mkdir(root, { recursive: true });
  await mkdir(path.join(root, 'assets'), { recursive: true });
  await mkdir(path.join(root, 'assets', 'narration'), { recursive: true });
  await mkdir(path.join(root, 'scripts'), { recursive: true });

  const result: InitResult = { dir: root, created: [], kept: [], installed: false };
  const force = options.force === true;

  for (const file of DEMO_NARRATION) {
    await copyOnce(root, file.name, file.url, force, result);
  }
  await copyOnce(root, 'scripts/voice.mjs', DEMO_VOICE_SCRIPT, force, result);
  await copyOnce(root, 'scripts/edge-tts.mjs', DEMO_EDGE_TTS_SCRIPT, force, result);
  await writeOnce(root, 'film.ts', FILM_TEMPLATE, force, result);
  await writeOnce(root, CONFIG_FILE, CONFIG_TEMPLATE, force, result);
  await writeOnce(root, 'timeline.json', TIMELINE_TEMPLATE, force, result);
  await writeOnce(root, 'narration.txt', NARRATION_TEMPLATE, force, result);
  await writeOnce(root, 'tsconfig.json', TSCONFIG_TEMPLATE, force, result);
  await writeOnce(root, 'ticktoon.env.d.ts', ENV_DTS, force, result);
  await writeOnce(root, 'AGENTS.md', AGENTS_TEMPLATE, force, result);

  // Derived from ticktoon.json, so it is rewritten every run: a stale resource
  // list would reject names the project does have, or accept ones it does not.
  const configFile = path.join(root, CONFIG_FILE);
  let config: Partial<ProjectConfig> = {};
  try {
    config = JSON.parse(await readFile(configFile, 'utf8')) as Partial<ProjectConfig>;
  } catch {
    // A hand-broken config is reported by the compiler; the augmentation is
    // still written so the project keeps type-checking while it is fixed.
  }
  await writeFile(path.join(root, 'ticktoon.resources.d.ts'), resourceTypes(config), 'utf8');
  result.created.push('ticktoon.resources.d.ts');

  const packageFile = path.join(root, 'package.json');
  const version = await packageVersion();
  let manifest: PackageJson = { private: true, type: 'module' };
  if (await exists(packageFile)) {
    try {
      manifest = JSON.parse(await readFile(packageFile, 'utf8')) as PackageJson;
    } catch {
      result.kept.push('package.json');
      manifest = { private: true, type: 'module' };
    }
    result.kept.push('package.json');
  } else {
    result.created.push('package.json');
  }
  manifest.devDependencies = { ...(manifest.devDependencies ?? {}) };
  manifest.devDependencies.ticktoon = manifest.devDependencies.ticktoon ?? (version === 'latest' ? 'latest' : `^${version}`);
  manifest.devDependencies.typescript = manifest.devDependencies.typescript ?? '^5.7.0';
  manifest.devDependencies.ws = manifest.devDependencies.ws ?? '^8.18.0';
  manifest.scripts = {
    ...(manifest.scripts ?? {}),
    ...(manifest.scripts?.check ? {} : { check: 'tsc --noEmit' }),
    ...(manifest.scripts?.shot ? {} : { shot: 'ticktoon shot' }),
    ...(manifest.scripts?.render ? {} : { render: 'ticktoon render' }),
    ...(manifest.scripts?.voice ? {} : { voice: 'node scripts/voice.mjs' }),
  };
  await writeFile(packageFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  if (options.install !== false) {
    result.installed = await runNpmInstall(root);
  }
  return result;
}
