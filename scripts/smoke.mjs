import { validateFilm } from '../dist/runtime/validate.js';
import { CodeFilm } from '../dist/film/code-film.js';

const noop = () => {};
function makeCtx() {
  const base = {
    canvas: null,
    setTransform: noop, save: noop, restore: noop, fillRect: noop, clearRect: noop,
    beginPath: noop, arc: noop, fill: noop, stroke: noop, moveTo: noop, lineTo: noop,
    fillText: noop, drawImage: noop, translate: noop, rotate: noop, scale: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  return new Proxy(base, {
    get: (t, k) => t[k] ?? noop,
    set: (t, k, v) => { t[k] = v; return true; },
  });
}

let setups = 0;
const seen = [];
const events = [];

const film = validateFilm({
  width: 100,
  height: 50,
  fps: 30,
  duration: 1,
  code: `
    const box = api.cache('box', () => { globalThis.__setups += 1; return { v: 7 }; });
    globalThis.__seen.push([api.frame, api.t, api.rng('a')(), box.v]);
    audio.sfx('tick', { frame: api.frame });
    // history guard: reading a previous frame must be impossible here
  `,
});
globalThis.__setups = 0;
globalThis.__seen = seen;

const code = new CodeFilm(film, {
  canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
  audio: { beginBlock(frame) { events.push(['block', frame]); }, sfx(type, params) { events.push([type, params]); } },
});

await code.prepare();
console.log('totalFrames', film.totalFrames);

code.tick(0);
code.tick(10);
code.tick(29);

console.log('setups (must be 1):', globalThis.__setups);
console.log('samples', JSON.stringify(seen));
console.log('events', JSON.stringify(events));

const again = [];
globalThis.__seen = again;
code.tick(10);
console.log('determinism at frame 10:', JSON.stringify(again[0]) === JSON.stringify(seen[1]));

try { code.tick(30); console.log('FAIL: frame 30 accepted'); } catch (e) { console.log('bounds ok:', e.message.slice(0, 60)); }
try { code.tick(1.5); console.log('FAIL: fractional frame accepted'); } catch (e) { console.log('integer ok:', e.message.slice(0, 60)); }
code.dispose();
