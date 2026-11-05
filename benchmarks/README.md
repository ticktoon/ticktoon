# Opt-in diagnostics

These helpers are not part of the default preview or delivery policy.

- `benchmarkFrames` reports synchronous scene-draw p50/p95/max/mean and an optional browser heap reading. Use representative arbitrary timestamps, not only sequential playback.
- `FrameCaptureSession` keeps one compositor alive for repeated frame-addressable PNG/JPEG capture and raw-pixel hashes.
- `createContactSheet` produces a compact JPEG overview. Hash raw RGBA pixels before encoding; PNG is for lossless pixel inspection, JPEG is for browsing only. Encoded file bytes, browser/GPU differences and lossy JPEG bytes are not deterministic identity.
- `createWebAVExport({ onFrame })` exposes scene-draw time during export. WebAV currently aggregates encoding/muxing internally, so this callback must not be reported as encode or mux time.

A real performance gate still needs short and >90 second compositions, Canvas and Three, video backgrounds, repeated load/dispose, memory measurements, and environment metadata. No benchmark in this directory has been executed during the static migration pass.
