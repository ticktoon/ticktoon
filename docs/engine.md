# Ticktoon Engine Usage

**English** | [简体中文](engine.zh-CN.md)

This guide is for developers integrating Ticktoon directly into a browser application. The authoritative field types are [`src/protocol.ts`](../src/protocol.ts); implementation notes are in [Internals](internals.md).

## 1. Install and environment

```bash
npm install ticktoon
```

- Rendering and export run in the browser and require Canvas and WebCodecs. Chrome 120+ is the verified baseline.
- Building from the repository requires Node.js 20+.
- Three.js is not bundled into the main entry; the host injects it when using 3D layers.
- `ticktoon/compiler` is a Node-only multi-file compiler and diagnostics entry. It never enters the browser runtime.

## 2. Film model

A `Film` contains `width`, `height`, `fps`, `duration`, `code`, and optional `background`, `seed`, `cues`, `resources`, and `audio`.

There is no scene list, scene start, or scene-relative time. The film has one absolute frame coordinate:

```text
t = frame / fps
```

`code` is a **film factory body**, evaluated once after resident fonts are ready. It must declare:

```js
function tick(frame) {
  const t = api.t; // absolute film seconds
  // paint the current frame
}
```

Top-level constants, ordinary functions, and device handles are created once. `api.frame`, `api.t`, randomness, image/data/video reads, and `audio.sfx` are available only while a frame is running. Do not retain the previous frame time, a local beat progress, or accumulated simulation state.

## 3. Playback and seeking

```ts
import { Player } from 'ticktoon';

const player = new Player(film, { three });
await player.ready; // validate, prepare fonts, evaluate the factory once

document.body.append(player.canvas);

// Recommended: wait for missing images/data/video and retry the same frame
const drawMs = await player.render(216);
await player.renderAt(7.2);

// Low-level synchronous entry, once all required resources are resident
player.tick(216);

player.dispose();
```

`tick(frame)` is synchronous and returns void. On a cache miss it throws the internal `AssetPending` signal. `render()` awaits the load and retries; direct `tick()` callers must handle that themselves. Render requests are serialized in invocation order. The returned value is the successful synchronous draw time, excluding resource waits.

Use `frameAt(seconds)` and `secondsAt(frame)` for conversion. Frames must be integers in `[0, totalFrames - 1]`.

## 4. Resources

```ts
const film = {
  // ...
  resources: [
    { type: 'image', name: 'logo', src: '/assets/logo.png' },
    { type: 'data', name: 'map', src: '/assets/map.json' },
    { type: 'video', name: 'clip', src: '/assets/clip.mp4' },
  ],
};
```

Read them directly inside `tick`:

```js
const image = api.img('logo');
const bytes = api.data('map');
const videoFrame = api.video('clip', 3.5); // source-video time, not film time
```

- Images and data load on first use; fonts load before `ready` and stay resident.
- A miss never returns null or draws a fallback. `render()` waits and retries.
- `data` is always raw `Uint8Array`; the engine does not infer JSON, CSV, HDR, or GLB formats.
- Video shares decoders and decoded-frame caches by `(src, sourceTime)` across windows and layers.
- Images/data use a bounded LRU (2 GiB default, configurable with `maxBytes`). Video frames default to 512 MiB and accept `videoCacheBytes`.
- `player.resourceStats()` reports `bytes / peakBytes / hits / misses / evictions`.

## 5. Audio

`film.audio` is a flat list of audio-file events on the absolute timeline:

```ts
{ src: '/audio/voice.mp3', at: 0.5, duration: 12, role: 'narration' }
```

Export reads the corresponding blocks and mixes them.

Sound can also be authored in code as raw PCM. The engine ships no sounds and no presets: the film writes a mono `Float32Array` and triggers it inside `tick()`:

```ts
const hit = new Float32Array(48000 * 0.5);
// ...fill `hit` with your own synthesis...
audio.sfx('pcm', { data: hit, rate: 48000, gain: 0.3 });
```

`pcm` params: `data` (mono `Float32Array`), `rate` (default 48000), `gain`, `pan` (-1..1), `dur` (seconds, defaults to the buffer length), `loop` (repeat the buffer until `dur`). The engine resamples to 48 kHz, applies a 5 ms tail fade, schedules the event in the browser preview through `createPreviewAudioSink()` (from `ticktoon/io`, passed to `Player` as `audio`) and slices it into the export mix. Recordings and other sample assets belong to the project, not the engine: load them with `api.data()` or generate them in code. The engine detects the `audio.sfx(` call and makes export allocate the audio track. SFX from a failed frame attempt are buffered and committed only after that frame succeeds, so load-and-retry does not duplicate effects.

Audio is AAC-LC, 48 kHz, stereo, 128 kbps. fps must divide 48000 so every frame maps to an integer audio block.

## 6. MP4 export

```ts
import { exportFilm } from 'ticktoon/io';

const stream = await exportFilm(film, {
  quantizer: 20,
  resourceCacheBytes: 2 * 1024 ** 3,
  videoCacheBytes: 512 * 1024 ** 2,
  onProgress: (progress) => console.log(progress),
  onFrame: ({ frame, time, drawMs }) => console.log({ frame, time, drawMs }),
});

await stream.pipeTo(writable);
```

`writable` is a browser-provided `WritableStream`. See [`examples/src/main.ts`](../examples/src/main.ts) for a complete download implementation. Rendering starts when the stream is first read. Cancel, error, and completion all clean up players, decoders, temporary files, and encoders.

Other options include `bitrate`, `quantizer`, `videoCodec`, `three`, `onVideoEncoder`, `onAudioEncoder`, `onStorageBackend`, and `onStorageFallback`. MP4 uses `fastStart: 'reserve'`; temporary files prefer OPFS and fall back to paged memory.

## 7. Multi-file compilation and QA

`ticktoon/compiler` is Node-only. It bundles ordinary ESM files into one film factory body and emits a standard source map:

```ts
import { compileFilm, locateFilmError } from 'ticktoon/compiler';

const result = await compileFilm(files, {
  entry: 'tick.mjs',
  resources: film.resources,
  hostGlobals: ['TT', 'FONTS'],
});

if (!result.ok) {
  console.error(result.diagnostics);
} else {
  film.code = result.code;
  film.sourceMap = result.sourceMap;
}
```

The compiler checks syntax, unresolved identifiers, external npm imports, forbidden nondeterministic APIs, mutable module state, frame access at module scope, and literal resource references. `locateFilmError(sourceMap, error)` maps a generated `new Function` stack frame back to the original file and line.

## 8. Three.js

With a host-injected `three` module, film code can use `api.THREE`, `api.renderer`, and `api.three(key, options)`. The WebGLRenderer is created lazily on the first `api.three()`, `api.model()`, or `api.renderer` access. For a standard GLB, use the one-line `api.model('city.glb', options)`: the engine owns the default layer, loading/parsing, drawing, and group LRU; no `layer` argument is required. Single-clip animation follows absolute film time:

```js
api.model('hero.glb', {
  animation: 'walk', // clip name or index
  start: 2,          // start time on the global film timeline
  offset: 0,
  speed: 1,
  loop: true,
})
```

The engine calls `mixer.setTime()` each frame rather than accumulating `deltaTime`, so seeks, same-frame retries, and LRU rebuilds restore the same pose. The first version supports one clip only, without blending, IK, or an animation state machine. GLB parsing uses an injected `THREE.GLTFLoader` by default and accepts a custom `modelParser`. All 3D layers share one WebGLRenderer and composite through viewport/scissor rectangles.

Renderer tone mapping, shadows, and pixel ratio are film-wide settings. Layers, cameras, geometry, and materials must not retain a previous-frame pose; positions, rotations, uniforms, and camera parameters are recomputed from absolute time.

## 9. Further reading

- [Internals](internals.md)
- [中文引擎文档](engine.zh-CN.md)
- [Protocol types `protocol.ts`](../src/protocol.ts)
- [Showcase film](../examples/src/film.ts)
