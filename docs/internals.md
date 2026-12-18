# Ticktoon Internals

**English** | [简体中文](internals.zh-CN.md)

**Audience:** Ticktoon maintainers and contributors. Film authors do not need this document — the authoring contract is [`AGENTS.md`](AGENTS.md), shipped with the engine rather than copied into each project.

This document describes the current 3.0 implementation. Usage is in [Engine Usage](engine.md), and [`dist/protocol.d.ts`](../dist/protocol.d.ts) is the authoritative type source.

## 1. Core boundary

The runtime has one film execution unit:

```text
FilmContext + tick(frame) → one Canvas frame + one audio block
```

Source code may be split into files and many helper functions, but that is upstream source organization. Compilation still produces one factory body. The engine knows nothing about scenes, module dependencies, file routing, or beat lifecycles.

Three time coordinates remain distinct:

- `frame`: the integer frame index and audio-block index;
- `t = frame / fps`: absolute film seconds;
- `sourceTime`: time in a source asset such as a video, passed explicitly and never implicitly offset by film time.

## 2. Layout

```text
src/
  protocol.ts              Film / Resource / Audio types
  runtime/validate.ts      3.0 validation and defaults
  film/code-film.ts        factory instantiation, synchronous tick, frame API, SFX buffering
  player.ts                public Player, async render scheduling and retry serialization
  runtime/resource-pool.ts image/data byte LRU
  runtime/resources.ts     name-to-src mapping and on-demand reads
  runtime/video-frames.ts  video provider interface
  io/media/                MP4 decoding, video bitmap LRU, audio and encoders
  io/export.ts             browser MP4 export loop
  compiler/                Node-only TypeScript bundling, QA and source-map lookup
workbench/                 project workbench page and build entry
homepage/                  static product site and demo media
showcases/                 runnable showcase films
templates/                 shared scaffold + starter/intro overlays
```

## 3. Execution

`CodeFilm` compiles the factory during construction. `prepare()` loads fonts and evaluates the factory once to obtain `tick(frame)`. Therefore:

- top-level constants and helpers are not rebuilt every frame;
- there is no per-scene setup/dispose;
- `api.frame/t/random/img/data/video` resolve the current frame and throw when read during factory evaluation;
- the engine still clears the canvas, applies the background, and restores Canvas state;
- `tick` returns void and paints into `Player.canvas`.

A returned Promise is an error. All asynchronous work belongs to resource loading, video decoding, or the waits performed by `Player.render()`.

## 4. Resources and retry

The image/data `ResourcePool` keys entries by `kind:src`:

- fonts stay resident;
- images and data load on first use;
- `maxBytes` is a soft budget and one oversized entry may exceed it;
- LRU trimming runs only after a complete frame is drawn;
- eviction only drops the pool's strong reference and does not close an ImageBitmap that may still back a Three texture; final `dispose()` closes values still cached;
- `stats()` reports hits, misses, evictions, current bytes, and peak bytes.

A synchronous tick throws `AssetPending` on a miss. `Player.renderWithRetry()` waits outside tick and retries the same frame. The render queue serializes requests for one Player.

Film-authored SFX are buffered for the current attempt and committed to the host sink only after the frame succeeds and resource trimming finishes. Failed attempts leave no sound effects behind.

## 5. Video

`VideoFrameCache` implements `VideoFrameProvider` and is shared by preview and export:

- one `Mp4VideoSource` per `src`;
- decoded frames keyed by `(src, sourceTimeUs)`;
- each decoded frame copied into an independent `ImageBitmap`, so CanvasSink buffer reuse cannot overwrite cached frames;
- decoder requests serialized per source;
- a separate bitmap LRU budget closes evicted bitmaps;
- the same video can be reused across layers, source times, and time windows in one frame.

The old `resource.start`, scene bindings, and per-frame pre-decode loop were removed. Film code decides the requested source time; misses use the same wait-and-retry path as other resources.

## 6. Three.js

Three is host-injected and all layers share one WebGLRenderer. Each `ThreeLayer` owns a Scene, PerspectiveCamera, and destination rectangle, composited through viewport/scissor operations.

Geometry, materials, and textures are created and held by layers. There is **no runtime GPU LRU or reference counting**. This matches 2.0 in practice: its compositor disposed every clip only when the whole composition was disposed, not when playback left a scene. The 3.0 layer map likewise lives until `CodeFilm.dispose()`, after which the Player disposes the renderer and loses the shared GL context.

Raw data bytes may be evicted after parsing; parsed GPU objects do not enter that LRU. If layers share one GLB template, cache it at film level by `src + parser` and retain it until film disposal rather than letting one layer dispose shared geometry/material unconditionally. Shutdown can deduplicate dispose calls by object identity before destroying the whole GL context, so runtime leases/refcounts are unnecessary.

The GLB-independent `AssetStream` state machine is implemented: each group supplies `build/dispose` and approximate `bytes`; internal code calls `AssetStream.use(id)` during a frame, misses reuse `AssetPending` and same-frame retry, and after a successful frame the high/low-water LRU evicts non-current, non-pinned groups. Active working sets may exceed budget. `Player.assetStats()` reports bytes, peak, builds, and evictions. This hook is for the compiler/Three adapter, not the agent authoring contract.

The one-line `api.model(src)` path is connected: it registers a group by src, owns an internal layer, loads bytes, parses GLB through the injected loader or a custom parser, frames the model, draws it, and supports whole-group disposal/rebuild. Real GLB files still need browser validation. Arbitrary drawing code, procedural layers, and multi-model compositions are not automatically grouped. Shared geometry/material templates should be pinned or invalidated as a dependency group rather than disposed while another group uses them.

## 7. Audio and export

File events in `film.audio` are read per block during export. `blockSize = 48000 / fps` must be an integer. Absolute frame time in microseconds is:

```text
timeUs = round(frame × 1_000_000 / fps)
```

rather than accumulating a rounded frame duration.

Export encodes `Player.canvas` directly and audio as AAC-LC, 48 kHz, stereo, 128 kbps. Mediabunny/WebCodecs handle encoding and MP4 packaging; temporary files prefer OPFS and fall back to paged memory. Full-track mastering, narration ducking, and generative score are not part of the current runtime; `audio` remains a file-event table.

## 8. Compiler and diagnostics

`ticktoon/compiler` bundles standard ESM files from a virtual file system into one IIFE factory with esbuild and emits a source map. It does not introduce a `modules[]` runtime protocol or make the browser engine depend on acorn/esbuild.

QA uses acorn and eslint-scope for:

- unresolved global identifiers;
- external npm imports and forbidden nondeterministic APIs;
- top-level `let/var` mutable state;
- frame API access at module scope;
- literal resource declarations;
- whether the entry exports `tick`.

`hostGlobals` lets upper layers allow identifiers such as `TT`. Virtual namespace prefixes are normalized away in source maps, and `locateFilmError()` walks `cause` and stack frames back to the original source file.
