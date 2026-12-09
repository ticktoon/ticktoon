import type { Composition } from 'ticktoon';
import logoUrl from './assets/ticktoon_logo.png';
import fontUrl from './assets/DingTalk-JinBuTi.woff2';

/** Three contiguous scenes: title, chart, and clock outro. */
export const composition: Composition = {
  version: '1.0',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 6,
  scenes: [
    {
      id: 'title',
      duration: 2,
      background: '#17130F',
      seed: 42,
      resources: [
        { type: 'image', name: 'logo', src: logoUrl },
        { type: 'font', name: 'DingTalk-JinBuTi', src: fontUrl },
      ],
      code: `
        const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
        const logo = api.img('logo');
        const appear = ease(api.t / 0.7);
        const rise = (1 - appear) * 24;

        ctx.globalAlpha = appear;
        if (logo) {
          const w = api.W * 0.62;
          const h = w * (logo.height / logo.width);
          ctx.drawImage(logo, (api.W - w) / 2, api.H * 0.36 - h / 2 + rise, w, h);
        }

        const line = ease((api.t - 0.35) / 0.7);
        ctx.globalAlpha = line;
        ctx.fillStyle = '#E0C896';
        ctx.font = '34px DingTalk-JinBuTi';
        ctx.textAlign = 'center';
        ctx.fillText('Videos are scripts', api.W / 2, api.H * 0.68 + (1 - line) * 16);

        ctx.globalAlpha = 1;
        ctx.textAlign = 'left';
      `,
    },
    {
      id: 'chart',
      duration: 1.4,
      background: '#F4EFE6',
      seed: 42,
      resources: [{ type: 'font', name: 'DingTalk-JinBuTi', src: fontUrl }],
      code: `
        const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
        const values = [0.38, 0.62, 0.5, 0.84];
        const colors = ['#08A9E6', '#27C9A5', '#F2B84B', '#F43F72'];
        const barWidth = 120;
        const barGap = 120;
        const barsWidth = values.length * barWidth + (values.length - 1) * barGap;
        const barX = (i) => (api.W - barsWidth) / 2 + i * (barWidth + barGap);
        for (let i = 0; i < values.length; i += 1) {
          const grow = ease((api.t - i * 0.07) / 0.65);
          const height = (566 - 150) * values[i] * grow;
          ctx.fillStyle = colors[i];
          ctx.fillRect(barX(i), 566 - height, barWidth, height);
        }

        ctx.strokeStyle = '#263238';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(150, 132);
        ctx.lineTo(150, 566);
        ctx.lineTo(1140, 566);
        ctx.stroke();

        ctx.fillStyle = '#6b6255';
        ctx.font = '26px DingTalk-JinBuTi';
        ctx.textAlign = 'center';
        for (let i = 0; i < values.length; i += 1) {
          ctx.fillText(String(Math.round(values[i] * 100)), barX(i) + barWidth / 2, 604);
        }
        ctx.textAlign = 'left';

        ctx.fillStyle = '#263238';
        ctx.font = '34px DingTalk-JinBuTi';
        ctx.fillText('Every frame, computed by the same function', 150, 96);
      `,
    },
    {
      id: 'outro',
      duration: 2.6,
      background: '#17130F',
      seed: 42,
      resources: [{ type: 'font', name: 'DingTalk-JinBuTi', src: fontUrl }],
      code: `
        const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
        const cx = api.W / 2;
        const cy = 274;
        const clockIn = ease(api.t / 0.55);
        const elapsed = 10 * 3600 + 10 * 60 + 38 + api.t;
        const hourAngle = ((elapsed / 3600) % 12) / 12 * Math.PI * 2 - Math.PI / 2;
        const minuteAngle = ((elapsed / 60) % 60) / 60 * Math.PI * 2 - Math.PI / 2;
        const secondAngle = (elapsed % 60) / 60 * Math.PI * 2 - Math.PI / 2;

        ctx.save();
        ctx.translate(cx, cy);
        const clockScale = 0.96 + clockIn * 0.04;
        ctx.scale(clockScale, clockScale);
        ctx.globalAlpha = clockIn;
        ctx.lineCap = 'round';

        for (let i = 0; i < 4; i += 1) {
          const angle = i / 4 * Math.PI * 2 - Math.PI / 2;
          ctx.strokeStyle = '#F2B84B';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(angle) * 126, Math.sin(angle) * 126);
          ctx.lineTo(Math.cos(angle) * 140, Math.sin(angle) * 140);
          ctx.stroke();
        }

        const hand = (angle, length, width, color, tail = 10) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(-Math.cos(angle) * tail, -Math.sin(angle) * tail);
          ctx.lineTo(Math.cos(angle) * length, Math.sin(angle) * length);
          ctx.stroke();
        };
        hand(hourAngle, 72, 10, '#08A9E6');
        hand(minuteAngle, 104, 6, '#27C9A5');
        hand(secondAngle, 122, 2.5, '#F43F72', 24);

        ctx.fillStyle = '#17130F';
        ctx.beginPath();
        ctx.arc(0, 0, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#F2B84B';
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        const titleIn = ease((api.t - 0.25) / 0.6);
        const titleY = 526 + (1 - titleIn) * 12;
        ctx.globalAlpha = titleIn;
        ctx.fillStyle = '#F4EFE6';
        ctx.font = '64px DingTalk-JinBuTi';
        ctx.textAlign = 'left';

        const prefix = 'tick(';
        const prefixWidth = ctx.measureText(prefix).width;
        const numberWidth = ctx.measureText('00').width;
        const suffixWidth = ctx.measureText(')').width;
        const titleWidth = prefixWidth + numberWidth + suffixWidth;
        const titleX = (api.W - titleWidth) / 2;
        ctx.fillText(prefix, titleX, titleY);

        const second = 38 + Math.floor(api.t);
        const fraction = api.t - Math.floor(api.t);
        const roll = ease((fraction - 0.72) / 0.28);
        const numberX = titleX + prefixWidth + numberWidth / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(titleX + prefixWidth, titleY - 64, numberWidth, 82);
        ctx.clip();
        ctx.textAlign = 'center';
        ctx.fillText(String(second).padStart(2, '0'), numberX, titleY - roll * 72);
        ctx.fillText(String(second + 1).padStart(2, '0'), numberX, titleY + (1 - roll) * 72);
        ctx.restore();

        ctx.textAlign = 'left';
        ctx.fillText(')', titleX + prefixWidth + numberWidth, titleY);

        const copyIn = ease((api.t - 0.55) / 0.65);
        ctx.globalAlpha = copyIn;
        ctx.fillStyle = '#B9B0A2';
        ctx.font = '28px DingTalk-JinBuTi';
        ctx.textAlign = 'center';
        ctx.fillText('Preview and export call the same function', api.W / 2, 592 + (1 - copyIn) * 10);
        ctx.globalAlpha = 1;
        ctx.textAlign = 'left';
      `,
    },
  ],
};
