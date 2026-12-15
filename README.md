<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="640">
  </picture>

  <p><strong>Canvas-native video. Directly encoded in the browser.</strong></p>

  <p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas and WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://www.google.com/chrome/"><img alt="Platform: Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&amp;logo=googlechrome&amp;logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&amp;logo=github&amp;label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

  <p><strong>English</strong> · <a href="https://github.com/ticktoon/ticktoon/blob/main/README.zh-CN.md">简体中文</a></p>
</div>

**Ticktoon is a Canvas-native video rendering engine for AI authoring.**

One absolute timeline, one `tick(frame)`. Ticktoon renders Canvas frames directly into the encoder and exports MP4 video in the browser.

Ticktoon is suited to code-authored video and browser applications that need frame-level control and the same rendering path for preview and export.

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/examples/"><img alt="Try the live demo" src="https://img.shields.io/badge/Live_Demo-Try_it_now-27C9A5?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=white" height="32"></a>
</p>

**Examples** — preview, frame-step, export MP4, and inspect the complete film code ([examples source](https://github.com/ticktoon/ticktoon/tree/main/examples)):

![Ticktoon examples showing video preview, playback controls, and film source code](https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/example_snapshot.jpg)

## Quick start

```bash
npx ticktoon@next my-film     # 3.0 prerelease: a project folder with film.ts, ticktoon.json, timeline.json, AGENTS.md
cd my-film
npx ticktoon workbench        # play, seek, frame-step, live reload
npx ticktoon shot 1.2 4.6     # frames, as PNG
npx ticktoon render           # MP4
```

Node 22+ and Chrome. A film is one function — `export function tick(frame)` — and the CLI
brings its own render page and loopback server, so there is no bundler, dev server or page
convention to set up. `AGENTS.md` is the contract an agent reads before writing the film.

The workbench opens in a normal browser tab with playback, audio/cue timelines, frame annotations,
frame capture, and MP4 export. CLI `shot` / `sheet` / `render` / `feedback` remain the agent and
automation interface.

## What you can build with it

**A frame is a canvas drawn by a function of absolute time.** A film factory is evaluated once, then `tick(frame)` paints each frame onto the same canvas and returns. Helper functions can split the code by layer or behavior, but they share one global `api.t`; there are no scene-local clocks or setup/dispose lifecycles.

**Need depth? Add a 3D layer.** Inject three.js, create a layer through `api.three(key)`, and update its camera, objects, and uniforms from absolute time. All layers share one WebGLRenderer and composite into the 2D canvas stream.

**Resources stay synchronous in frame code.** Images, raw data, and decoded video frames are read by name inside `tick`. Missing resources load outside the synchronous frame path and the same frame is retried; bounded caches make arbitrary seeking practical.

**Same shape at every level** — one context, one global frame coordinate, and ordinary drawing functions. File layout, imports, and dispatch are source-level concerns; the runtime remains one simple execution unit.

## Key advantages

- **Lightweight** — no external FFmpeg or platform-specific compositor binaries; a browser with Canvas and WebCodecs is enough.
- **Focused** — the engine only turns time into frames. Style packages, voice-over, and production workflows live above it; the workbench is a viewer and review surface over the same protocol.
- **Efficient** — one call per frame, with the rendered result passed directly to the encoder: no DOM/page screenshots, process hops, or intermediate transcoding. Export time is dominated by encoding.

## How it differs

| | Authoring model | Path before encoding |
|---|---|---|
| **Remotion** | React / DOM | Page screenshots, or DOM redrawn to Canvas before encoding |
| **HyperFrames** | HTML / CSS | Frame-by-frame screenshots before encoding |
| **Ticktoon** | One film, absolute-time Canvas code | `tick(frame)` directly produces Canvas frames and sends them into encoding |

## Documentation

- **3.0 release notes:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.zh-CN.md)
- **Engine usage and installation:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md)
- **Internals and resource model:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.zh-CN.md)
- **Local engine and workbench development:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Protocol types:** [`src/protocol.ts`](src/protocol.ts) (source; `dist/protocol.d.ts` in the npm package)
- **Multi-file compiler and source-map diagnostics:** `ticktoon/compiler`

**Ticktoon 3.0 is currently a prerelease on the `next` tag.** The protocol version is `3.0` and is validated at load time. The engine remains a focused Canvas rendering core; style packages, voice-over, captions, and production workflows belong above it.

The engine ships the project workbench for previewing, frame capture, and export. Style packages, voice-over, captions, and production workflows are not part of this package; any future authoring layer should stay thin and build on the `ticktoon` API and its workbench.

## License

Ticktoon source is Apache-2.0; see [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) and [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE). Commercial use, closed-source forks and bundling into your own product are allowed without a separate software license. Third-party components keep their own licenses, tracked in [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md).
