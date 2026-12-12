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

  <p><strong>English</strong> · <a href="https://github.com/ticktoon/ticktoon/blob/main/docs/README.zh-CN.md">简体中文</a></p>
</div>

**Ticktoon is a Canvas-native video rendering engine for AI authoring.**

`tick(t)` renders Canvas frames directly into the encoder and exports MP4 video in the browser.

Ticktoon is suited to code-authored video and browser applications that need frame-level control and the same rendering path for preview and export.

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/examples/"><img alt="Try the live demo" src="https://img.shields.io/badge/Live_Demo-Try_it_now-27C9A5?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=white" height="32"></a>
</p>

**Examples** — preview, frame-step, export MP4, and inspect the complete scene code ([examples source](https://github.com/ticktoon/ticktoon/tree/main/examples)):

![Ticktoon examples showing video preview, playback controls, and scene source code](https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/example_snapshot.jpg)

## What you can build with it

**A frame is a canvas drawn by a function of time.** A scene is code, and that code is a function that only knows time: hand it a `t`, it paints that one frame onto the canvas and returns. Watch a finished film slowly enough and it is just a series of `t` values asked one after another. No keyframes, no timeline object — `Math.sin(t)` is the animation.

**Need depth? Add a 3D layer.** Some shots want real 3D. Add a three.js layer: build it once in setup — geometry, camera, lights — then every frame takes the same `t` and composites that layer onto the canvas as a rectangle, under or over the 2D work. Setup runs once; frames only draw. Tone mapping, shadows and pixel ratio are set on the shared renderer directly.

**Let Blender make what goes in it.** Model it, paint the textures, export a `.glb`. Register the file by name in the storyboard's `resources`. Scene code reads the bytes once at setup, parses them into meshes and textures, and puts them in the three.js scene. Frames still take `t`.

**Same shape at every level** — a `t` and a canvas; a 3D layer if the shot needs depth; assets from Blender if the 3D needs them. Adding layers never changes the contract: given a `t`, paint one frame.

## Key advantages

- **Lightweight** — no external FFmpeg or platform-specific compositor binaries; a browser with Canvas and WebCodecs is enough.
- **Focused** — the engine only turns time into frames. Style packages, voice-over, and production workflows live above it; the preview Studio is a viewer over the same protocol.
- **Efficient** — one call per frame, with the rendered result passed directly to the encoder: no DOM/page screenshots, process hops, or intermediate transcoding. Export time is dominated by encoding.

## How it differs

| | Scene model | Path before encoding |
|---|---|---|
| **Remotion** | React / DOM | Page screenshots, or DOM redrawn to Canvas before encoding |
| **HyperFrames** | HTML / CSS | Frame-by-frame screenshots before encoding |
| **Ticktoon** | Canvas scene code | `tick(t)` directly produces Canvas frames and sends them into encoding |

## Documentation

- **Engine usage and installation:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md)
- **Writing scene code:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.zh-CN.md)

**Ticktoon is a stable Canvas rendering core.** The content protocol stays at **v1.0** and is checked at load time. The engine API follows semver: additions ship in minor releases, and a change that alters an existing return type only ships as a major. See [protocol and preview integration](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.md) ([简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.zh-CN.md));

Style packages, voice-over, captions, and the complete AI production workflow live in the sibling [ticktoon-skill](https://github.com/ticktoon/ticktoon-skill).

## License

Ticktoon source is Apache-2.0; see [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) and [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE). Commercial use, closed-source forks and bundling into your own product are allowed without a separate software license. Third-party components keep their own licenses, tracked in [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md).
