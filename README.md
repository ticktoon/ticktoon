<div align="right">
  <a href="https://github.com/ticktoon/ticktoon/blob/main/README.zh-CN.md">简体中文</a>
</div>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo.png">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_logo_dark_text.png" alt="Ticktoon" width="380">
  </picture>

  <h1>A folder is a film.</h1>

  <p>
    Ticktoon is a code-first video engine built on Canvas.
    From <code>tick(frame)</code> to MP4, preview, review and export all happen in one browser environment.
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

## Showcase

<p align="center">
  <a href="https://ticktoon.github.io/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/gallery-showcase.jpg" alt="Ticktoon showcase gallery" width="100%">
  </a>
</p>

<p align="center"><sub>Watch the films rendered live from TypeScript and inspect their source in the <a href="https://ticktoon.github.io/">Ticktoon gallery</a>.</sub></p>

## Quick start

Node.js 18.18+ and Chrome are required. For the full agent creative workflow — recipes, voice, media, captions and review — start with the [Ticktoon Skill](https://github.com/ticktoon/ticktoon-skill).

Tell the agent:

> Run `npx ticktoon init my-film`. Make a 10-second vertical video about [topic].

The agent installs Ticktoon → creates the `my-film` project → writes the visuals → compiles and self-checks the frames → opens the preview workbench for you to review and export.

## Why Ticktoon

| | |
|---|---|
| **01 / Absolute, deterministic time**<br>Every frame is derived from `frame / fps`. Seek, frame capture, and export evaluate the same frame. | **02 / Canvas + Three.js**<br>Freely combine 2D drawing, WebGL layers, GLB models, fonts, images, video, and data assets. |
| **03 / Direct MP4 encoding**<br>Canvas frames go straight into WebCodecs and the MP4 muxer. No DOM screenshots or frame-by-frame image sequence required. | **04 / Built for authors and agents**<br>The workbench provides playback, timelines, annotations, and export; the authoring contract (`AGENTS.md`) ships with the engine, and typed resources plus compiler diagnostics help agents check and fix their work. |

## Project structure

```text
my-film/
├─ film.ts              # single film entry
├─ scenes/              # ordinary drawing functions that organize visuals over time
├─ assets/              # images, fonts, audio, video, GLB, data
├─ ticktoon.json        # dimensions, fps, duration, resources, optional title/author/description
├─ timeline.json        # file audio and subtitle cues
└─ README.md            # generated; points at the engine's authoring contract
```

There is no scene lifecycle, page entry convention, or standalone frontend app. File organization, imports, and transitions are handled by ordinary TypeScript; the runtime always remains one absolute timeline.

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
- **Agent authoring contract:** [`docs/AGENTS.md`](docs/AGENTS.md)
- **Local development:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Protocol types:** [`src/protocol.ts`](src/protocol.ts) (source; `dist/protocol.d.ts` in the npm package)
- **Multi-file compiler and source-map diagnostics:** `ticktoon/compiler`

## CLI reference

| Command | Purpose |
| --- | --- |
| `npx ticktoon init [dir]` | Create or refresh a project; defaults to the current directory. `--open` opens the workbench, and `--template intro` selects the fuller promo scaffold. |
| `npx ticktoon <project-name>` | Shorthand for `init <project-name>`. |
| `npx ticktoon workbench [dir]` | Open or reuse the Studio showing `dir`; use `.` to open the current project, or list its child projects when the current directory is a project collection; see [Workbench](#workbench). |
| `npx ticktoon config [--projects-root=<dir>]` | Show or set the parent folder the Studio project picker scans; see [Workbench](#workbench). |
| `npx ticktoon reload` | Recompile and refresh the active workbench after editing. |
| `npx ticktoon shot <times...>` | Capture JPEG frames (q0.92) at the specified times into `.ticktoon/shots/`; add `--png` for lossless. |
| `npx ticktoon sheet [times...]` | Build a contact sheet; common options are `--evenly 5` and `--columns 3`. |
| `npx ticktoon render` | Render the full film to MP4; without `--out` it writes `.ticktoon/exports/<project>-<timestamp>.mp4`, or pass `--out out/film.mp4` to choose the path. `--quantizer N` (0–51, lower = higher quality; default 20) or `--bitrate 10M` (target bitrate) overrides the encode quality. |
| `npx ticktoon compile [dir]` | Run multi-file compilation and resource checks without launching a browser; `--out film.js` writes the bundled result. |
| `npx ticktoon bundle [dir] --out site` | Bundle one project or a folder of projects for browser delivery; writes `projects.json`, per-project `film.json`, source manifests, and assets without launching Chrome. |
| `npx ticktoon feedback` | List open annotations; `--json` emits JSON. Use `resolve`, `dismiss`, or `delete <id>` to handle an annotation. |
| `npx ticktoon close` | Stop the active workbench and close the host browser. |
| `npm run check` | Run TypeScript type-checking and multi-file compilation inside a project. |

`shot`, `sheet`, `render`, `compile`, and `feedback` accept `--project <dir>`; omit it when running inside the project directory. Run `npx ticktoon --help` for all options.

## Browser bundles

Use `bundle` to turn a project collection into static files that a browser can load without Node or a local server:

```bash
npx ticktoon bundle . --out site
```

The output contains `projects.json`, `projects/<name>/film.json`, `projects/<name>/sources.json`, copied `assets/`, and a browser-ready `runtime/` directory. Resource URLs are document-relative, so the bundle can be hosted under a GitHub Pages project path. Build once in CI, then serve the output with any static host. An explicit project collection can also be opened directly with `npx ticktoon workbench films`.

## Workbench

The browser editor: playback, timeline, annotations, cover picker, MP4 export. Every project shares one long-lived Studio, and switching projects never closes it. The Overview panel shows the project folder path (click to copy), and **Set current frame as cover** writes `poster.jpg` into the project root, which `bundle` then ships to the gallery.

<p align="center">
  <a href="https://ticktoon.github.io/">
    <img src="https://raw.githubusercontent.com/ticktoon/ticktoon/main/assets/ticktoon_studio.jpg" alt="Ticktoon workbench screenshot" width="100%">
  </a>
</p>

<p align="center"><sub>Ticktoon workbench</sub></p>

| Command | Purpose |
| --- | --- |
| `npx ticktoon workbench [dir]` | Open the Studio showing `dir`; an existing Studio switches in place, with no second instance and no restart |
| `npx ticktoon init [dir] --open` | Create or refresh a project, then join the same long-lived Studio: switch to it if one runs, start one if not |
| `npx ticktoon workbench` | With no active Studio, open an empty one and pick a project in the top bar |
| `npx ticktoon workbench .` | Open the current project, or open a project picker for all child projects when run from a showcase folder |
| `npx ticktoon workbench --no-open` | No window: the page lives in a private throwaway headless Chrome and the URL is printed for the user to open |
| `npx ticktoon workbench --detach` | Start in the background and print the URL |
| `npx ticktoon workbench --status` | Probe only, start nothing, print JSON (fields below) |
| `npx ticktoon reload` | Recompile and refresh the current page |
| `npx ticktoon close` | Stop the Studio and close the host browser |

### Reuse and refresh

- Reusing with a directory refreshes the page over CDP: a project switch reloads the whole page, the same project rebuilds the film in place and keeps the playback position, so there is no manual reload.
- Auto-refresh only reaches the Ticktoon-managed Chrome. If the tab is closed or the page is open in your own browser, the command just returns the URL and asks for a manual refresh — it never launches another Chrome.
- An agent hands over the URL as text and lets you open it yourself: it never opens a host preview panel for you, because you may already have that address in a tab and a panel would just duplicate the view.
- Switching projects from the top-bar dropdown recompiles in place too, and annotations and assets follow the displayed project.

### Projects and state

| Item | Location / meaning |
| --- | --- |
| Folder the picker scans | `npx ticktoon workbench .` uses the current directory when it contains child projects; otherwise `npx ticktoon config --projects-root <dir>` persists a parent folder, with the current project's parent or current directory as the default |
| Runtime state | `~/.ticktoon/workbench.json`, one global file whose `dir` tracks the displayed project |
| User config | `~/.ticktoon/config.json` |
| Port | Stable 3473, incremented when busy |
| Naming a project on the CLI | `npx ticktoon workbench <dir>` can open any ticktoon project outside the parent folder (such as the bundled playground); the picker gains that project temporarily and the parent setting is unchanged |

`workbench --status` prints:

| Field | Meaning |
| --- | --- |
| `active` | Whether a Studio is running |
| `url` | Page address |
| `dir` | Displayed project; empty string for an empty Studio with no project |
| `pid` | Studio process id, for checking whether it is still alive |
| `headless` | `false` for a Studio the user opened with a window; `true` for an agent-started headless one |

You do not need `workbench` to produce files: `shot` / `sheet` / `render` run in a throwaway headless Chrome (temp profile, closed when done) — no window, and they neither depend on nor close a running Studio.

## Embedding in a host application

Treat Ticktoon as a rendering kernel. Your host app generates project files with its own AI tooling and drives Ticktoon through the CLI (`compile` / `shot` / `render`) or `ticktoon/compiler`; the workbench only handles preview and annotation.

## License

Ticktoon source is Apache-2.0; see [`LICENSE`](https://github.com/ticktoon/ticktoon/blob/main/LICENSE) and [`NOTICE`](https://github.com/ticktoon/ticktoon/blob/main/NOTICE). Commercial use, closed-source forks and bundling into your own product are allowed without a separate software license. Third-party components keep their own licenses, tracked in [`THIRD_PARTY_LICENSES.md`](https://github.com/ticktoon/ticktoon/blob/main/THIRD_PARTY_LICENSES.md).
