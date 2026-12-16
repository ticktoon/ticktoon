const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const easeOutCubic = (value: number): number => 1 - Math.pow(1 - clamp01(value), 3);

/**
 * The first and only starter scene. film.ts calls drawScene1() inside tick(frame).
 * Add scene2.ts and compose it from film.ts when the film grows.
 */
export function drawScene1(): void {
  const { W, H, t } = api;

  const backdrop = ctx.createLinearGradient(0, 0, W, H);
  backdrop.addColorStop(0, '#071018');
  backdrop.addColorStop(1, '#0b1722');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.5, H * 0.44, 0, W * 0.5, H * 0.44, W * 0.42);
  glow.addColorStop(0, 'rgba(74, 214, 232, 0.12)');
  glow.addColorStop(1, 'rgba(74, 214, 232, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const enter = easeOutCubic((t - 0.2) / 0.9);
  const line = easeOutCubic((t - 0.65) / 0.8);

  ctx.save();
  ctx.globalAlpha = 0.35 + 0.65 * enter;
  ctx.translate(0, (1 - enter) * 22);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#8fa9b8';
  ctx.font = '18px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.fillText('TICKTOON / SCENE 1', W / 2, H * 0.36);

  ctx.fillStyle = '#f2f8fb';
  ctx.font = '700 82px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText('Your story, in code.', W / 2, H * 0.47);

  ctx.fillStyle = '#9bb2c1';
  ctx.font = '24px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText('Edit scenes/scene1.ts, then run sheet --evenly 5.', W / 2, H * 0.57);
  ctx.restore();

  ctx.globalAlpha = line;
  const lineWidth = 220 * line;
  const accent = ctx.createLinearGradient(W / 2 - 110, 0, W / 2 + 110, 0);
  accent.addColorStop(0, 'rgba(85, 230, 242, 0)');
  accent.addColorStop(0.5, '#55e6f2');
  accent.addColorStop(1, 'rgba(85, 230, 242, 0)');
  ctx.fillStyle = accent;
  ctx.fillRect(W / 2 - lineWidth / 2, H * 0.65, lineWidth, 2);
  ctx.globalAlpha = 1;
}
