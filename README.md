<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="640">
  </picture>

  <p><strong>Programmable video. Rendered in a browser.</strong></p>

  <p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas and WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://github.com/ticktoon/ticktoon/tree/main/examples"><img alt="Platform: Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&amp;logo=googlechrome&amp;logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&amp;logo=github&amp;label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

  <p><strong>English</strong> · <a href="https://github.com/ticktoon/ticktoon/blob/main/docs/README.zh-CN.md">简体中文</a></p>
</div>

**Ticktoon is a video rendering engine for AI video creation.**

The authoring layer can use AI models such as Claude Opus 5.5 to generate Canvas code; Ticktoon previews and exports video through canvas video rendering and WebCodecs. At the core of the engine:

- One function, `tick(t)` — give it a time, get that frame back synchronously. Export and preview call the same one.
- Everything drawn on canvas — no Playwright capture, no external FFmpeg executable, just a browser.

Once the cut exists, reviewing it (play, step, pen annotations), style packages and voice-over live in the sibling repo [`ticktoon-skill`](https://github.com/ticktoon/ticktoon-skill).

**Demo** — play, step, and in-browser export, recorded from the [`examples`](https://github.com/ticktoon/ticktoon/tree/main/examples) page:

![Ticktoon demo: playback and export recorded from the examples page](https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon-demo.gif)

To run the example, preview frames, and export video: [`examples`](https://github.com/ticktoon/ticktoon/tree/main/examples).

## Install

```bash
npm install ticktoon
```

```ts
import { exportComposition } from 'ticktoon/io';

const composition = {
  width: 640, height: 360, duration: 2,
  scenes: [{
    id: 'hello', duration: 2, background: '#ffffff',
    code: `
      ctx.fillStyle = '#263238';
      ctx.font = '48px sans-serif';
      ctx.fillText('Hello Ticktoon', 80 + api.t * 40, 180);
    `,
  }],
};

const mp4 = await exportComposition(composition);
// Consume the ReadableStream<Uint8Array>: await mp4.pipeTo(destination);
```

## Run from source

```bash
# Chrome 120+ only, for now
git clone https://github.com/ticktoon/ticktoon
cd ticktoon && npm install && npm run build
```

## Details

**Ticktoon is a stable canvas rendering core.** Content protocol **v1.0** and its public API compatibility contract are frozen; feature development and AI workflow tooling live in [`ticktoon-skill`](https://github.com/ticktoon/ticktoon-skill).
* Engine guide and SDK usage: [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md).
* Content protocol and preview integration: [`spec/v1.0.md`](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/spec/v1.0.zh-CN.md).
* Writing scene code: [English](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/scene.zh-CN.md).

## License

Ticktoon source is Apache-2.0; see [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) and [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE). Commercial use, closed-source forks and bundling into your own product are allowed without a separate software license. Third-party keep their own licenses, tracked in [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md)
