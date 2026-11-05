import { CanvasCompositor, type RuntimeComposition } from '../src/index.js';

const composition: RuntimeComposition = {
  version: '0.1',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 4,
  tracks: [
    {
      id: 'visual',
      kind: 'visual',
      clips: [
        {
          id: 'contract',
          type: 'code',
          renderer: 'canvas',
          start: 0,
          duration: 2,
          width: 1280,
          height: 720,
          background: '#F4EFE6',
          seed: 42,
          cues: [],
          code: `
            const p = Math.min(1, Math.max(0, api.t / 0.6));
            ctx.strokeStyle = '#263238';
            ctx.lineWidth = 8;
            ctx.strokeRect(180, 180, 920 * p, 300);
          `,
        },
        {
          id: 'next-frame',
          type: 'code',
          renderer: 'canvas',
          start: 2,
          duration: 2,
          width: 1280,
          height: 720,
          background: '#F4EFE6',
          seed: 42,
          cues: [],
          code: `
            const p = Math.min(1, Math.max(0, api.t / 0.5));
            ctx.fillStyle = '#263238';
            ctx.beginPath();
            ctx.arc(api.W / 2, api.H / 2, 120 * p, 0, Math.PI * 2);
            ctx.fill();
          `,
        },
      ],
    },
  ],
};

const compositor = new CanvasCompositor(composition);
await compositor.ready;

// Arbitrary seeks use the same synchronous path that a later export adapter will use.
compositor.tick(3.25);
compositor.tick(0.5);
compositor.tick(3.25);

compositor.dispose();
