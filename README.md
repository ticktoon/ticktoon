<div align="right">
  <a href="https://github.com/ticktoon/ticktoon/blob/main/README.zh-CN.md">简体中文</a>
</div>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="380">
  </picture>

  <h1>Video, written as code.</h1>

  <p>
    Ticktoon 3.0 is a deterministic video engine built on Canvas.
    From <code>tick(frame)</code> to MP4, preview, review and export share the same absolute timeline.
  </p>

  <p>
    <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API"><img alt="Canvas and WebCodecs" src="https://img.shields.io/badge/Canvas%20%2B%20WebCodecs-browser-08A9E6?style=flat-square"></a>
    <a href="https://www.google.com/chrome/"><img alt="Platform: Chrome" src="https://img.shields.io/badge/Platform-Chrome-263238?style=flat-square&amp;logo=googlechrome&amp;logoColor=white"></a>
    <a href="https://github.com/ticktoon/ticktoon/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ticktoon/ticktoon?style=flat-square&amp;logo=github&amp;label=Stars"></a>
    <a href="https://github.com/ticktoon/ticktoon/blob/main/LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-27C9A5?style=flat-square"></a>
  </p>

</div>

<br>

<p align="center">
  <a href="https://ticktoon.github.io/ticktoon/homepage/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_studio.jpg" alt="Ticktoon workbench screenshot" width="100%">
  </a>
</p>

<p align="center"><sub>Ticktoon workbench</sub></p>

## Quick start

Node 22+ and Chrome are required. No external FFmpeg, bundler, or dev server is needed.

```bash
npx ticktoon init my-film --open
```

One command creates the project, installs dependencies, and opens the workbench. Replace `my-film` with `.` to initialize the current empty directory.

## Why Ticktoon

| | |
|---|---|
| **01 / Absolute, deterministic time**<br>Every frame is derived from `frame / fps`. Seek, frame capture, and export evaluate the same frame. | **02 / Canvas + Three.js**<br>Freely combine 2D drawing, WebGL layers, GLB models, fonts, images, video, and data assets. |
| **03 / Direct MP4 encoding**<br>Canvas frames go straight into WebCodecs and the MP4 muxer. No DOM screenshots or frame-by-frame image sequence required. | **04 / Built for authors and agents**<br>The workbench provides playback, timelines, annotations, and export; `AGENTS.md`, typed resources, and compiler diagnostics help agents check and fix their work. |

## A folder is a film

```text
my-film/
├─ film.ts              # single film entry
├─ scenes/              # ordinary drawing functions that organize visuals over time
├─ assets/              # images, fonts, audio, video, GLB, data
├─ ticktoon.json        # dimensions, fps, duration, resource declarations
├─ timeline.json        # file audio and subtitle cues
└─ AGENTS.md            # agent authoring contract
```

There is no scene lifecycle, page entry convention, or standalone frontend app. File organization, imports, and transitions are handled by ordinary TypeScript; the runtime always remains one absolute timeline.

## How to use

* **Manual authoring:** Edit `film.ts` and `scenes/`, run `npx ticktoon reload`, then preview, annotate, and export MP4 in the workbench.
* **Agent platforms:** First tell the agent, “Run `npx ticktoon init my-film --open` for me,” then give your request directly: “Use Ticktoon to make xxx.”

## How it differs

| | Authoring model | Path before encoding |
|---|---|---|
| **Remotion** | React / DOM | Page screenshots, or DOM redrawn to Canvas before encoding |
| **HyperFrames** | HTML / CSS | Frame-by-frame screenshots before encoding |
| **Ticktoon** | One TypeScript film project, one absolute timeline | `tick(frame)` directly produces Canvas frames and sends them into encoding |

## Documentation

- **3.0 release notes:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/release-3.0.zh-CN.md)
- **Engine usage and installation:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/engine.zh-CN.md)
- **Internals and resource model:** [English](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.md) · [简体中文](https://github.com/ticktoon/ticktoon/blob/main/docs/internals.zh-CN.md)
- **Agent authoring contract:** [`templates/shared/AGENTS.md`](templates/shared/AGENTS.md)
- **Local development:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Protocol types:** [`src/protocol.ts`](src/protocol.ts) (source; `dist/protocol.d.ts` in the npm package)
- **Multi-file compiler and source-map diagnostics:** `ticktoon/compiler`

## CLI reference

| Command | Purpose |
| --- | --- |
| `npx ticktoon init [dir]` | Create or refresh a project; defaults to the current directory. `--open` opens the workbench, and `--template intro` selects the fuller promo scaffold. |
| `npx ticktoon <project-name>` | Shorthand for `init <project-name>`. |
| `npx ticktoon workbench [dir]` | Open the project workbench; `--detach` starts it in the background and prints the URL. |
| `npx ticktoon reload` | Recompile and refresh the active workbench after editing. |
| `npx ticktoon shot <times...>` | Capture PNGs at the specified times into `.ticktoon/shots/`. |
| `npx ticktoon sheet [times...]` | Build a contact sheet; common options are `--evenly 5` and `--columns 3`. |
| `npx ticktoon render` | Render the full film to MP4; use `--out out/film.mp4` to choose the output path. |
| `npx ticktoon compile [dir]` | Run multi-file compilation and resource checks without launching a browser; `--out film.js` writes the bundled result. |
| `npx ticktoon feedback` | List open annotations; `--json` emits JSON. Use `resolve`, `dismiss`, or `delete <id>` to handle an annotation. |
| `npx ticktoon close` | Stop the active workbench and close the host browser. |
| `npm run check` | Run TypeScript type-checking and multi-file compilation inside a project. |

`shot`, `sheet`, `render`, `compile`, and `feedback` accept `--project <dir>`; omit it when running inside the project directory. `shot` / `sheet` / `render` use isolated temporary receiver sessions and do not depend on or close a running Studio. Start `workbench` explicitly when you need interactive review and annotations. Run `npx ticktoon --help` for all options.

## License

Ticktoon source is Apache-2.0; see [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) and [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE). Commercial use, closed-source forks and bundling into your own product are allowed without a separate software license. Third-party components keep their own licenses, tracked in [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md).
