# Release review checklist

Runtime acceptance has started; public release and license clearance are not complete.

## Local runtime dependencies

Ticktoon does not resolve WebAV or Three from `video-composite-service`, `dh-video-components`, `dh-video-skill`, or another external host at runtime.

| Dependency | Local source / version | Distribution path | Review status |
| --- | --- | --- | --- |
| WebAV av-cliper / av-canvas / internal-utils | Source snapshot copied from the former local `dh-front/src/libs/webav` package on 2026-11-02 | `libs/webav/` → `dist/webav.js` | [ ] Identify the exact upstream revision and retain its license/copyright notice before release |
| @webav/mp4box.js | 0.5.7, BSD-3-Clause | Exact-pinned Ticktoon devDependency → `dist/webav.js` | [x] License retained; copied to dist by browser build |
| opfs-tools | 0.7.4, MIT | Exact-pinned Ticktoon devDependency → `dist/webav.js` | [x] License retained; copied to dist by browser build |
| wave-resampler | 1.0.0, MIT | Exact-pinned Ticktoon devDependency → `dist/webav.js` | [x] License retained; copied to dist by browser build |
| mp4-muxer | 5.2.2, MIT | Exact-pinned Ticktoon devDependency → `dist/webav.js` | [x] License copied to dist; upstream marks it superseded by Mediabunny, so evaluate migration before public release |
| Three.js | 0.180.0, MIT | Ticktoon devDependency → `dist/three.*.js` | [x] `THREE-LICENSE.txt` copied to dist by browser build |

## Remaining release gates

- [ ] Review all fonts, BGM, SFX, images, stock video and example payloads in `ticktoon-skill`; do not assume Apache-2.0 covers them.
- [ ] Keep credentials out of packages, examples, compositions and job directories.
- [ ] Verify no `dh-front` editor/build snapshot or managed component snapshot is accidentally published as new source.
- [x] Verify local HTTP loopback preview/export and media loading in Chrome. Non-loopback insecure origins still require an explicit secure-context solution.
- [x] Run typecheck, browser build, representative deterministic frame checks, preview/export checks, native-AAC chunk checks, and a 92-second render.
- [ ] Add broader protocol fixtures and cross-browser/player coverage; current acceptance is Chrome-based and uses representative workflow inputs.
- [x] Validate the rebuilt direct-MP4 path in Chrome: AAC ESDS, `moov` before `mdat`, absence of `moof`, monotonic timestamps, A/V duration, audio decode and seek across five workflows; simulated Opus fallback also passed. Ticktoon source and doctor no longer require FFmpeg; the Skill's legacy runtime was removed on 2026-11-05, pending a post-cleanup runtime regression. No wasm AAC fallback is bundled, and `metaDataTags` is explicitly unsupported by the ordinary-MP4 recodemux path.
- [ ] Complete long-running heap/GC measurements; the existing checks cover repeated destroy/reload and one 92-second export, not a full memory certification.
- [ ] Decide package visibility and publication manually; the package remains private during migration. Git/GitHub/npm operations are user-owned.
