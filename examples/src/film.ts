import type { Film } from 'ticktoon';

const displayFontUrl = new URL('./assets/DingTalk-JinBuTi.woff2', import.meta.url).href;
const cityGlbUrl = new URL('./assets/city.glb', import.meta.url).href;
const keyboardBinUrl = new URL('./assets/keyboard.bin', import.meta.url).href;

/**
 * A short cinematic brand opener: logo awakening, code generation, then a
 * code-driven 3D world. All timing is derived from the absolute frame number.
 */
export const film: Film = {
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 13,
  background: '#02040a',
  seed: 20261213,
  resources: [
    { type: 'font', name: 'DingTalk JinBuTi', src: displayFontUrl },
    { type: 'data', name: 'keyboard', src: keyboardBinUrl },
  ],
  code: String.raw`
const CITY_URL = ${JSON.stringify(cityGlbUrl)};
const { W, H, d, fps } = api;
const THREE = api.THREE;
const VW = 1280;
const VH = 720;
const SX = W / VW;
const SY = H / VH;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => {
  const p = clamp01((x - a) / (b - a));
  return p * p * (3 - 2 * p);
};
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const lerp = (a, b, p) => a + (b - a) * p;
const easeOutBack = (p) => {
  const c = 0.9;
  return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
};

function h1(i) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function rect(x, y, w, h) {
  return { x: x * SX, y: y * SY, width: w * SX, height: h * SY };
}

const STARS = Array.from({ length: 170 }, (_, i) => ({
  x: h1(i) * VW,
  y: h1(i + 191) * VH,
  r: 0.5 + h1(i + 37) * 1.5,
  phase: h1(i + 71) * 6.28,
  speed: 0.35 + h1(i + 113) * 0.9,
}));

const GLYPHS = ['0', '1', '{ }', ';', 'const', 'api', 't', 'frame', '() =>', '3D', '光', '码'];
const FLOATING = Array.from({ length: 22 }, (_, i) => ({
  x: 40 + h1(i + 301) * 1200,
  y: 80 + h1(i + 401) * 580,
  size: 11 + h1(i + 501) * 13,
  phase: h1(i + 601) * 6.28,
  drift: 8 + h1(i + 701) * 22,
  text: GLYPHS[Math.floor(h1(i + 801) * GLYPHS.length)],
}));

// Scene 2 is a rain of complete formulas, not symbols.
const MATH_FORMULAS = [
  'E = mc²', 'a² + b² = c²', 'e^(iπ) + 1 = 0', 'f(x) = sin x',
  'dy/dx = f′(x)', '∫ e^(−x²) dx = √π', 'Σ 1/n² = π²/6',
  'sin²θ + cos²θ = 1', 'F = m·a', '∇ × E = −∂B/∂t',
  'x = (−b ± √Δ) / 2a', 'P(A|B) = P(AB) / P(B)', 'λ = h / p',
  'Δx·Δp ≥ ħ/2', '(a+b)² = a² + 2ab + b²', 'y = kx + b',
  'lim sin x / x = 1', 'log(ab) = log a + log b',
  'e^x = Σ xⁿ / n!', '∇ · E = ρ / ε₀', 'tan θ = sin θ / cos θ',
  'aⁿ + bⁿ = cⁿ',
];
// Left-side lanes only: the formulas never run under the code panel.
const FORMULA_STREAMS = [];
{
  const lanes = 4;
  for (let lane = 0; lane < lanes; lane++) {
    const laneX = 16 + lane * 166 + h1(lane + 9801) * 18;
    const speed = 12 + h1(lane + 9821) * 20;
    const size = 17 + h1(lane + 9831) * 5;
    for (let row = 0; row < 5; row++) {
      const seed = lane * 17 + row * 53;
      FORMULA_STREAMS.push({
        x: laneX,
        y: row * 168 + h1(seed + 1) * 34,
        speed,
        size,
        alpha: 0.3 + h1(seed + 2) * 0.2,
        gold: h1(seed + 3) > 0.62,
        formula: MATH_FORMULAS[(lane * 5 + row) % MATH_FORMULAS.length],
      });
    }
  }
}

const CODE_LINES = [
  'function tick(t) {',
  '  const world = wave(t);',
  '  const rain = formulas(t);',
  '  const mark = logo(t);',
  '',
  '  world.draw(ctx);',
  '  rain.draw(ctx, t);',
  '  mark.draw(ctx, t);',
  '',
  '}',
];

const CODE_TOKENS = CODE_LINES.map((line) => {
  const parts = line.split(/(\s+|'[^']*'|"[^"]*"|\b(?:function|const|return|for|if)\b|\b\d+(?:\.\d+)?\b|\/\/.*)/);
  return parts.filter(Boolean).map((text) => {
    let color = '#d7e2ec';
    if (/^(function|const|return|for|if)$/.test(text)) color = '#ff8b72';
    else if (/^['"]/.test(text)) color = '#9fe8c8';
    else if (/^\d/.test(text.trim())) color = '#82e9e0';
    else if (text.trim().startsWith('//')) color = '#607184';
    return { text, color };
  });
});

// ----------------------------------------------------------- sound (film-side)
// All audio is authored here as PCM; the engine only schedules and mixes it.
const SR = 48000;
const TAU = Math.PI * 2;
const pcmOf = (seconds) => new Float32Array(Math.max(1, Math.round(seconds * SR)));

function aEnv(t, dur, attack, release) {
  return Math.min(1, t / Math.max(0.0001, attack))
    * Math.min(1, Math.max(0, (dur - t) / Math.max(0.0001, release)));
}

function addTone(buf, at, dur, freq, opts = {}) {
  const gain = opts.gain ?? 0.1;
  const wave = opts.wave ?? 'sine';
  const attack = opts.attack ?? 0.005;
  const release = opts.release ?? Math.min(0.08, dur * 0.5);
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    const ph = TAU * freq * t;
    let v;
    if (wave === 'saw') {
      const p = ph / TAU;
      v = 2 * (p - Math.floor(p + 0.5));
    } else if (wave === 'tri') {
      const p = ph / TAU;
      v = 4 * Math.abs(p - Math.floor(p + 0.5)) - 1;
    } else {
      v = Math.sin(ph);
    }
    buf[start + i] += v * aEnv(t, dur, attack, release) * gain;
  }
}

function addNoise(buf, at, dur, opts = {}) {
  const gain = opts.gain ?? 0.05;
  const attack = opts.attack ?? 0.002;
  const release = opts.release ?? dur;
  const cutoff = opts.cutoff ?? 1;
  const sweep = opts.sweep ?? 0;
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  let low = 0;
  let seed = (opts.seed ?? 1) >>> 0;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = (seed / 0xffffffff) * 2 - 1;
    const k = Math.min(0.99, cutoff * (1 + sweep * (t / dur)));
    low += (n - low) * k;
    buf[start + i] += low * aEnv(t, dur, attack, release) * gain;
  }
}

function addKick(buf, at, gain = 0.26) {
  const dur = 0.34;
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    const f = 46 + 92 * Math.exp(-t * 26);
    const v = Math.sin(TAU * f * t) * Math.exp(-t * 7) + Math.exp(-t * 260) * 0.5;
    buf[start + i] += v * gain;
  }
}

function addHat(buf, at, gain = 0.04, seed = 1) {
  const dur = 0.05;
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  let state = (seed * 2654435761) >>> 0;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const n = (state / 0xffffffff) * 2 - 1;
    buf[start + i] += n * Math.exp(-t * 90) * gain;
  }
}

function addBass(buf, at, dur, freq, gain = 0.1) {
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  let low = 0;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    const ph = TAU * freq * t;
    const saw = 2 * (ph / TAU - Math.floor(ph / TAU + 0.5));
    low += (saw - low) * 0.12;
    buf[start + i] += low * aEnv(t, dur, 0.004, 0.03) * gain;
  }
}

function addPluck(buf, at, freq, gain = 0.03) {
  const dur = 0.4;
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    const env = (1 - Math.exp(-t * 140)) * Math.exp(-t * 8);
    const ph = TAU * freq * t;
    const v = Math.sin(ph) * 0.6 + Math.sin(ph * 2) * 0.25 + Math.sin(ph * 3.01) * 0.1;
    buf[start + i] += v * env * gain;
  }
}

function addPad(buf, at, dur, freq, gain = 0.05, pump = 0) {
  const attack = Math.min(0.55, dur * 0.3);
  const release = Math.min(0.8, dur * 0.4);
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    const duck = pump > 0 ? 0.55 + 0.45 * Math.min(1, ((at + t) % pump) / 0.16) : 1;
    const ph = TAU * freq * t;
    const v = Math.sin(ph) * 0.5 + Math.sin(ph * 1.004) * 0.38 + Math.sin(ph * 0.5) * 0.18;
    buf[start + i] += v * aEnv(t, dur, attack, release) * gain * duck;
  }
}

function addWhoosh(buf, at, dur, gain, from, to) {
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  let low = 0;
  let seed = 0x51ed270b;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = (seed / 0xffffffff) * 2 - 1;
    const cutoff = from + (to - from) * Math.min(1, t / dur);
    const k = Math.min(0.99, (TAU * cutoff) / SR);
    low += (n - low) * k;
    const env = Math.pow(Math.sin(Math.PI * Math.min(1, t / dur)), 1.4);
    buf[start + i] += low * env * gain;
  }
}

function addImpact(buf, at, gain = 0.8) {
  const dur = 0.75;
  const start = Math.floor(at * SR);
  const frames = Math.min(buf.length - start, Math.floor(dur * SR));
  let seed = 0x9e3779b9;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = (seed / 0xffffffff) * 2 - 1;
    const thump = Math.sin(TAU * (55 + 30 * Math.exp(-t * 9)) * t) * Math.exp(-t * 6);
    buf[start + i] += (thump * 0.85 + n * Math.exp(-t * 34) * 0.5) * gain;
  }
}

// A driving 120 BPM score: riser, drop, four-on-the-floor kick, off-beat hats,
// eighth-note bass, sixteenth-note arp and a pumping pad.
const BGM = pcmOf(d);
{
  const beat = 0.5;
  const bar = 2.0;
  const chords = [
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66],
  ];
  addWhoosh(BGM, 0.02, 1.45, 0.1, 180, 3200);
  addTone(BGM, 0, 1.45, 55, { wave: 'saw', gain: 0.03, attack: 0.5, release: 0.1 });
  for (let b = 0; b * bar < d; b++) {
    const t0 = b * bar;
    const chord = chords[b % 4];
    for (const f of chord) addPad(BGM, t0, bar + 0.25, f / 2, 0.05, beat);
    for (let k = 0; k < 8; k++) {
      const t = t0 + k * (beat / 2);
      if (t >= 1.45) addBass(BGM, t, beat * 0.42, chord[0] / 4, 0.1);
    }
    for (let k = 0; k < 16; k++) {
      const t = t0 + k * (beat / 4);
      if (t >= 1.45) addPluck(BGM, t, chord[k % 3] * (k % 8 < 4 ? 1 : 2), 0.03);
    }
  }
  for (let t = 1.5; t < d - 0.2; t += beat) addKick(BGM, t, 0.26);
  for (let t = 1.75; t < d - 0.2; t += beat) addHat(BGM, t, 0.04, t * 10);
  addImpact(BGM, 1.47, 0.26);
  addImpact(BGM, 4.5, 0.2);
  addImpact(BGM, 10.7, 0.16);
  for (const f of [523.25, 659.25, 783.99]) {
    addTone(BGM, 10.7, 2.0, f, { gain: 0.03, attack: 0.1, release: 1.2 });
  }
  let peak = 0;
  for (let i = 0; i < BGM.length; i++) peak = Math.max(peak, Math.abs(BGM[i]));
  const scale = peak > 0 ? Math.min(1, 0.85 / peak) : 1;
  const fadeFrom = Math.floor((d - 0.6) * SR);
  for (let i = 0; i < BGM.length; i++) {
    let v = BGM[i] * scale;
    if (i > fadeFrom) v *= Math.max(0, (BGM.length - i) / (BGM.length - fadeFrom));
    BGM[i] = v;
  }
}

// One-shot effects authored as small PCM buffers.
const FX = {};
FX.beam = pcmOf(1.6);
addWhoosh(FX.beam, 0.02, 1.5, 1.0, 200, 3000);
FX.hit = pcmOf(0.9);
addImpact(FX.hit, 0, 1.0);
FX.world = pcmOf(0.9);
addImpact(FX.world, 0, 0.8);
addKick(FX.world, 0, 0.6);
FX.shine = pcmOf(2.0);
for (const f of [880, 1318.5, 1760]) addTone(FX.shine, 0.02, 1.8, f, { gain: 0.25, attack: 0.05, release: 1.2 });
FX.pluckA = pcmOf(0.7);
addPluck(FX.pluckA, 0, 659.25, 0.8);
FX.pluckB = pcmOf(0.7);
addPluck(FX.pluckB, 0, 783.99, 0.8);
FX.pluckC = pcmOf(0.7);
addPluck(FX.pluckC, 0, 987.77, 0.8);

// The real keyboard recording is a project asset, not engine content.
let keyboardPcm = null;
function ensureKeyboard() {
  if (keyboardPcm) return keyboardPcm;
  const bytes = api.data('keyboard');
  const count = Math.floor(bytes.byteLength / 2);
  const pcm = new Float32Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i++) pcm[i] = view.getInt16(i * 2, true) / 32768;
  keyboardPcm = pcm;
  return pcm;
}

const CUES = [
  { frame: 0, data: BGM, dur: d, gain: 0.9 },
  { frame: Math.round(0.06 * fps), data: FX.beam, dur: 1.5, gain: 0.09 },
  { frame: Math.round(1.47 * fps), data: FX.hit, gain: 0.22 },
  { frame: Math.round(1.55 * fps), data: FX.pluckA, gain: 0.05 },
  { frame: Math.round(1.78 * fps), data: FX.pluckB, gain: 0.05 },
  { frame: Math.round(2.01 * fps), data: FX.pluckC, gain: 0.05 },
  { frame: Math.round(4.55 * fps), data: FX.world, gain: 0.15 },
  { frame: Math.round(10.7 * fps), data: FX.shine, gain: 0.05 },
];

function playCues(frame) {
  for (const cue of CUES) {
    if (cue.frame !== frame) continue;
    audio.sfx('pcm', {
      data: cue.data,
      rate: SR,
      dur: cue.dur ?? cue.data.length / SR,
      gain: cue.gain,
    });
  }
  if (frame === Math.round(5.0 * fps)) {
    const keys = ensureKeyboard();
    audio.sfx('pcm', { data: keys, rate: SR, dur: 4.15, loop: true, gain: 0.16 });
  }
}

// ---------------------------------------------------------------- 3D terrain// ---------------------------------------------------------------- 3D terrain
const stage = api.three('stage', {
  rect: rect(0, 0, VW, VH),
  fov: 46,
  near: 0.1,
  far: 240,
});

const terrain = (() => {
  const geometry = new THREE.PlaneGeometry(54, 54, 96, 96);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmp: { value: 1 } },
    vertexShader: [
      'uniform float uTime;',
      'uniform float uAmp;',
      'varying float vH;',
      'varying vec2 vUv;',
      'void main() {',
      '  vUv = uv;',
      '  vec3 p = position;',
      '  float r = length(p.xy);',
      '  float a = sin(r * 0.75 - uTime * 2.6) * exp(-r * 0.035);',
      '  float b = sin(p.x * 0.50 + uTime * 1.2) * cos(p.y * 0.45 - uTime * 0.9);',
      '  float mound = 1.9 * exp(-r * r * 0.015);',
      '  float h = (a * 2.9 + b * 0.55) * uAmp + mound;',
      '  p.z += h;',
      '  vH = h;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'varying float vH;',
      'varying vec2 vUv;',
      'void main() {',
      '  vec2 uv = vUv * 36.0;',
      '  vec2 g = abs(fract(uv) - 0.5) / fwidth(uv);',
      '  float line = 1.0 - min(min(g.x, g.y), 1.0);',
      '  float k = smoothstep(1.90, 3.60, vH);',
      '  vec3 cold = vec3(0.12, 0.44, 1.0);',
      '  vec3 warm = vec3(0.90, 0.97, 1.0);',
      '  vec3 col = mix(cold, warm, k);',
      '  float lift = smoothstep(-0.4, 2.8, vH);',
      '  vec3 tint = col * (0.38 + lift * 2.10);',
      '  float d = length(vUv - 0.5) * 2.0;',
      '  float ring = smoothstep(3.2, 0.0, abs(d * 27.0 - mod(uTime * 11.0, 33.0)));',
      '  float fade = 1.0 - smoothstep(0.34, 0.80, d);',
      '  vec3 lit = tint + ring * vec3(0.55, 0.85, 1.0) * 2.0;',
      '  gl_FragColor = vec4(lit, (line * 0.55 + lift * 0.14 + ring * line * 0.22) * fade);',
      '}',
    ].join('\n'),
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -3.2;
  stage.scene.add(mesh);
  return { mesh, material };
})();

// -------------------------------------------------------------------- drawing
function panelPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawAtmosphere(t) {
  const bg = ctx.createLinearGradient(0, 0, 0, VH);
  bg.addColorStop(0, '#03050b');
  bg.addColorStop(0.55, '#07101c');
  bg.addColorStop(1, '#020409');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VW, VH);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  let glow = ctx.createRadialGradient(880, 170, 0, 880, 170, 520);
  glow.addColorStop(0, 'rgba(196, 148, 78, 0.13)');
  glow.addColorStop(0.45, 'rgba(92, 104, 142, 0.055)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, VW, VH);

  glow = ctx.createRadialGradient(280, 540, 0, 280, 540, 430);
  glow.addColorStop(0, 'rgba(38, 154, 210, 0.12)');
  glow.addColorStop(0.55, 'rgba(25, 80, 130, 0.04)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, VW, VH);
  ctx.restore();

  for (const star of STARS) {
    const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * star.speed + star.phase));
    ctx.globalAlpha = twinkle * 0.62;
    ctx.fillStyle = star.r > 1.3 ? '#bfe8ff' : '#d8c9aa';
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.font = '13px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'center';
  for (const glyph of FLOATING) {
    const y = glyph.y + Math.sin(t * 0.28 + glyph.phase) * glyph.drift;
    const a = 0.035 + 0.055 * (0.5 + 0.5 * Math.sin(t * 0.45 + glyph.phase));
    ctx.globalAlpha = a;
    ctx.fillStyle = glyph.text === '光' || glyph.text === '码' ? '#d5a867' : '#aac6d8';
    ctx.font = glyph.size + 'px ui-monospace, "DingTalk JinBuTi", monospace';
    ctx.fillText(glyph.text, glyph.x, y);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

const COLOR_RAYS = [
  { x: 351.5, y: 221.2, w: 195, h: 56, r: 45.2, color: '#00A8FF' },
  { x: 619.3, y: 213.7, w: 200, h: 56, r: -44.1, color: '#1DCDB8' },
  { x: 700.9, y: 294.8, w: 205, h: 56, r: -21.3, color: '#F7A82F' },
  { x: 753.2, y: 487.2, w: 155, h: 52, r: 23.9, color: '#FD3272' },
];

function capsulePath(w, h) {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(-w / 2 + r, -h / 2);
  ctx.lineTo(w / 2 - r, -h / 2);
  ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, 0);
  ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  ctx.lineTo(-w / 2 + r, h / 2);
  ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, 0);
  ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  ctx.closePath();
}

function drawColorRays(ix, iy, k, growth) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < COLOR_RAYS.length; i++) {
    const ray = COLOR_RAYS[i];
    const p = clamp01((growth - i * 0.11) / 0.67);
    if (p <= 0) continue;
    const e = easeOutBack(p);
    const x = lerp(500, ray.x, e);
    const y = lerp(383, ray.y, e);
    const px = ix + (x - 500) * k;
    const py = iy + (y - 383) * k;
    const flight = clamp01(1 - p);
    if (flight > 0.03) {
      // Light trail left behind while the ribbon shoots out from the ring.
      const trail = ctx.createLinearGradient(ix, iy, px, py);
      trail.addColorStop(0, 'rgba(255,255,255,0)');
      trail.addColorStop(1, ray.color);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.55 * flight;
      ctx.strokeStyle = trail;
      ctx.lineCap = 'round';
      ctx.lineWidth = ray.h * k * 0.6;
      ctx.shadowColor = ray.color;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.moveTo(ix, iy);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((ray.r + lerp(52, 0, p)) * Math.PI / 180);
    ctx.scale(0.3 + 0.7 * e, 1);
    ctx.fillStyle = ray.color;
    if (flight > 0.02) {
      ctx.shadowColor = ray.color;
      ctx.shadowBlur = 20 * flight;
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
    }
    capsulePath(ray.w * k, ray.h * k);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// Spokes grow outward from the ring; the ring and dot pop in with a slight
// overshoot so the mark assembles instead of simply fading up.
function drawWhiteMark(ix, iy, k, draw, pop) {
  ctx.save();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  const lines = [
    [500, 313, 500, 131, 26],
    [430, 383, 227, 383, 26],
    [570, 383, 812, 383, 26],
    [448, 430, 285, 576, 30],
    [547, 435, 673, 576, 30],
  ];
  for (let i = 0; i < lines.length; i++) {
    const p = clamp01((draw - i * 0.07) / 0.62);
    if (p <= 0) continue;
    const e = easeOut(p);
    const [x1, y1, x2, y2, width] = lines[i];
    const sx = ix + (x1 - 500) * k;
    const sy = iy + (y1 - 383) * k;
    const ex = ix + (x2 - 500) * k;
    const ey = iy + (y2 - 383) * k;
    ctx.lineWidth = width * k;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(lerp(sx, ex, e), lerp(sy, ey, e));
    ctx.stroke();
  }
  if (pop > 0) {
    const e = easeOutBack(pop);
    ctx.lineWidth = 20 * k * e;
    ctx.beginPath();
    ctx.arc(ix, iy, 60 * k * e, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(ix, iy, 38 * k * e, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Letters rise into place one after another rather than a clip wipe.
function drawWordmark(ix, iy, s, glow, reveal) {
  const wordX = ix + 152 * s;
  const maxWord = 560 * s;
  const size = 140 * s;
  const tracking = -2 * s;
  const text = 'ticktoon';
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f7f7f4';
  ctx.font = size + 'px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  const widths = [];
  let total = 0;
  for (const ch of text) {
    const w = ctx.measureText(ch).width;
    widths.push(w);
    total += w;
  }
  total += tracking * (text.length - 1);
  const wordScale = Math.min(1, maxWord / Math.max(1, total));
  const baseAlpha = ctx.globalAlpha;
  ctx.translate(wordX, iy);
  ctx.scale(wordScale, 1);
  ctx.shadowColor = 'rgba(245,238,220,' + (0.34 * glow) + ')';
  ctx.shadowBlur = 25 * s * glow;
  const stagger = 0.07;
  const span = 1 - stagger * (text.length - 1);
  let x = 0;
  for (let i = 0; i < text.length; i++) {
    const p = clamp01((reveal - i * stagger) / span);
    if (p > 0.001) {
      const e = easeOut(p);
      ctx.globalAlpha = baseAlpha * p;
      ctx.fillText(text[i], x, (1 - e) * size * 0.42);
    }
    x += widths[i] + tracking;
  }
  ctx.restore();
}

function drawVectorLogo(cx, cy, width, alpha, glowStrength, options = {}) {
  if (alpha <= 0.001) return;
  const s = width / 680;
  const k = s * 0.34;
  const ix = cx - width * 0.36;
  const iy = cy;
  const reveal = options.reveal ?? 1;
  const growth = options.growth ?? 1;
  const draw = options.draw ?? 1;
  const pop = options.pop ?? 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  drawColorRays(ix, iy, k, growth);
  drawWhiteMark(ix, iy, k, draw, pop);
  if (reveal > 0.001) drawWordmark(ix, iy, s, glowStrength, reveal);
  ctx.restore();
}

function drawIntro(t) {
  const move = smooth(4.2, 4.75, t);
  const cx = lerp(640, 154, move);
  const cy = lerp(292, 58, move);
  const width = lerp(596, 142, move);
  const ix = cx - width * 0.36;
  const iy = cy;
  const logoOut = 1 - smooth(10.15, 10.8, t);

  // Accelerating projector beam: slow ignition, then a fast strike.
  const travel = Math.pow(clamp01((t - 0.08) / 1.3), 2.45);
  const beamAlpha = smooth(0.06, 0.28, t) * (1 - smooth(1.38, 1.68, t));
  if (beamAlpha > 0.001) {
    const head = lerp(1130, ix, travel);
    const beam = ctx.createLinearGradient(head, 0, 1150, 0);
    beam.addColorStop(0, 'rgba(255,255,255,0.95)');
    beam.addColorStop(0.18, 'rgba(185,226,255,0.55)');
    beam.addColorStop(1, 'rgba(120,170,220,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = beamAlpha;
    ctx.strokeStyle = beam;
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(160,215,255,0.85)';
    ctx.shadowBlur = 22;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(head, iy);
    ctx.lineTo(1150, iy);
    ctx.stroke();
    ctx.lineWidth = 9;
    ctx.globalAlpha = beamAlpha * 0.22;
    ctx.stroke();

    // Brand-colored ribbons stream behind the light head.
    const ribbonColors = ['#00A8FF', '#1DCDB8', '#F7A82F', '#FD3272'];
    for (let i = 0; i < ribbonColors.length; i++) {
      const span = 110 + i * 64;
      const tail = Math.min(1150, head + span);
      const len = tail - head;
      if (len < 4) continue;
      const wob = Math.sin(t * 8 + i * 1.7) * (9 + i * 6);
      const ribbon = ctx.createLinearGradient(head, 0, tail, 0);
      ribbon.addColorStop(0, ribbonColors[i]);
      ribbon.addColorStop(0.55, ribbonColors[i]);
      ribbon.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = beamAlpha * (0.78 - i * 0.08);
      ctx.strokeStyle = ribbon;
      ctx.shadowColor = ribbonColors[i];
      ctx.shadowBlur = 18;
      ctx.lineWidth = 3.2 - i * 0.4;
      ctx.beginPath();
      ctx.moveTo(head, iy + wob * 0.2);
      ctx.quadraticCurveTo(head + len * 0.55, iy + wob, tail, iy + wob * 1.5);
      ctx.stroke();
    }

    const flare = ctx.createRadialGradient(head, iy, 0, head, iy, 58);
    flare.addColorStop(0, 'rgba(255,255,255,0.95)');
    flare.addColorStop(0.16, 'rgba(190,228,255,0.42)');
    flare.addColorStop(1, 'rgba(120,180,255,0)');
    ctx.fillStyle = flare;
    ctx.beginPath();
    ctx.arc(head, iy, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Tiny particles converge on the same point as the beam.
  if (t > 0.7 && t < 2.8) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sparkColors = ['#e5bd7c', '#b9e6ff', '#00A8FF', '#1DCDB8', '#F7A82F', '#FD3272'];
    for (let i = 0; i < 46; i++) {
      const p = clamp01((t - 0.75 - h1(i + 911) * 1.05) / 1.0);
      if (p <= 0 || p >= 1) continue;
      const x = lerp(1120 + h1(i + 101) * 120, ix, p);
      const y = iy + (h1(i + 201) - 0.5) * 150 * (1 - p);
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.9;
      ctx.fillStyle = sparkColors[i % sparkColors.length];
      ctx.beginPath();
      ctx.arc(x, y, 1.2 + h1(i + 301) * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Impact, then the mark assembles: ring pops, spokes grow outward, colored
  // rays shoot out in sequence, and the wordmark letters rise in.
  const refract = smooth(1.45, 2.6, t);
  const draw = smooth(1.4, 2.0, t);
  const pop = smooth(1.38, 1.85, t);
  const reveal = smooth(2.2, 3.15, t);
  drawVectorLogo(cx, cy, width, draw * logoOut, 0.75, {
    reveal,
    growth: refract,
    draw,
    pop,
  });

  const flash = Math.exp(-Math.pow((t - 1.48) / 0.18, 2));
  if (flash > 0.002) {
    const burst = ctx.createRadialGradient(ix, iy, 0, ix, iy, 260);
    burst.addColorStop(0, 'rgba(255,255,255,' + (0.48 * flash) + ')');
    burst.addColorStop(0.25, 'rgba(170,220,255,' + (0.16 * flash) + ')');
    burst.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = burst;
    ctx.fillRect(ix - 260, iy - 260, 520, 520);
  }

  const textIn = smooth(3.1, 3.85, t);
  const textOut = 1 - smooth(3.95, 4.5, t);
  const textAlpha = textIn * textOut;
  if (textAlpha <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = textAlpha;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#cda86d';
  ctx.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('C O D E   ·   M O T I O N   ·   I N T E L L I G E N C E', 640, 128);

  ctx.fillStyle = '#f1eee7';
  ctx.font = '34px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  ctx.fillText('让代码，驱动影像', 640, 462);
  ctx.fillStyle = 'rgba(174, 190, 202, 0.62)';
  ctx.font = '15px ui-sans-serif, "Microsoft YaHei", sans-serif';
  ctx.fillText('ONE TIMELINE  ·  EVERY FRAME  ·  PURE CODE', 640, 510);
  ctx.restore();
}

function drawCodePanel(t) {
  const enter = smooth(4.7, 5.5, t);
  const leave = 1 - smooth(9.75, 10.55, t);
  const alpha = enter * leave;
  if (alpha <= 0.001) return;
  const slide = (1 - easeOut(enter)) * 42;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(slide, 0);
  panelPath(690, 142, 532, 438, 18);
  ctx.fillStyle = 'rgba(5, 10, 16, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(196, 164, 112, 0.26)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  panelPath(691, 143, 530, 48, 17);
  ctx.fill();
  ctx.fillStyle = '#d8d4ca';
  ctx.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('frame.js  —  generated by Ticktoon', 716, 173);
  ctx.fillStyle = '#ff6d67';
  ctx.beginPath();
  ctx.arc(1194, 166, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '16.5px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textBaseline = 'alphabetic';
  // One continuous character stream; the caret rides the character being typed.
  const TYPE_START = 5.0;
  const TYPE_SPEED = 40;
  const typedChars = Math.floor((t - TYPE_START) * TYPE_SPEED);
  let offset = 0;
  let caretX = 746;
  let caretY = 228;
  let caretOn = false;
  for (let i = 0; i < CODE_LINES.length; i++) {
    const line = CODE_LINES[i];
    const visible = Math.max(0, Math.min(line.length, typedChars - offset));
    const y = 228 + i * 31;
    if (typedChars >= offset) {
      caretOn = true;
      caretY = y;
      caretX = 746;
    }
    if (visible > 0) {
      ctx.fillStyle = 'rgba(104, 122, 138, 0.48)';
      ctx.textAlign = 'right';
      ctx.fillText(String(i + 1).padStart(2, '0'), 724, y);
      ctx.textAlign = 'left';
      let x = 746;
      let remaining = visible;
      for (const token of CODE_TOKENS[i]) {
        if (remaining <= 0) break;
        const text = token.text.slice(0, remaining);
        ctx.fillStyle = token.color;
        ctx.fillText(text, x, y);
        x += ctx.measureText(text).width;
        remaining -= text.length;
      }
      if (typedChars >= offset) caretX = x;
    }
    offset += line.length + 1;
  }
  if (caretOn && Math.sin(t * 9) > 0) {
    ctx.fillStyle = '#d8b477';
    ctx.fillRect(caretX + 3, caretY - 16, 8, 19);
  }

  ctx.fillStyle = 'rgba(126, 148, 164, 0.55)';
  ctx.font = '13px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('absolute time  /  deterministic frame  /  no delta state', 716, 548);
  ctx.restore();
}

// Formula rain: complete equations drifting down the left side only, in a
// near-white tone so they read against the dark background.
function drawFormulaRain(t) {
  const span = VH + 140;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (const f of FORMULA_STREAMS) {
    const y = ((f.y + t * f.speed) % span) - 60;
    const depth = clamp01(1 - Math.abs(y - VH * 0.46) / (VH * 0.95));
    const topFade = clamp01((y + 60) / 120);
    let size = f.size;
    ctx.font = size + 'px ui-monospace, "Cambria Math", serif';
    const width = ctx.measureText(f.formula).width;
    if (width > 152) {
      size = size * 152 / width;
      ctx.font = size + 'px ui-monospace, "Cambria Math", serif';
    }
    ctx.globalAlpha = f.alpha * depth * topFade;
    ctx.fillStyle = f.gold ? '#f4ddb0' : '#eef4f7';
    ctx.shadowColor = f.gold ? 'rgba(244,221,176,0.4)' : 'rgba(238,244,247,0.38)';
    ctx.shadowBlur = 10;
    ctx.fillText(f.formula, f.x, y);
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = 1;
  ctx.restore();
}

// Warm haze and fog that ground the 3D terrain (no skyline here).
function drawHorizon(t) {
  const haze = ctx.createLinearGradient(0, 430, 0, 720);
  haze.addColorStop(0, 'rgba(196, 151, 83, 0)');
  haze.addColorStop(0.55, 'rgba(196, 151, 83, 0.05)');
  haze.addColorStop(1, 'rgba(4, 8, 12, 0.5)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 430, VW, 290);

  // Full-frame fill: the glow fades to zero well before the edges, so no hard
  // rectangular boundary shows up around the horizon.
  const horizon = ctx.createRadialGradient(650, 600, 20, 650, 600, 640);
  horizon.addColorStop(0, 'rgba(226, 177, 101, 0.11)');
  horizon.addColorStop(0.55, 'rgba(150, 111, 66, 0.035)');
  horizon.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = horizon;
  ctx.fillRect(0, 0, VW, VH);

  const fog = ctx.createLinearGradient(0, 590, 0, 720);
  fog.addColorStop(0, 'rgba(3, 7, 12, 0)');
  fog.addColorStop(1, 'rgba(3, 7, 12, 0.88)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 560, VW, 160);
}

// Warm horizon glow behind the opener skyline; fades out with the 3D city.
function drawIntroGlow(t) {
  const leave = 1 - smooth(4.3, 4.95, t);
  if (leave <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = leave;
  const glow = ctx.createLinearGradient(0, 520, 0, 720);
  glow.addColorStop(0, 'rgba(226, 177, 101, 0)');
  glow.addColorStop(0.72, 'rgba(226, 177, 101, 0.07)');
  glow.addColorStop(1, 'rgba(150, 108, 56, 0.18)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 520, VW, 200);
  ctx.restore();
}

function drawCopy(t) {
  const enter = smooth(5.0, 5.85, t);
  const leave = 1 - smooth(9.55, 10.35, t);
  const alpha = enter * leave;
  if (alpha <= 0.001) return;
  const y = 1 - easeOut(enter) * 24;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, y);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#d0a86b';
  ctx.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('C O D E   D R I V E N   W O R L D S', 82, 164);

  ctx.font = '78px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#e2b768';
  ctx.fillText('纯代码', 78, 254);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillText('生成世界', 78, 344);

  ctx.fillStyle = 'rgba(202, 214, 222, 0.76)';
  ctx.font = '20px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  ctx.fillText('每一帧都是算出来的——tick(t)', 82, 394);
  ctx.restore();
}

function drawChapter(t) {
  const alpha = 1 - smooth(10.1, 10.8, t);
  if (alpha <= 0.001) return;
  const chapter = t < 4.7 ? '01  /  AWAKEN' : t < 7.5 ? '02  /  GENERATE' : '03  /  IMMERSE';
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#c7a46b';
  ctx.font = '13px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(chapter, 82, 684);
  ctx.fillStyle = 'rgba(180, 198, 210, 0.22)';
  ctx.fillRect(82, 698, 1116, 1);
  ctx.fillStyle = 'rgba(211, 173, 110, 0.72)';
  ctx.fillRect(82, 698, 1116 * clamp01(t / d), 1);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(154, 174, 188, 0.5)';
  ctx.fillText('MADE WITH TICKTOON   /   ' + fps + ' FPS   /   1080P', 1198, 684);
  ctx.restore();
}

function drawEndCard(t) {
  const enter = smooth(10.65, 11.55, t);
  const leave = 1 - smooth(12.25, 12.92, t);
  const alpha = enter * leave;
  if (alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#cda86d';
  ctx.font = '14px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('M A D E   W I T H   T I C K T O O N', 640, 140);
  drawVectorLogo(640, 250, 560, 1, 1.2);
  ctx.fillStyle = '#f2efe8';
  ctx.font = '31px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  ctx.fillText('让每一行代码，都成为镜头', 640, 430);

  // GitHub CTA: repo address + star prompt.
  const ctaW = 470;
  const ctaH = 54;
  const ctaX = 640 - ctaW / 2;
  const ctaY = 486;
  panelPath(ctaX, ctaY, ctaW, ctaH, 27);
  ctx.fillStyle = 'rgba(224, 200, 150, 0.10)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(224, 200, 150, 0.42)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Shimmer: a soft light band sweeps across the button background.
  const period = 1.5;
  const phase = (((t - 10.65) % period) + period) % period / period;
  const sweepX = ctaX - 130 + phase * (ctaW + 260);
  ctx.save();
  panelPath(ctaX, ctaY, ctaW, ctaH, 27);
  ctx.clip();
  const shine = ctx.createLinearGradient(sweepX - 80, ctaY, sweepX + 80, ctaY + ctaH);
  shine.addColorStop(0, 'rgba(255,255,255,0)');
  shine.addColorStop(0.5, 'rgba(255,248,230,0.30)');
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fillRect(ctaX, ctaY, ctaW, ctaH);
  ctx.restore();

  ctx.fillStyle = '#eed7a8';
  ctx.font = '600 21px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('github.com/ticktoon/ticktoon', 640, ctaY + 35);
  ctx.fillStyle = 'rgba(186, 202, 214, 0.68)';
  ctx.font = '15px "DingTalk JinBuTi", "Microsoft YaHei", sans-serif';
  ctx.fillText('喜欢这个项目？去 GitHub 点个 Star', 640, ctaY + ctaH + 34);
  ctx.restore();
}

function tick(frame) {
  const t = api.t;
  ctx.setTransform(SX, 0, 0, SY, 0, 0);
  ctx.textBaseline = 'alphabetic';
  ensureKeyboard();
  drawAtmosphere(t);
  drawIntroGlow(t);

  // The 3D world rises while the logo moves to the corner, then carries scene 2.
  const stageIn = smooth(4.5, 5.3, t);
  if (stageIn > 0.001) {
    terrain.material.uniforms.uTime.value = t;
    terrain.material.uniforms.uAmp.value = 0.72 + 0.48 * Math.sin(t * 0.45);
    const orbit = t * 0.105;
    stage.camera.position.set(Math.sin(orbit) * 26, 10.6 + Math.sin(t * 0.42) * 1.1, Math.cos(orbit) * 26);
    stage.camera.lookAt(0, 0.9, 0);
    ctx.save();
    ctx.globalAlpha = stageIn;
    stage.draw(ctx);
    ctx.restore();
  }

  // Opener skyline: the GLB model only needs a camera truck.
  const cityOut = 1 - smooth(4.3, 4.95, t);
  if (cityOut > 0.001) {
    const pan = Math.min(t, 4.95) / 4.95;
    const px = 5.5 - pan * 11;
    ctx.save();
    ctx.globalAlpha = cityOut;
    api.model(CITY_URL, {
      rect: rect(0, 432, VW, 288),
      fov: 26,
      camera: { position: [px, 10.4, 52], lookAt: [px, 12.6, -10] },
    });
    ctx.restore();
  }

  const rainIn = smooth(6.0, 7.5, t);
  if (rainIn > 0.001) {
    ctx.save();
    ctx.globalAlpha = rainIn;
    drawFormulaRain(t);
    ctx.restore();
  }

  const groundIn = smooth(4.9, 6.2, t);
  if (groundIn > 0.001) {
    ctx.save();
    ctx.globalAlpha = groundIn;
    drawHorizon(t);
    ctx.restore();
  }

  const shade = ctx.createLinearGradient(0, 0, 760, 0);
  shade.addColorStop(0, 'rgba(2, 5, 10, 0.62)');
  shade.addColorStop(0.62, 'rgba(2, 5, 10, 0.22)');
  shade.addColorStop(1, 'rgba(2, 5, 10, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 760, VH);

  // Vignette the world only. Brand marks and type sit above it so the logo
  // keeps its exact SVG colors wherever it is placed.
  const vignette = ctx.createRadialGradient(640, 350, 260, 640, 360, 760);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, VW, VH);

  const chromeAlpha = smooth(4.35, 5.35, t) * (1 - smooth(10.15, 10.8, t));
  ctx.save();
  ctx.globalAlpha = chromeAlpha * 0.55;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#b5c4ce';
  ctx.font = '12px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('ABSOLUTE TIME  /  PURE FUNCTION', 1218, 62);
  ctx.restore();

  drawIntro(t);
  drawCopy(t);
  drawCodePanel(t);
  drawChapter(t);

  const endDim = 0.76 * smooth(10.35, 11.25, t);
  if (endDim > 0) {
    ctx.fillStyle = 'rgba(2, 5, 10, ' + endDim + ')';
    ctx.fillRect(0, 0, VW, VH);
  }
  drawEndCard(t);

  const fadeOut = smooth(12.35, 12.96, t);
  if (fadeOut > 0) {
    ctx.fillStyle = 'rgba(1, 3, 7, ' + fadeOut + ')';
    ctx.fillRect(0, 0, VW, VH);
  }

  playCues(frame);
}
`,
};
