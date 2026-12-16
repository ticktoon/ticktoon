import assert from 'node:assert/strict';
import { validateFilm } from '../dist/runtime/validate.js';
import { CodeFilm } from '../dist/film/code-film.js';
import { Player } from '../dist/player.js';
import { AssetStream } from '../dist/runtime/asset-stream.js';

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

const seen = [];
const events = [];
globalThis.__setups = 0;
globalThis.__seen = seen;

const film = validateFilm({
  width: 100,
  height: 50,
  fps: 30,
  duration: 1,
  code: `
    globalThis.__setups += 1;
    const box = { v: 7 };
    function tick(frame) {
      const r1 = api.random();
      const r2 = api.random();
      globalThis.__seen.push([frame, api.t, r1, r2, box.v]);
      audio.sfx('tick', { frame });
    }
  `,
});

const code = new CodeFilm(film, {
  canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
  audio: { beginBlock(frame) { events.push(['block', { frame }]); }, sfx(type, params) { events.push([type, params]); } },
});

await code.prepare();
assert.equal(film.totalFrames, 30);
assert.equal(globalThis.__setups, 1, 'factory must evaluate once during prepare');

code.tick(0);
code.tick(10);
code.tick(29);
assert.equal(globalThis.__setups, 1, 'ticks must not re-evaluate top-level declarations');

const again = [];
globalThis.__seen = again;
code.tick(10);
assert.deepEqual(again[0], seen[1], 'the same frame must produce the same values');
assert.equal(seen[0][2], seen[1][2], 'api.random must be stable across frames');
assert.notEqual(seen[0][2], seen[0][3], 'each api.random() call must give a different value');
assert.deepEqual(events.map(([name, value]) => [name, value?.frame]), [
  ['block', 0], ['tick', 0],
  ['block', 10], ['tick', 10],
  ['block', 29], ['tick', 29],
  ['block', 10], ['tick', 10],
]);

assert.throws(() => code.tick(30), /outside \[0, 29\]/);
assert.throws(() => code.tick(1.5), /integer/);
code.dispose();

const earlyTime = validateFilm({
  width: 100,
  height: 50,
  duration: 1,
  code: `const t = api.t; function tick(frame) {}`,
});
const early = new CodeFilm(earlyTime, {
  canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
});
await assert.rejects(early.prepare(), /api\.frame and api\.t are only available inside tick/);
early.dispose();

const loads = [];
const committedSfx = [];
const blockAttempts = [];
const resourcePlayer = new Player({
  width: 100,
  height: 50,
  duration: 1,
  resources: [
    { type: 'data', name: 'a', src: 'a.bin' },
    { type: 'data', name: 'b', src: 'b.bin' },
  ],
  code: `
    function tick(frame) {
      audio.sfx('tick', { frame });
      if (frame === 0) api.data('a');
      if (frame === 1) api.data('b');
      if (frame === 2) api.data('a');
    }
  `,
}, {
  canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
  maxBytes: 8,
  dataLoader: async (resource) => {
    loads.push(resource.name);
    return new Uint8Array(6);
  },
  audio: {
    beginBlock(frame) { blockAttempts.push(frame); },
    sfx(type, params) { committedSfx.push([type, params.frame]); },
  },
});
await resourcePlayer.ready;
assert.deepEqual(loads, [], 'data must not load during prepare');
await resourcePlayer.render(0);
await resourcePlayer.render(1);
await resourcePlayer.render(2);
assert.deepEqual(loads, ['a', 'b', 'a'], 'evicted data must reload on demand');
assert.deepEqual(committedSfx, [['tick', 0], ['tick', 1], ['tick', 2]], 'failed attempts must not commit SFX');
assert.equal(blockAttempts.length, 6, 'each miss and successful attempt starts a block');
const stats = resourcePlayer.resourceStats();
assert.equal(stats.misses, 3);
assert.equal(stats.hits, 3);
assert.equal(stats.evictions, 2);
assert.equal(stats.peakBytes, 12);
assert.equal(stats.bytes, 6);
resourcePlayer.dispose();

const videoLoads = [];
const readyVideoTimes = new Set();
const videoPlayer = new Player({
  width: 100,
  height: 50,
  duration: 1,
  resources: [
    { type: 'video', name: 'a', src: 'clip.mp4' },
    { type: 'video', name: 'b', src: 'clip.mp4' },
  ],
  code: `function tick(frame) {
    api.video('a', 1.25);
    api.video('b', 1.25);
  }`,
}, {
  canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
  videoProvider: {
    frame(src, timeUs) {
      assert.equal(src, 'clip.mp4');
      return readyVideoTimes.has(timeUs) ? {} : null;
    },
    async load(src, timeUs) {
      videoLoads.push([src, timeUs]);
      readyVideoTimes.add(timeUs);
    },
  },
});
await videoPlayer.ready;
await videoPlayer.render(0);
assert.deepEqual(videoLoads, [['clip.mp4', 1_250_000]], 'two names for one src share a decoded source time');
videoPlayer.dispose();

assert.throws(() => validateFilm({
  width: 100,
  height: 50,
  duration: 1,
  resources: [{ type: 'video', name: 'a', src: 'clip.mp4', start: 2 }],
  code: 'function tick(frame) {}',
}), /resource\.start was removed/);

const extendedType = validateFilm({
  width: 100,
  height: 50,
  duration: 1,
  resources: [{ type: 'host-future-kind', name: 'future', src: 'future.bin' }],
  code: 'function tick(frame) {}',
});
assert.equal(extendedType.resources[0].type, 'host-future-kind', 'extension resource types are declarations, not protocol errors');
assert.throws(() => validateFilm({
  width: 100,
  height: 50,
  duration: 1,
  resources: [{ type: '', name: 'future', src: 'future.bin' }],
  code: 'function tick(frame) {}',
}), /resource\.type/);

const wrongKindPlayer = new Player({
  width: 100,
  height: 50,
  duration: 1,
  resources: [{ type: 'data', name: 'logo', src: 'logo.bin' }],
  code: `function tick(frame) { api.image('logo'); }`,
}, { canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }) });
await wrongKindPlayer.ready;
await assert.rejects(wrongKindPlayer.render(0), /Resource "logo" is not a image/, 'a consumer still checks the kind it needs');
wrongKindPlayer.dispose();

globalThis.Image = class FakeImage {
  set src(value) {
    this._src = value;
    this.naturalWidth = 4;
    this.naturalHeight = 4;
    queueMicrotask(() => this.onload?.());
  }
  get src() { return this._src; }
};
const imagePlayer = new Player({
  width: 100,
  height: 50,
  duration: 1,
  resources: [{ type: 'image', name: 'logo', src: 'logo.png' }],
  code: `function tick(frame) { ctx.drawImage(api.image('logo'), 0, 0); }`,
}, { canvasFactory: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }) });
await imagePlayer.ready;
await imagePlayer.render(0);
assert.equal(imagePlayer.resourceStats().hits, 1, 'default image loader must set src and resolve');
imagePlayer.dispose();
delete globalThis.Image;

const groupBuilds = { a: 0, b: 0, c: 0 };
const groupDisposals = [];
const groupStream = new AssetStream({
  highWaterBytes: 20,
  lowWaterBytes: 12,
  groups: ['a', 'b', 'c'].map((id) => ({
    id,
    bytes: 10,
    build: () => { groupBuilds[id] += 1; return { id }; },
    dispose: () => { groupDisposals.push(id); },
  })),
});
async function useGroup(id) {
  for (;;) {
    try {
      groupStream.use(id);
      return;
    } catch (error) {
      if (error?.name !== 'AssetPending') throw error;
      await error.ready;
    }
  }
}
await useGroup('a'); groupStream.endFrame();
await useGroup('b'); groupStream.endFrame();
assert.equal(groupStream.stats().bytes, 20);
await useGroup('c'); groupStream.endFrame();
let groupStats = groupStream.stats();
assert.equal(groupStats.bytes, 10);
assert.equal(groupStats.evictions, 2);
assert.deepEqual(groupDisposals.sort(), ['a', 'b']);
await useGroup('a'); groupStream.endFrame();
groupStats = groupStream.stats();
assert.equal(groupBuilds.a, 2);
assert.equal(groupStats.builds, 4);
assert.equal(groupStats.peakBytes, 30);
groupStream.dispose();

class FakeScene {
  constructor() { this.children = []; }
  add(object) { this.children.push(object); }
  remove(object) { this.children = this.children.filter((child) => child !== object); }
  traverse(callback) { for (const child of this.children) callback(child); }
}
class FakeCamera {
  constructor() { this.position = { set() {} }; }
  lookAt() {}
  updateProjectionMatrix() {}
}
class FakeRenderer {
  constructor() { this.domElement = { width: 100, height: 50 }; }
  setPixelRatio() {} setSize() {} setViewport() {} setScissor() {} setScissorTest() {}
  setClearColor() {} render() {} compile() {} dispose() {} forceContextLoss() {}
}
class FakeMixer {
  static last = null;
  constructor() { this.time = null; FakeMixer.last = this; }
  stopAllAction() {}
  clipAction() {
    return { reset() {}, setLoop() {}, play() {}, clampWhenFinished: false };
  }
  setTime(time) { this.time = time; return this; }
}
const fakeThree = {
  Scene: FakeScene,
  PerspectiveCamera: FakeCamera,
  WebGLRenderer: FakeRenderer,
  Color: class {},
  AnimationMixer: FakeMixer,
  LoopRepeat: 2200,
  LoopOnce: 2201,
  HemisphereLight: class { constructor() { this.position = { set() {} }; } },
  DirectionalLight: class { constructor() { this.position = { set() {} }; } },
};
const modelCanvas = { width: 100, height: 50 };
const modelCtx = makeCtx(modelCanvas);
modelCanvas.getContext = () => modelCtx;
let modelParses = 0;
const modelPlayer = new Player({
  width: 100,
  height: 50,
  duration: 10,
  code: `function tick(frame) {
    api.model('city.glb', { animation: 'walk', start: 2, offset: 0.5 });
  }`,
}, {
  three: fakeThree,
  canvasFactory: () => modelCanvas,
  dataLoader: async () => new Uint8Array([1, 2, 3]),
  modelParser: async () => {
    modelParses += 1;
    return {
      root: {
        position: { set() {} },
        rotation: { set() {} },
        scale: { set() {}, setScalar() {} },
        traverse() {},
      },
      animations: [{ name: 'walk', duration: 2 }],
    };
  },
});
await modelPlayer.ready;
await modelPlayer.render(0);
assert.equal(FakeMixer.last.time, 0);
await modelPlayer.render(90);
assert.equal(FakeMixer.last.time, 1.5);
await modelPlayer.render(90);
assert.equal(FakeMixer.last.time, 1.5);
assert.equal(modelParses, 1);
assert.equal(modelPlayer.assetStats().builds, 1);
modelPlayer.dispose();

console.log('smoke ok: factory once, global frame api, deterministic repeat, audio retry rollback, raw/video LRU, group rebuild, one-line model loading, bounds and scope guard');
