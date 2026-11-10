# Inside Ticktoon

**English** | [简体中文](engine.zh-CN.md)

## 1. Introduction

Ticktoon is a video rendering engine for AI authoring, with three core principles:

- **Lightweight** — no FFmpeg or platform binaries; a browser is sufficient.
- **Focused** — the engine turns a time into a frame. Style packages, voice-over, and production workflows live above it; the preview Studio is a viewer over the same protocol (section 8).
- **Direct** — each frame is rendered once and passed to the encoder without screenshots, process hops, or intermediate transcoding.

## 2. Background: three architecture stages

- **1.0: a manual video editor.** A multi-track editor with reusable projects and manual editing, designed for people rather than Agents. A draggable timeline was convenient for editing but poorly suited to AI-authored visual composition.
- **2.0: templates and an Agent workflow.** AI could compose components rather than only fill values. Spatial and temporal constraints across tracks remained difficult, and every new visual style required a new template.
- **3.0: an AI-oriented rendering engine.** The track and clip model collapsed into an ordered scene sequence. AI writes deterministic scene code directly; orchestration, styles, and templates move to the Skill layer.

The direction is to replace human-centric editing primitives with code-authored visuals and deterministic frame output.

## 3. Repository layout

```text
ticktoon/
├── src/            Engine source
│   ├── clip/       Scene frame lifecycle, Canvas scene, and Three layers
│   ├── compositor/ Scene sequencing and the shared WebGLRenderer
│   ├── runtime/    Validation, resource cache, deterministic utilities
│   ├── io/         Export and media I/O; codecs are isolated here
│   ├── protocol.ts Protocol types
│   └── index.ts    Package entry
├── preview/        Preview and review UI, built into the package
├── examples/       Standalone example package
├── assets/         Logo, demo video, and fonts
├── scripts/        Build scripts
└── docs/           Guides and protocol specifications
```

Further references:

- [Protocol specification](spec/v1.0.md) — composition, scene API, and preview integration.
- [Scene authoring](scene.md) — execution model, coordinates, randomness, and patterns that break reproducible export.

## 4. Relationship to other tools

Remotion, HyperFrames, and Ticktoon support different authoring models and workflows. This table describes architecture rather than ranking products; implementations evolve, so consult each project's current documentation.

| | Remotion | HyperFrames | Ticktoon |
|---|---|---|---|
| Scene model | React component tree | HTML + CSS | Canvas scene code |
| Primary preview | Player and React runtime | Studio | The same `tick(t)` used for export |
| Export path | Headless Chromium frame capture + FFmpeg by default; browser WebCodecs available since 4.0.491 | Headless Chromium frame capture + FFmpeg | The same `tick(t)` + WebCodecs |
| OS-specific external artifacts | A compositor package per architecture | FFmpeg binary | None |

Remotion and Ticktoon can both use WebCodecs with different scene inputs: Remotion renders a React/DOM scene model, while Ticktoon produces Canvas pixels. Using one `tick(t)` for preview and export reduces opportunities for rendering divergence within Ticktoon's Canvas scene contract.

## 5. Model: scenes and audio

| Structure | Ordering | Rule |
|---|---|---|
| `scenes` | Ordered, contiguous | Each scene draws the full frame from scene-relative time; durations must sum to the composition duration |
| `audio` | Unordered | Flat event list on an absolute timeline; overlaps sum in the mixer |

There is no track. A track exists to express stacking, and neither side has any: the picture is one sequence where later paint covers earlier paint, and the sound is one sum. Titles, captions, stickers, and other overlays are compiled into the scene that shows them rather than becoming runtime layer types.

Scenes carry no absolute start. The compositor accumulates starts from the array order, so editing one scene's duration cannot leave a gap or an overlap anywhere else.

External footage is a scene resource, not a timeline object. A scene declares `{ type: 'video', name, src, start }`, and `api.video(name)` returns the current frame as a `CanvasImageSource`; the scene decides position, crop, mask, and 3D texturing. The host still decodes asynchronously and publishes the frame before `tick`, and video remains silent, so sound belongs in the audio list.

Audio is deliberately not a resource. A resource is something scene code reads synchronously inside `tick`, and no frame reads audio. The mixer needs a composition-wide view for ducking and limiting, which a per-scene declaration cannot provide. The same reasoning keeps video in: a scene does read its frames.

Resource loading is lazy and cached. Only the opening scene is prepared before the first frame, later scenes load when reached, and a host may prefetch the next scene during playback. The cache is keyed by source and never evicts during a session, so a scene revisited by scrubbing costs nothing while memory stays bounded by composition size rather than playback position.

## 6. Rendering

### Canvas 2D

Canvas is the default code renderer. Scene code receives a Canvas context and draws solely from the current `api.t`. Charts, text, transitions, and infographics all use this path.

The whole sequence shares one scene canvas. Determinism requires a full repaint every frame, and the compositor copies the result into the output canvas inside the same `tick`, so a scene has no reason to own a canvas of its own. At 1920×1080 with the export host's 2× render scale, one surface is about 33 MB; twenty per-scene surfaces would start at 660 MB, while a shared one is a single allocation on top of the output canvas and the WebGL context.

### Three.js on demand

Three is not bundled into the main engine entry. A host injects it only for scenes that declare `needs: ['three']`. A 3D region is a layer inside a Canvas scene: `api.three({ rect })` runs once in setup and returns a scene, a camera whose aspect comes from the rect, and a `draw(ctx)` that composites the result at that rect in paint order.

There is no renderer choice at scene level. A scene that needs 3D is still a Canvas scene, and the 3D parts are elements of it. Mixing 2D with 3D needs no extra track and no cross-track geometry bookkeeping — only a call order.

A new renderer must justify capabilities that the existing paths cannot provide. Canvas handles ordinary 2D, while Three covers GL scenes, custom materials, shaders, and direct WebGL access. A future WebGPU path should enter through Three rather than adding a parallel abstraction.

Use Canvas for modest numbers of sprites and icons. Use Three `Points` for larger particle systems, and shaders for complex effects. Three is not primarily intended to make scenes photorealistic; orthographic cameras and shaders also suit graphic effects such as glow and glitch.

### WebGL context ownership

Browsers limit the number of live WebGL contexts. A composition therefore owns one shared `WebGLRenderer`, and every 3D layer renders into it through viewport and scissor. Layers own only their scenes, cameras, and resources. Disposal releases layer resources first, then the renderer, forcing context loss. Scene code cannot access the renderer instance, preventing cross-scene renderer mutation.

### Scene contract

- **Time-driven:** all visual state derives from `api.t`; wall-clock timers and autonomous render loops are prohibited.
- **Reproducible randomness:** use seeded `api.rng()` rather than an unseeded random source. The generator restarts from the scene seed on every frame, so values are fixed per entity and motion must come from `api.t`.
- **Declared resources:** images, fonts, and video frames are declared in scene `resources` and resolvable synchronously by name. Scene code never manages load races. Failures identify the scene and resource; disposal releases images and font registrations.

### SDK: render individual frames

```ts
import { CanvasCompositor } from 'ticktoon';

const compositor = new CanvasCompositor(composition);
await compositor.ready;                 // Validate and preload scene resources
document.body.append(compositor.canvas);
compositor.tick(3.25);                  // Draw the requested frame synchronously

// When the preview is no longer needed:
compositor.dispose();
```

The constructor validates the composition and starts resource loading. Always await `ready` before calling `tick(t)`. Every tick redraws the same `compositor.canvas`; copy the frame if it must be retained. See [`CanvasCompositorOptions`](../src/compositor/canvas-compositor.ts) for Three injection, video frame sources, render scale, and canvas-factory options.

## 7. Export

Export runs in the browser: WebCodecs encodes and Mediabunny muxes MP4. No external FFmpeg process or post-export transcode is involved. The frames seen in preview use the same composition path as the frames sent to the encoder.

### SDK: export MP4

```ts
import { exportComposition } from 'ticktoon/io';

const stream = await exportComposition(composition, {
  quantizer: 20,
  onProgress: (progress) => console.log(progress),
});

// stream is ReadableStream<Uint8Array>; the host supplies writable:
await stream.pipeTo(writable);
```

`exportComposition()` creates an independent export session and returns an MP4 byte stream. Frame rendering starts when the stream is first pulled. Completion, cancellation, and errors all enter their cleanup paths. See [`ExportOptions`](../src/io/export.ts) for bitrate, quantizer, codec, Three injection, and diagnostic callbacks.

### I/O boundary and export session

Only `src/io/` may use browser codecs, codec implementations, muxers, or media decoders. The exporter creates its own compositor, asynchronously decodes active video frames before synchronous `tick(t)`, composites scenes in order, mixes PCM by absolute time, and awaits Mediabunny encoding and write backpressure. Preview uses browser media elements for wall-clock synchronization; export uses deterministic media sources, not a second timeline.

Internal modules under `src/io/media/` separate MP4 demuxing and video decoding, audio PCM reads, multi-source mixing, MP4 encoding and sequential output, and OPFS/paged-memory temporary files. Mediabunny owns codec queues, keyframes, packet ordering, and muxing. Both storage backends accept positioned writes and produce sequential 1 MiB output reads without constructing a complete contiguous MP4 `ArrayBuffer`.

Scene image and font loading hooks remain injectable in `runtime/resources.ts`, but scene code cannot initiate network requests or play audio while evaluating a frame.

### Encoding foundation: Mediabunny

Mediabunny is a TypeScript/WASM media library built on WebCodecs. Ticktoon supplies composited frames and mixed PCM; Mediabunny handles codec configuration, packets, moov, and MP4 muxing. This preserves the engine's browser-only, platform-binary-free design.

AVC is the default video codec. Profile and level are negotiated rather than hard-coded, reducing the chance of selecting a limited Baseline configuration. A complete codec string can be supplied when explicit control is required; HEVC, VP9, and AV1 are supported when the browser supports them.

### Quality-oriented encoding by default

The default quantizer is 20, allowing bitrate to vary with visual complexity. Static content uses fewer bits while motion and detailed text can receive more. WebCodecs QP is not equivalent to x264 CRF.

An explicit `bitrate` alone selects size-oriented encoding. With both `quantizer` and `bitrate`, bitrate is only the fallback when QP is unavailable. `quantizer: null` forces automatic bitrate mode, and `videoCodec` supplies a complete codec string. Fallback bitrate is `max(1 Mbps, round(width * height * fps * 0.1))`; it is not a QP-mode size cap. `onVideoEncoder` reports the actual encoding path.

### Audio: always AAC-LC

Audio is always AAC-LC at 48 kHz, stereo, 128 kbps. The engine verifies the exact native `AudioEncoder` configuration first. If unavailable, it dynamically loads the FFmpeg/libavcodec WASM encoder from `@mediabunny/aac-encoder` and verifies encodability before rendering. `onAudioEncoder` distinguishes native and WASM backends, and the native path does not load the WASM chunk.

Export never falls back to Opus and never invokes an external FFmpeg CLI or post-export transcode. The encoder backend may change; the output codec remains AAC-LC.

### Container and temporary storage

MP4 uses `fastStart: 'reserve'` and writes primarily to OPFS. Only a missing API, explicit lack of support, or a security/permission restriction selects the 1 MiB paged-memory backend. Quota and unknown I/O errors fail the export rather than silently increasing memory use. `onStorageBackend` reports the selected backend, and `onStorageFallback` distinguishes `api-missing / unsupported / security-restricted`. Memory fallback provides functional compatibility, not a large-video memory guarantee.

Once per page, idle best-effort cleanup removes only Ticktoon-owned OPFS files with valid timestamps older than 24 hours. It does not block export or touch fresh, foreign, or unknown-timestamp entries. Completion, cancellation, and errors still explicitly clean input staging, output files, decoders, and canvases immediately.

### Observability

Export callbacks report progress, per-frame draw time, video encoder information, audio backend, storage backend, and fallback reason. `frame-diagnostics.ts` also provides opt-in raw-pixel hashes and persistent captures; these are not part of default delivery.

The exporter validates the composition before rendering and fails invalid input rather than producing a damaged video silently.

## 8. Preview and review

Preview is an engine capability. Its source is in `preview/`, built into `dist/`, and hosted by the upper-layer Skill. Preview and export share the compositor and `tick(t)`; there is no second rendering path.

Preview is read-only and never writes back to the composition or scene code. The panel provides `capture(t?)` and `clipsAt(t)` queries. Pen annotations, hit-testing policy, and change requests belong to the Skill. After authoring input is edited and recompiled, preview reloads and retains the playback position. See [specification section 9](spec/v1.0.md#9-rendering-and-preview) for the complete integration protocol and example.

## 9. Upper layer: ticktoon-skill

The engine answers one question: what should the frame at time `t` look like? Style packages, TTS, word-level captions, and complete production workflows live in the sibling `ticktoon-skill` package. It compiles AI-authored input into a protocol composition, weaves global captions into scenes, hosts preview, and drives export.

This keeps the engine focused on rendering, export, and the preview protocol while business workflows remain above it.
