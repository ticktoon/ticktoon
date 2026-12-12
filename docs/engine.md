# Ticktoon Engine Usage

**English** | [简体中文](engine.zh-CN.md)

This guide is for developers integrating Ticktoon into a browser application. It covers installation, frame rendering, MP4 export, and preview integration. For complete field definitions, see the [content protocol](spec/v1.0.md); architecture and implementation details are in [Internals](internals.md).

## 1. Install and environment

```bash
npm install ticktoon
```

- Rendering and export run in the browser and require Canvas and WebCodecs. Chrome 120+ is the verified baseline.
- Building from the repository requires Node.js 20+.
- Three.js is not bundled into the main entry; the host injects it only for scenes that use 3D layers.

If you want the complete AI video workflow with voice-over, captions, and review instead of integrating the engine yourself, use [`ticktoon-skill`](https://github.com/ticktoon/ticktoon-skill).

## 2. Run the examples

[`examples`](../examples/) is a standalone example package with a complete composition, playback, frame stepping, timeline scrubbing, and browser-side MP4 export.

```bash
# Build dist at the repository root
git clone https://github.com/ticktoon/ticktoon.git
cd ticktoon
npm install
npm run build

# Start the example
cd examples
npm install
npm run dev
```

Open `http://localhost:5180`. Key files:

- `examples/src/scenes.ts`: composition, scene code, image and font resources.
- `examples/src/main.ts`: complete use of `CanvasCompositor`, playback controls, and `exportComposition`.

## 3. Composition model

A composition has top-level `width`, `height`, `fps`, `duration`, `scenes`, and optional `audio`.

- `scenes` are ordered, contiguous, full-frame scenes. Each scene uses scene-relative time, and durations must sum to the total composition duration.
- `audio` is a flat event list on the absolute timeline rather than being split by scene.
- Images, fonts, video frames, and raw data files are declared through each scene's `resources` and read synchronously inside the frame function. Data arrives as bytes; the engine never parses it.
- Captions, titles, and other overlays are compiled into the scene by the upper layer; they are not additional runtime tracks or layer types.

See [Protocol v1.0](spec/v1.0.md) for complete types, resource fields, and preview protocol.

## 4. Render individual frames

```ts
import { CanvasCompositor } from 'ticktoon';

const compositor = new CanvasCompositor(composition);
await compositor.ready; // Validate and preload scene resources

document.body.append(compositor.canvas);
const frame = compositor.tick(3.25); // Synchronously draw the frame at 3.25 seconds

// When preview is no longer needed:
compositor.dispose();
```

Notes:

- Always await `compositor.ready` before calling `tick(t)`.
- Every `tick(t)` redraws the same Canvas. The return value is that Canvas; copy it if you need to retain a historical frame.
- `t` is absolute composition time, not scene-relative time.
- See [`CanvasCompositorOptions`](../src/compositor/canvas-compositor.ts) for Three injection, video frame sources, render scale, and canvas-factory options.

## 5. Export MP4

```ts
import { exportComposition } from 'ticktoon/io';

const stream = await exportComposition(composition, {
  quantizer: 20,
  onProgress: (progress) => console.log(progress),
});

// stream is ReadableStream<Uint8Array>; the host supplies writable:
await stream.pipeTo(writable);
```

`writable` is a Web `WritableStream` supplied by the browser host, such as a file-save, upload, or another output destination. See [`examples/src/main.ts`](../examples/src/main.ts) for a complete browser download implementation.

`exportComposition()` creates an independent export session and returns an MP4 byte stream. Frame rendering starts when the stream is first pulled. Completion, cancellation, and errors all enter cleanup paths. See [`ExportOptions`](../src/io/export.ts) for every option.

## 6. Encoding, storage, and diagnostics

Common export options:

- `quantizer`: defaults to `20`, prioritizing quality while bitrate varies with visual complexity.
- `bitrate`: with `bitrate` alone, selects bitrate-oriented encoding; when both `quantizer` and `bitrate` are supplied, bitrate is only the fallback if QP is unavailable.
- `quantizer: null`: forces automatic bitrate mode.
- `videoCodec`: accepts a complete codec string; HEVC, VP9, and AV1 support depends on the browser.
- `onProgress`: export progress.
- `onFrame`: current time and per-frame draw duration.
- `onVideoEncoder` / `onAudioEncoder`: actual video and audio encoding backends.
- `onStorageBackend` / `onStorageFallback`: temporary storage backend and fallback reason.

Audio is always AAC-LC at 48 kHz, stereo, 128 kbps. If native `AudioEncoder` is unavailable, the WASM encoding backend is loaded on demand. Export never invokes an external FFmpeg CLI or performs post-export transcoding.

MP4 uses `fastStart: 'reserve'` and temporary files go to OPFS first, with paged memory as a fallback. Quota and unknown I/O errors fail the export instead of silently consuming more memory. The composition is validated before export; invalid input fails directly.

See [Internals](internals.md) for encoding parameters, OPFS, cleanup policy, and internal module design.

## 7. Write scene code

Scene code draws through `ctx`, reads scene-relative time from `api.t`, and reads declared resources by name:

- `api.img(name)` — a decoded image.
- `api.video(name)` — the decoded frame of a video resource at the current scene time.
- `api.data(name)` — raw `Uint8Array`. The engine does not decode, parse or guess: a GLB, an HDR, a CSV and a JSON all arrive the same way. Turning bytes into something usable is the scene's own business, e.g. `new TextDecoder().decode(api.data('map'))`.

Core constraints:

- Derive all visual state from time; do not use `Date.now()`, autonomous animation loops, or mutable cross-frame history.
- Use seeded `api.rng()` for random effects rather than an unseeded random source inside a frame.
- Do not initiate network requests, play audio, or return a Promise from `tick()`.
- For 3D scenes, declare `needs: ['three']` and create layers through `api.three()`. See [Scene Authoring](scene.md) for injection and usage.

### 3D and the renderer

A scene that declares `needs: ['three']` receives `api.THREE` — the Three core namespace, without addons — and `api.three(options)` to build a layer that composites into the same frame. It also receives `api.renderer`, the composition's single `WebGLRenderer`.

That renderer is shared: one instance serves every 3D layer and every scene, so `toneMapping`, `toneMappingExposure`, `shadowMap.enabled`, `setPixelRatio` and similar assignments remain in effect for everything drawn afterwards. Treat them as composition-wide settings rather than per-scene state, and read `api.renderer.info` when you want to know what a scene actually costs. `api.renderer` is `undefined` when the scene does not declare `needs: ['three']`.

### Assets made in Blender

A model built in Blender exports as `.glb`, a binary container: declare it with `type: 'data'`, read it with `api.data()`, and parse it during setup. Textures are easier as separate `image` resources — they are reused across scenes and skip a second decode path. The engine only carries bytes; turning a mesh into geometry is scene code.

## 8. Integrate preview and review

The preview UI lives in `preview/`, is built into the package, and is hosted by the upper-layer application. Preview and export share the compositor and `tick(t)`, but preview is read-only and never writes back to the composition or scene code.

The panel provides queries such as `capture(t?)` and `clipsAt(t)`; pen annotations, hit-testing, and change requests belong to the upper layer. See [Protocol section 9](spec/v1.0.md#9-rendering-and-preview) for host integration, messages, and a minimal example.

## 9. Further reading

- [Scene Authoring](scene.md): execution model, coordinates, randomness, cues, Three.js, live footage, and a self-check list.
- [Protocol v1.0](spec/v1.0.md): authoritative contract for composition, scene resources, and preview integration.
- [Internals](internals.md): architecture evolution, resource caching, WebGL, media I/O, encoding, and storage details.
