# Ticktoon

A deterministic frame engine for LLM-authored video. Ticktoon is a protocol, compiler target and read-only review surface—not a visual editor or another collection of editor clips.

The public content model has exactly four clip types: `code`, `audio`, `subtitle`, and `video`. A single gapless `visual` track contains sequential code clips. Canvas and Three scenes render through the same frame-addressable composition path used by export.

## Boundaries

- `spec/` — versioned protocol, currently v0.1.
- `src/clip/` — Canvas, Three, and subtitle clip lifecycles.
- `src/compositor/` — logical tracks and synchronous `tick(t)` composition.
- `src/runtime/` — validation, deterministic helpers, resources, and errors.
- `src/io/` — the only layer for WebCodecs, WebAV, codecs, muxers, and media decoding.
- `preview/` — read-only playback, scrubbing, frame stepping, cue markers, draw timing, and region-based change-request context.

The package root exports the protocol and `CanvasCompositor`. Import concrete implementations through subpaths such as `ticktoon/clip/code-clip` or `ticktoon/clip/three-clip`; adding a clip does not require editing a barrel index. `ticktoon/io` remains the single aggregated I/O entry point.

WebAV is maintained as local source under `libs/webav/`; `scripts/build-browser.mjs` bundles it into `dist/webav.js` without resolving an external host's `@webav/*` installation. Its low-level mp4box/opfs/wave/muxer dependencies are exact-pinned Ticktoon devDependencies, with license notices copied into `dist/`. The deterministic core still receives WebAV through the structural I/O adapter and never imports it directly.

Three.js is a Ticktoon-owned build dependency. Its browser modules and license are copied into `dist/` and loaded only when a composition needs Three. The core has no style registry, TTS, asset search, SFX catalog, recipe selection, GSAP, Vue, or editor state. Style packages and workflow compilers live in `ticktoon-skill`.

## Deterministic scene contract

Canvas scene code receives a fresh frozen API on every frame: `api.t`, `api.d`, `api.W`, `api.H`, clip-relative `api.cues`, `api.seed`, `api.rng()`, and `api.img(name)`. Images and fonts use a flat `resources: [{type, name, src}]` declaration; a font resource's `name` is its family. Scene evaluation is synchronous. Wall-clock animation, unseeded randomness, asynchronous drawing, and prior-frame-dependent state are outside the contract.

Three uses an independent `setup(THREE, api) => update(api)` lifecycle. Ticktoon's local Three module is loaded only when needed. Video backgrounds are I/O clips below transparent code frames; they are not a new public visual clip type.

## Preview-first delivery

Compiling a composition should start the read-only preview and stop for human review. Region selection produces `{ t, region, desc }` plus screenshot and current clip context; it does not mutate the composition or register editable elements. MP4 export is explicit, not an automatic post-compile step.

Optional diagnostics include raw-pixel frame hashes, lossless PNG capture, JPEG contact sheets, persistent capture sessions, and draw-time benchmarks. JPEG bytes are not a deterministic identity. No routine AI screenshot loop is imposed by the engine.

## Runtime acceptance

On 2026-11-02 the Ticktoon-local dependency stack passed typecheck, browser build, and real Chrome preview/export checks for flash-cut (Canvas + Three), whiteboard (TTS + cues + subtitles), content-broadcast (two background videos + narration + BGM), breaking-news, and slides. Reports, compositions, screenshots, and MP4s are under `ticktoon-skill/output/acceptance/`.

Verified behavior includes deterministic repeated seeks, nonblank video rects, audio playback, read-only POST=405, destroy/reload cleanup, and H.264/AAC output. A 92-second export produced 2761 frames in 92.03 seconds; BGM remained audible in checks at 50 and 89 seconds. The benchmark helper ran over 240 frames.

Native AAC produced 24 nonempty chunks with monotonic timestamps and a two-byte decoder description in the earlier isolated encoder check. On 2026-11-04 the rebuilt direct-MP4 path passed typecheck and new Chrome acceptance under `ticktoon-skill/output/acceptance-m6/`: all five workflows passed preview and H.264/AAC ordinary-MP4 export, with ESDS, `moov` before `mdat`, no `moof`, monotonic timestamps, audio decode and seek checks. Simulated absence of native AAC selected Opus and passed the same Chrome playback checks. A 92-second direct export produced 2761 frames; audio remained non-silent at 1, 50 and 89 seconds, and sampled JS heap peaked at 58.67MB. Ticktoon doctor also passed with FFmpeg absent from PATH. **No wasm AAC fallback is bundled, and cross-browser/player plus full GC/memory compatibility are not certified. On 2026-11-05 the Skill removed the legacy runtime and now has only the Ticktoon path; that cleanup has not yet had a new runtime regression.**

Representative workflow acceptance does not by itself establish visual parity for every authoring input or complete the style/token quality review and public-release license checks.

See `spec/v0.1.md`, `src/io/README.md`, `benchmarks/README.md`, and `THIRD_PARTY_REVIEW.md`. Git, GitHub, npm, and public release operations are manual.

## License

Apache-2.0 for Ticktoon source. See `LICENSE` and `NOTICE`. Local third-party source, browser bundles, and sibling Skill assets retain their own licenses and require attribution review before release.
