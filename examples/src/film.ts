import type { Film } from 'ticktoon';

/**
 * One film, one function. Nothing here describes a scene, a start time, or a
 * setup phase: the code below is the body of `tick(frame)`, and every pixel it
 * draws is a function of the frame number alone.
 */
export const film: Film = {
  width: 1280,
  height: 720,
  fps: 30,
  duration: 8,
  background: '#0b0d12',
  seed: 20261213,
  code: `
const { W, H, t, d, frame } = api;

// Sky: a gradient whose hue is a function of time.
const k = 0.5 + 0.5 * Math.sin(t * 0.7);
const sky = ctx.createLinearGradient(0, 0, 0, H);
sky.addColorStop(0, 'hsl(' + (212 + k * 24) + ', 52%, ' + (10 + k * 6) + '%)');
sky.addColorStop(1, 'hsl(' + (256 + k * 18) + ', 48%, 6%)');
ctx.fillStyle = sky;
ctx.fillRect(0, 0, W, H);

// Floor grid. The scroll offset is time itself, not an accumulator.
const horizon = H * 0.62;
ctx.strokeStyle = 'rgba(120, 190, 255, 0.16)';
ctx.lineWidth = 1;
for (let i = 0; i < 14; i++) {
  const phase = ((i + t * 0.25) % 14) / 14;
  const y = horizon + Math.pow(phase, 2.2) * (H - horizon);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();
}
for (let i = -8; i <= 8; i++) {
  ctx.beginPath();
  ctx.moveTo(W / 2 + i * 26, horizon);
  ctx.lineTo(W / 2 + i * 220, H);
  ctx.stroke();
}

// The subject: an analytic function of time, so any frame can be drawn first.
function ballAt(time) {
  const x = W * 0.5 + Math.sin(time * 1.15) * W * 0.28;
  const lift = 0.5 + 0.5 * Math.sin(time * 2.3 - 1.1);
  const y = horizon - 40 - lift * 210;
  return { x: x, y: y, lift: lift };
}

// Motion trail: look back in time, never at the previous frame.
for (let i = 8; i >= 1; i--) {
  const past = ballAt(Math.max(0, t - i * 0.018));
  ctx.fillStyle = 'rgba(90, 190, 255, ' + (0.05 + (8 - i) * 0.012) + ')';
  ctx.beginPath();
  ctx.arc(past.x, past.y, 26 - i * 1.6, 0, Math.PI * 2);
  ctx.fill();
}

const b = ballAt(t);
const glow = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, 120);
glow.addColorStop(0, 'rgba(150, 230, 255, 0.55)');
glow.addColorStop(1, 'rgba(150, 230, 255, 0)');
ctx.fillStyle = glow;
ctx.beginPath();
ctx.arc(b.x, b.y, 120, 0, Math.PI * 2);
ctx.fill();
ctx.fillStyle = '#eaf6ff';
ctx.beginPath();
ctx.arc(b.x, b.y, 26, 0, Math.PI * 2);
ctx.fill();

// Its shadow tightens as it rises: another pure function of t.
ctx.fillStyle = 'rgba(0, 0, 0, ' + (0.3 - b.lift * 0.18) + ')';
ctx.beginPath();
ctx.ellipse(b.x, horizon + 10, 60 - b.lift * 24, 10 - b.lift * 4, 0, 0, Math.PI * 2);
ctx.fill();

// Dust: different every frame, identical for the same frame. The id keeps
// each element's sequence separate.
const rnd = api.rng('dust');
ctx.fillStyle = 'rgba(200, 225, 255, 0.5)';
for (let i = 0; i < 40; i++) {
  const x = rnd() * W;
  const y = rnd() * horizon;
  const r = 0.6 + rnd() * 1.8;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

ctx.fillStyle = 'rgba(230, 242, 255, 0.85)';
ctx.font = '500 22px ui-monospace, monospace';
ctx.fillText('frame ' + frame + ' / ' + Math.round(d * api.fps), 40, 56);
ctx.fillStyle = 'rgba(150, 180, 210, 0.7)';
ctx.font = '400 16px ui-monospace, monospace';
ctx.fillText('t = ' + t.toFixed(3) + 's', 40, 84);

const progress = t / d;
ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
ctx.fillRect(40, H - 40, W - 80, 3);
ctx.fillStyle = 'rgba(120, 210, 255, 0.9)';
ctx.fillRect(40, H - 40, (W - 80) * progress, 3);

// Sound: the hit point lives here, sharing this frame's t with the picture
// that triggers it. No second copy to drift out of sync.
if (frame > 0 && frame % 30 === 0) audio.sfx('tick', { gain: 0.35 });
`,
};
