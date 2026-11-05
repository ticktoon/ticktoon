# I/O boundary

Only files below `src/io/` may import WebAV, WebCodecs adapters, codec implementations, muxers, or media decoders.

The core has no WebAV package dependency. `createWebAVExport` accepts a structural host module, translates seconds to WebAV microseconds, and turns the same `tick(t)` canvas into `VideoFrame`; preview uses the core directly and does not construct a `Combinator`. Export exposes synchronous draw timing separately from aggregate WebAV progress; it does not claim separate encode/mux measurements.

Media/network loading hooks are injectable in `runtime/resources.ts` so tests and non-browser hosts do not need codec dependencies. This does not permit scene code to fetch resources during frame evaluation.

The export adapter probes native AAC and falls back explicitly to Opus when AAC is unavailable. WebAV's local recodemux path writes an ordinary faststart MP4 directly through `mp4-muxer`; Ticktoon no longer needs an FFmpeg process for defragmentation or audio transcoding. The separate `aac-encoder.ts` remains an isolated native-AAC-first interface with a lazy host fallback hook for the future wasm path. No wasm AAC encoder is bundled, so Opus fallback player compatibility is not equivalent to AAC compatibility. Finalization currently returns one complete `ArrayBuffer`; the Skill driver slices it for Node transfer, but long-form memory still needs measurement. Generic WebAV `metaDataTags` are explicitly unsupported by this ordinary-MP4 path. `frame-diagnostics.ts` provides opt-in raw-pixel hashes and persistent capture; it is not part of default delivery.
